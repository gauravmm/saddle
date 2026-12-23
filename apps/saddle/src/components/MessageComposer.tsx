import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { LucideIcon } from 'lucide-react-native';
import ArrowUp from 'lucide-react-native/icons/arrow-up';
import Maximize2 from 'lucide-react-native/icons/maximize-2';
import Plus from 'lucide-react-native/icons/plus';
import {
  findNodeHandle,
  Platform,
  View,
  type ColorValue,
  type TextInputInstance,
} from 'react-native';

import {
  APP_GLASS_BORDER_CLASS_NAME,
  COMPOSER_GLASS_SURFACE_PROPS,
} from '../lib/appGlass';
import { useAppFontScale } from '../hooks/useAppFontScale';
import { cn } from '../lib/utils';
import { hapticSend } from '../services/interactionFeedback';
import { watchComposerFont } from '../services/composerFont';
import { watchComposerImagePaste } from '../services/composerImagePaste';
import {
  discardClipboardAttachment,
  type ClipboardAttachmentResult,
} from '../services/attachmentPaste';
import { useTheme } from '../theme';
import { GlassSurface } from './GlassSurface';
import { Button } from './ui/button';
import { Input } from './ui/input';

const COMPOSER_LINE_HEIGHT = 24;
const COMPOSER_INPUT_PADDING = 12;
const COMPOSER_MAX_LINES = 7;
const COMPOSER_CONTROL_CLASS = 'size-11 rounded-full px-0';
const COMPOSER_COMPACT_INPUT_LEFT = 54;
const COMPOSER_COMPACT_INPUT_RIGHT = 100;
const COMPOSER_TOOLBAR_HEIGHT = 50;

type ComposerInputProps = Omit<React.ComponentProps<typeof Input>, 'defaultValue' | 'value'> & {
  initialValue: string;
  pasteTargetKey?: string;
  onImagePaste?: (attachment: ClipboardAttachmentResult) => void;
  onImagePasteError?: (error: Error) => void;
};

/**
 * Keeps Android's native text value uncontrolled while an IME composition is
 * active. Terminal and agent chat must share this behavior so partial IME
 * results are never replaced by a React render.
 */
export function ComposerInput({
  initialValue,
  ref,
  onLayout,
  pasteTargetKey,
  onImagePaste,
  onImagePasteError,
  ...props
}: ComposerInputProps) {
  const nativeInitialValue = useRef(initialValue).current;
  const input = useRef<TextInputInstance | null>(null);
  const laidOut = useRef(false);
  const fontBinding = useRef<{ tag: number; stop: () => void } | null>(null);
  const binding = useRef<{ tag: number; stop: () => void } | null>(null);
  const callbacks = useRef({ pasteTargetKey, onImagePaste, onImagePasteError });
  callbacks.current = { pasteTargetKey, onImagePaste, onImagePasteError };
  const enabled = Boolean(onImagePaste);
  const connect = useCallback(() => {
    if (!laidOut.current) return;
    const tag = findNodeHandle(input.current);
    if (tag == null) return;
    if (fontBinding.current?.tag !== tag) {
      fontBinding.current?.stop();
      fontBinding.current = { tag, stop: watchComposerFont(tag) };
    }
    if (!enabled || binding.current?.tag === tag) return;
    binding.current?.stop();
    const targetKey = pasteTargetKey;
    binding.current = {
      tag,
      stop: watchComposerImagePaste(
        tag,
        attachment => {
          if (callbacks.current.pasteTargetKey !== targetKey || !callbacks.current.onImagePaste) {
            discardClipboardAttachment(attachment);
            return;
          }
          callbacks.current.onImagePaste(attachment);
        },
        error => {
          if (callbacks.current.pasteTargetKey === targetKey)
            callbacks.current.onImagePasteError?.(error);
        },
      ),
    };
  }, [enabled, pasteTargetKey]);
  useEffect(() => {
    connect();
    return () => {
      fontBinding.current?.stop();
      fontBinding.current = null;
      binding.current?.stop();
      binding.current = null;
    };
  }, [connect]);
  const setInputRef = useCallback((handle: TextInputInstance | null) => {
    input.current = handle;
    if (typeof ref === 'function') ref(handle);
    else if (ref) ref.current = handle;
  }, [ref]);
  return (
    <Input
      {...props}
      ref={setInputRef}
      defaultValue={nativeInitialValue}
      onLayout={event => {
        laidOut.current = true;
        connect();
        onLayout?.(event);
      }}
    />
  );
}

interface MessageComposerProps extends ComposerInputProps {
  actions: {
    actionColor: ColorValue;
    attachLabel: string;
    expandLabel: string;
    expandTestID?: string;
    onAttach: () => void;
    onExpand: () => void;
    onSend: () => boolean;
    sendIcon?: LucideIcon;
    sendLabel: string;
    sendTestID?: string;
    sendClassName?: string;
    sendColor: ColorValue;
    sendDisabled?: boolean;
  };
  beforeInput?: ReactNode;
  className?: string;
  /**
   * Fill the parent with these instead of the bubble's own controls. The text
   * field stays mounted either way, so it keeps focus, selection and keyboard.
   */
  fullScreen?: { backdrop: ReactNode; header: ReactNode; footer: ReactNode };
  glass?: boolean;
  inputClassName?: string;
  inputRef?: Ref<TextInputInstance>;
  surfaceClassName?: string;
}

/** Shared composer layout used by terminal and native agent chat. */
export function MessageComposer({
  actions,
  beforeInput,
  className,
  fullScreen,
  glass = false,
  inputClassName,
  inputRef,
  surfaceClassName,
  ...inputProps
}: MessageComposerProps) {
  const { colors } = useTheme();
  const fontScale = useAppFontScale();
  const minInputHeight = COMPOSER_LINE_HEIGHT * fontScale + COMPOSER_INPUT_PADDING * 2;
  const maxInputHeight = COMPOSER_LINE_HEIGHT * fontScale * COMPOSER_MAX_LINES
    + COMPOSER_INPUT_PADDING * 2;
  const [contentHeight, setContentHeight] = useState(minInputHeight);
  const [focused, setFocused] = useState(false);
  const hasDraft = inputProps.initialValue.length > 0;
  const expanded = focused || hasDraft;
  const SendIcon = actions.sendIcon ?? ArrowUp;
  const actionColor = glass ? colors.text : actions.actionColor;
  // iOS Fabric emits content-size changes during layout. Give wrapped text
  // intrinsic height so that typing another line can trigger that layout.
  const intrinsicHeight = Platform.OS === 'ios';
  const inputSize = expanded && intrinsicHeight
    ? { height: 'auto' as const, minHeight: minInputHeight, maxHeight: maxInputHeight }
    : { height: expanded ? Math.max(minInputHeight, Math.min(contentHeight, maxInputHeight)) : minInputHeight };
  const surfaceContent = (
    <>
      {fullScreen && <View className="absolute inset-0">{fullScreen.backdrop}</View>}
      {fullScreen?.header}
      {beforeInput}
      {/* Keep the native input parent mounted when focus changes the layout. */}
      <View
        collapsable={false}
        className={cn('min-w-0', fullScreen && 'min-h-0 flex-1')}
        style={fullScreen ? undefined : { paddingTop: expanded ? 0 : 4, paddingBottom: expanded ? COMPOSER_TOOLBAR_HEIGHT : 4 }}
      >
        {!fullScreen && <Button
          accessibilityLabel={actions.attachLabel}
          className={cn(COMPOSER_CONTROL_CLASS, 'absolute bottom-1.5 left-1.5 z-10')}
          variant="ghost"
          onPress={actions.onAttach}
        >
          <Plus size={26} color={actionColor} />
        </Button>}
        <ComposerInput
          {...inputProps}
          ref={inputRef}
          className={cn(
            'rounded-none border-0 bg-transparent px-4 py-3 text-[17px] leading-6 shadow-none dark:bg-transparent',
            inputClassName,
          )}
          style={[inputProps.style, !fullScreen && {
            ...inputSize,
            paddingLeft: expanded ? 16 : COMPOSER_COMPACT_INPUT_LEFT,
            paddingRight: expanded ? 16 : COMPOSER_COMPACT_INPUT_RIGHT,
          }]}
          onContentSizeChange={intrinsicHeight ? inputProps.onContentSizeChange : event => {
            setContentHeight(Math.ceil(event.nativeEvent.contentSize.height));
            inputProps.onContentSizeChange?.(event);
          }}
          onFocus={event => {
            setFocused(true);
            inputProps.onFocus?.(event);
          }}
          onBlur={event => {
            setFocused(false);
            inputProps.onBlur?.(event);
          }}
          scrollEnabled={!!fullScreen || expanded && (intrinsicHeight || contentHeight > maxInputHeight)}
        />
        {!fullScreen && <View collapsable={false} className="absolute bottom-1.5 right-1.5 flex-row items-center justify-end">
          {expanded && (
            <Button
              testID={actions.expandTestID}
              accessibilityLabel={actions.expandLabel}
              className={COMPOSER_CONTROL_CLASS}
              variant="ghost"
              onPress={actions.onExpand}
            >
              <Maximize2 size={20} color={actionColor} />
            </Button>
          )}
          <Button
            testID={actions.sendTestID}
            accessibilityLabel={actions.sendLabel}
            className={COMPOSER_CONTROL_CLASS}
            disabled={actions.sendDisabled}
            variant="ghost"
            onPress={hapticSend(actions.onSend)}
          >
            <View className={cn('size-9 items-center justify-center rounded-full bg-primary', actions.sendClassName)}>
              <SendIcon size={22} color={actions.sendColor} />
            </View>
          </Button>
        </View>}
      </View>
      {fullScreen?.footer}
    </>
  );
  // Keep every ancestor of the text field native, so that a layout change never moves it.
  return (
    <View collapsable={false} className={cn('min-w-0', fullScreen && 'flex-1', className)}>
      {glass ? (
        <GlassSurface
          collapsable={false}
          className={cn(
            'min-w-0 overflow-hidden rounded-[28px]',
            APP_GLASS_BORDER_CLASS_NAME,
            surfaceClassName,
            fullScreen && 'flex-1 rounded-none border-0',
          )}
          {...COMPOSER_GLASS_SURFACE_PROPS}
        >
          {surfaceContent}
        </GlassSurface>
      ) : (
        <View
          collapsable={false}
          className={cn(
            'min-w-0 overflow-hidden rounded-[28px] border border-border bg-card',
            surfaceClassName,
            fullScreen && 'flex-1 rounded-none border-0',
          )}
        >
          {surfaceContent}
        </View>
      )}
    </View>
  );
}
