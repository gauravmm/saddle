#import "WhipTerminalInputView.h"
#import "WhipTerminalKeyEncoder.h"

static const NSUInteger WhipMaximumCompositionLength = 1024;
static NSString *const WhipBackspace = @"\x7f";
static NSString *const WhipLeft = @"\x1b[D";
static NSString *const WhipRight = @"\x1b[C";

// Compare Unicode scalars, never individual UTF-16 surrogate halves.
static NSArray<NSString *> *WhipScalars(NSString *text) {
  NSMutableArray *result = [NSMutableArray new];
  for (NSUInteger index = 0; index < text.length;) {
    NSUInteger length = CFStringIsSurrogateHighCharacter([text characterAtIndex:index]) &&
      index + 1 < text.length && CFStringIsSurrogateLowCharacter([text characterAtIndex:index + 1]) ? 2 : 1;
    [result addObject:[text substringWithRange:NSMakeRange(index, length)]];
    index += length;
  }
  return result;
}

static NSString *WhipRepeat(NSString *value, NSUInteger count) {
  return [@"" stringByPaddingToLength:value.length * count withString:value startingAtIndex:0];
}

static NSString *WhipTerminalText(NSString *text) {
  return [[text stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\r"]
    stringByReplacingOccurrencesOfString:@"\n" withString:@"\r"];
}

@class WhipTerminalTextView;
@interface WhipTerminalInputView ()
@property(nonatomic, strong) WhipTerminalTextView *terminalEditor;
- (void)emit:(NSString *)data;
- (void)sendControl:(NSString *)data;
@end

/** UIKit owns the active marked range, selection and dictation. Ordinary
 * typing streams directly, and only unfinished composition can be revised.
 * Replacing this editor at boundaries rejects callbacks from a retired IME. */
@interface WhipTerminalTextView : UITextView
@property(nonatomic, weak) WhipTerminalInputView *owner;
@property(nonatomic, strong) id<UITextViewDelegate> terminalDelegate;
@property(nonatomic, copy) NSString *sentComposition;
@property(nonatomic, copy) NSString *lastCommittedMarkedText;
@property(nonatomic) NSInteger terminalCursor;
@property(nonatomic) NSUInteger mutationDepth;
@property(nonatomic) BOOL suppressChanges;
- (void)reconcile;
- (void)clearInputContext;
- (BOOL)active;
@end

// Keyboard Controller forwards unhandled delegate selectors. A self-delegating
// UITextView also responds to UIKit's internal input selectors, which UIKit can
// send back to its delegate recursively. Expose only the actual delegate API.
@interface WhipTerminalTextViewDelegate : NSObject <UITextViewDelegate>
@end

@implementation WhipTerminalTextViewDelegate
- (void)textViewDidChange:(UITextView *)textView { [(WhipTerminalTextView *)textView reconcile]; }
- (void)textViewDidChangeSelection:(UITextView *)textView { [(WhipTerminalTextView *)textView reconcile]; }
- (void)textViewDidEndEditing:(UITextView *)textView {
  WhipTerminalTextView *editor = (WhipTerminalTextView *)textView;
  if (editor.active) [editor.owner resetEditor];
}
@end

@implementation WhipTerminalTextView
- (instancetype)initWithOwner:(WhipTerminalInputView *)owner {
  if ((self = [super initWithFrame:CGRectMake(0, 0, 1, 1) textContainer:nil])) {
    _owner = owner;
    _sentComposition = @"";
    _lastCommittedMarkedText = @"";
    _terminalDelegate = [WhipTerminalTextViewDelegate new];
    self.delegate = _terminalDelegate;
    self.backgroundColor = UIColor.clearColor;
    self.textColor = UIColor.clearColor;
    self.tintColor = UIColor.clearColor;
    self.clipsToBounds = YES;
    self.scrollEnabled = NO;
    self.accessibilityElementsHidden = YES;
    self.autocorrectionType = UITextAutocorrectionTypeNo;
    self.spellCheckingType = UITextSpellCheckingTypeNo;
    if (@available(iOS 17.0, *)) self.inlinePredictionType = UITextInlinePredictionTypeNo;
    self.autocapitalizationType = UITextAutocapitalizationTypeNone;
    self.smartQuotesType = UITextSmartQuotesTypeNo;
    self.smartDashesType = UITextSmartDashesTypeNo;
    self.smartInsertDeleteType = UITextSmartInsertDeleteTypeNo;
    self.keyboardType = UIKeyboardTypeDefault;
    self.returnKeyType = UIReturnKeyDefault;
  }
  return self;
}

- (BOOL)active { return self.owner.inputEnabled && self.owner.terminalEditor == self; }
- (BOOL)canBecomeFirstResponder { return self.active && [super canBecomeFirstResponder]; }
// UIKit must still offer Backspace when the local document is empty.
- (BOOL)hasText { return self.active || [super hasText]; }

- (NSString *)moveCursor:(NSInteger)position {
  NSInteger delta = position - self.terminalCursor;
  self.terminalCursor = position;
  return WhipRepeat(delta < 0 ? WhipLeft : WhipRight, labs(delta));
}

- (void)reconcile {
  if (!self.active || self.suppressChanges || self.mutationDepth) return;
  NSString *next = self.text ?: @"";
  NSArray *oldPoints = WhipScalars(self.sentComposition);
  NSArray *newPoints = WhipScalars(next);
  NSUInteger prefix = 0, suffix = 0;
  while (prefix < MIN(oldPoints.count, newPoints.count) && [oldPoints[prefix] isEqual:newPoints[prefix]]) prefix++;
  while (suffix < MIN(oldPoints.count, newPoints.count) - prefix &&
         [oldPoints[oldPoints.count - suffix - 1] isEqual:newPoints[newPoints.count - suffix - 1]]) suffix++;
  NSMutableString *data = [NSMutableString new];
  if (![self.sentComposition isEqual:next]) {
    [data appendString:[self moveCursor:oldPoints.count - suffix]];
    [data appendString:WhipRepeat(WhipBackspace, oldPoints.count - suffix - prefix)];
    NSString *inserted = [[newPoints subarrayWithRange:NSMakeRange(prefix, newPoints.count - suffix - prefix)] componentsJoinedByString:@""];
    [data appendString:WhipTerminalText(inserted)];
    self.terminalCursor = newPoints.count - suffix;
  }
  NSUInteger selection = MIN(NSMaxRange(self.selectedRange), next.length);
  [data appendString:[self moveCursor:WhipScalars([next substringToIndex:selection]).count]];
  BOOL hadMarked = self.markedTextRange != nil;
  BOOL hasNewline = [next rangeOfString:@"\n"].location != NSNotFound ||
    [next rangeOfString:@"\r"].location != NSNotFound;
  BOOL composing = hadMarked && next.length > 0 && !hasNewline;
  BOOL oversized = composing && next.length > WhipMaximumCompositionLength;
  if (!composing) {
    NSString *committed = (!hasNewline && next.length > 0) ? [next copy] : @"";
    [self clearInputContext];
    self.lastCommittedMarkedText = committed;
  } else if (!oversized) {
    self.sentComposition = next;
    self.lastCommittedMarkedText = @"";
  }
  if (data.length) [self.owner emit:data];
  if (oversized || (hasNewline && hadMarked)) [self.owner resetEditor];
}

- (void)clearInputContext {
  // Keep the first responder while dropping text that already reached the terminal.
  self.suppressChanges = YES;
  if (self.markedTextRange) [super unmarkText];
  if (self.text.length) self.text = @"";
  self.sentComposition = @"";
  self.lastCommittedMarkedText = @"";
  self.terminalCursor = 0;
  [self.undoManager removeAllActions];
  self.suppressChanges = NO;
}

- (void)insertText:(NSString *)text {
  if (!self.active || self.suppressChanges) return;
  if (!self.mutationDepth) {
    self.lastCommittedMarkedText = @"";
    if ([text isEqual:@"\t"]) { [self.owner sendControl:text]; return; }
    if (!self.markedTextRange || self.text.length == 0) {
      if (self.markedTextRange) [self clearInputContext];
      [self.owner emit:WhipTerminalText(text)];
      return;
    }
  }
  self.mutationDepth++;
  [super insertText:text];
  self.mutationDepth--;
  [self reconcile];
}

- (void)setMarkedText:(NSString *)markedText selectedRange:(NSRange)selectedRange {
  if (!self.active || self.suppressChanges) return;
  self.lastCommittedMarkedText = @"";
  self.mutationDepth++;
  [super setMarkedText:markedText selectedRange:selectedRange];
  self.mutationDepth--;
  [self reconcile];
}

- (void)unmarkText {
  if (!self.active || self.suppressChanges) return;
  self.mutationDepth++;
  [super unmarkText];
  self.mutationDepth--;
  [self reconcile];
}

- (void)replaceRange:(UITextRange *)range withText:(NSString *)text {
  if (!self.active || self.suppressChanges || !range) return;
  if (!self.mutationDepth) {
    UITextRange *marked = self.markedTextRange;
    if (!marked && !range.isEmpty) return;
    UITextPosition *beginning = self.beginningOfDocument;
    NSInteger start = [self offsetFromPosition:beginning toPosition:range.start];
    NSInteger end = [self offsetFromPosition:beginning toPosition:range.end];
    if (!marked) {
      if (start == 0 && end == 0) {
        NSString *committed = self.lastCommittedMarkedText;
        self.lastCommittedMarkedText = @"";
        NSString *replacement = text ?: @"";
        if (committed.length > 0 && [replacement hasPrefix:committed]) {
          replacement = [replacement substringFromIndex:committed.length];
        }
        if (replacement.length > 0) [self insertText:replacement];
      }
      return;
    }
    NSInteger markStart = [self offsetFromPosition:beginning toPosition:marked.start];
    NSInteger markEnd = [self offsetFromPosition:beginning toPosition:marked.end];
    if (start < markStart || end < start || end > markEnd) return;
  }
  self.mutationDepth++;
  [super replaceRange:range withText:text];
  self.mutationDepth--;
  [self reconcile];
}

- (void)deleteBackward {
  if (!self.active || self.suppressChanges) return;
  if ((!self.markedTextRange || self.text.length == 0) && !self.mutationDepth) {
    if (self.markedTextRange) [self clearInputContext];
    else self.lastCommittedMarkedText = @"";
    [self.owner emit:WhipBackspace];
    return;
  }
  self.mutationDepth++;
  [super deleteBackward];
  self.mutationDepth--;
  [self reconcile];
}

- (void)pressesBegan:(NSSet<UIPress *> *)presses withEvent:(UIPressesEvent *)event {
  NSMutableSet *remaining = [presses mutableCopy];
  for (UIPress *press in presses) {
    UIKey *key = press.key;
    if (!key || !self.active) continue;
    NSString *data = WhipTerminalKeySequence(key.keyCode, key.modifierFlags, key.characters,
      key.charactersIgnoringModifiers, self.owner.applicationCursorKeys, self.owner.kittyKeyboardReportAll);
    if (!data) continue;
    [remaining removeObject:press];
    [self.owner sendControl:data];
  }
  if (remaining.count) [super pressesBegan:remaining withEvent:event];
}
@end

@implementation WhipTerminalInputView
- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    _binding = @"";
    self.clipsToBounds = YES;
    self.accessibilityElementsHidden = YES;
    [self resetEditor];
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(blurInput)
      name:UIApplicationWillResignActiveNotification object:nil];
  }
  return self;
}
- (void)dealloc { [NSNotificationCenter.defaultCenter removeObserver:self]; }
- (UITextView *)editor { return self.terminalEditor; }
// Disabling UIView interaction also prevents UIKit keyboard focus. Let touch
// hit testing pass through while keeping the editor eligible for first responder.
- (BOOL)pointInside:(CGPoint)point withEvent:(UIEvent *)event { return NO; }
- (void)setBinding:(NSString *)binding {
  if ([_binding isEqual:binding]) return;
  _binding = [binding copy];
  [self resetEditor];
}
- (void)setInputEnabled:(BOOL)enabled {
  _inputEnabled = enabled;
  if (enabled) [self focusInput]; else [self blurInput];
}
- (void)setModifiedInput:(BOOL)modifiedInput {
  if (_modifiedInput == modifiedInput) return;
  _modifiedInput = modifiedInput;
  [self.terminalEditor clearInputContext];
}
- (void)handOver {
  // Stop forwarding edits immediately. The composer will take first responder
  // directly, without dismissing the keyboard between the two editors.
  _inputEnabled = NO;
  [self.terminalEditor clearInputContext];
}
- (void)focusInput {
  if (self.inputEnabled && self.window && UIApplication.sharedApplication.applicationState != UIApplicationStateBackground)
    [self.terminalEditor becomeFirstResponder];
}
- (void)blurInput {
  self.terminalEditor.owner = nil;
  [self.terminalEditor resignFirstResponder];
  [self resetEditor];
}
- (void)resetEditor {
  WhipTerminalTextView *old = self.terminalEditor;
  BOOL focused = old.isFirstResponder;
  old.owner = nil; // Resigning can finish composing; stale edits must not escape.
  [old clearInputContext];
  self.terminalEditor = [[WhipTerminalTextView alloc] initWithOwner:self];
  [self addSubview:self.terminalEditor];
  // A renderer reset can replace the active editor during foreground restore.
  // Transfer focus before removing it so UIKit can keep the keyboard up.
  if (focused) [self focusInput];
  [old removeFromSuperview];
}
- (void)prepareForCommand {
  if (self.terminalEditor.isFirstResponder) [self.terminalEditor clearInputContext];
  else [self resetEditor];
}
- (void)emit:(NSString *)data {
  if (self.inputEnabled && data.length && self.onTerminalInput)
    self.onTerminalInput(@{@"binding":self.binding, @"data":data});
}
- (void)sendControl:(NSString *)data {
  [self prepareForCommand];
  [self emit:data];
}
- (void)barrier:(NSString *)binding commandId:(NSNumber *)commandId {
  if (![self.binding isEqual:binding]) return;
  [self prepareForCommand];
  if (self.onTerminalInput) self.onTerminalInput(@{@"binding":binding, @"commandId":commandId});
}
- (void)didMoveToWindow {
  [super didMoveToWindow];
  if (!self.window) [self blurInput];
}
@end
