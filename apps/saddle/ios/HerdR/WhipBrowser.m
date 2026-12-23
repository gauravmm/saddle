#import "WhipBrowser.h"
#import <WebKit/WebKit.h>
#import <Security/Security.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <objc/runtime.h>
#import <errno.h>
#import <Network/Network.h>
#import <Network/NSURLSession+Network.h>

static NSString *const WhipBrowserProxyError = @"BROWSER_PROXY";
static NSString *const WhipBrowserRouteChanged = @"WhipBrowserRouteChanged";
static const NSInteger WhipBrowserBlockedProxyPort = 9;

@interface WhipBrowserRoute ()
@property(nonatomic, copy) NSString *runtime;
@property(nonatomic) NSInteger port;
@property(nonatomic, strong) NSMutableDictionary<NSString *, WKWebsiteDataStore *> *stores;
@property(nonatomic, strong) NSHashTable<WKWebsiteDataStore *> *retired;
@end

@implementation WhipBrowserRoute
+ (WhipBrowserRoute *)shared {
  static WhipBrowserRoute *route;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    route = [WhipBrowserRoute new];
    route.runtime = @"";
    route.port = -1;
    route.stores = [NSMutableDictionary new];
    route.retired = [NSHashTable weakObjectsHashTable];
  });
  return route;
}
+ (nw_proxy_config_t)proxyForPort:(NSInteger)port API_AVAILABLE(ios(17.0)) {
  NSString *service = [NSString stringWithFormat:@"%ld", (long)(port > 0 ? port : WhipBrowserBlockedProxyPort)];
  nw_endpoint_t endpoint = nw_endpoint_create_host("127.0.0.1", service.UTF8String);
  nw_proxy_config_t proxy = nw_proxy_config_create_socksv5(endpoint);
  // Active iOS routes explicitly allow direct fallback. Retired routes keep
  // fallback disabled so old documents are not deliberately reactivated.
  nw_proxy_config_set_failover_allowed(proxy, port > 0);
  return proxy;
}
+ (WKWebsiteDataStore *)websiteDataStoreForRoute:(NSString *)encoded {
  NSAssert(NSThread.isMainThread, @"Browser routes belong to the main queue");
  id value = [NSJSONSerialization JSONObjectWithData:[encoded dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  BOOL valid = [value isKindOfClass:NSArray.class] && [value count] == 2
    && [value[0] isKindOfClass:NSString.class]
    && (value[1] == NSNull.null || ([value[1] isKindOfClass:NSString.class] && [value[1] length]));
  BOOL tunneled = valid && value[1] != NSNull.null;
  if (valid) encoded = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:value
    options:NSJSONWritingWithoutEscapingSlashes error:nil] encoding:NSUTF8StringEncoding];
  WhipBrowserRoute *route = self.shared;
  BOOL allowed = valid && ((route.port == 0 && !tunneled && [route.runtime isEqual:@"*"])
    || (route.port > 0 && tunneled && [route.runtime isEqual:value[0]]));
  if (@available(iOS 17.0, *)) {
    if (allowed && route.stores[encoded]) return route.stores[encoded];
    // Never point a retired tunnel store at a different host's live proxy.
    WKWebsiteDataStore *store = [WKWebsiteDataStore nonPersistentDataStore];
    if (!allowed || tunneled) store.proxyConfigurations = @[[self proxyForPort:allowed ? route.port : -1]];
    if (allowed) route.stores[encoded] = store;
    else [route.retired addObject:store];
    return store;
  }
  // On 16.4 there is no public proxy API. prepare rejects tunnel descriptors
  // before BrowserSurface supplies a source or restores navigation state.
  return [WKWebsiteDataStore nonPersistentDataStore];
}
+ (BOOL)allowsBrowser:(WKWebView *)browser {
  if (@available(iOS 17.0, *)) {
    return [self.shared.stores.allValues containsObject:browser.configuration.websiteDataStore];
  }
  return YES;
}
+ (NSArray<WKWebsiteDataStore *> *)allStores {
  NSMutableSet *stores = [NSMutableSet setWithArray:self.shared.stores.allValues];
  [stores addObjectsFromArray:self.shared.retired.allObjects];
  return stores.allObjects;
}
+ (void)configureRuntime:(NSString *)runtime port:(NSInteger)port {
  WhipBrowserRoute *route = self.shared;
  route.runtime = @"";
  route.port = -1;
  if (@available(iOS 17.0, *)) {
    for (WKWebsiteDataStore *store in route.stores.allValues) {
      store.proxyConfigurations = @[[self proxyForPort:-1]];
      [route.retired addObject:store];
    }
  }
  [route.stores removeAllObjects];
  [[NSNotificationCenter defaultCenter] postNotificationName:WhipBrowserRouteChanged object:nil];
  route.runtime = runtime;
  route.port = port;
}
@end

static const CGFloat WhipBrowserScreenshotLimit = 1024;
static const CGFloat WhipBrowserJPEGQuality = 0.75;
static NSString *const WhipBrowserUnavailable = @"BROWSER_UNAVAILABLE";
static NSString *const WhipBrowserEvaluation = @"BROWSER_EVALUATE";
static NSString *const WhipBrowserPopupResult = @"{\"whipNativeError\":\"unexpected_popup\"}";
static NSString *const WhipBrowserDialogOpened = @"WhipBrowserJavaScriptDialogOpened";
static NSString *const WhipBrowserScreenshot = @"BROWSER_SCREENSHOT";
static NSString *const WhipBrowserInvalidURL = @"BROWSER_URL";
static NSString *const WhipBrowserDownloadError = @"DOWNLOAD_FAILED";
static const int64_t WhipBrowserMaxDownloadBytes = 64 * 1024 * 1024;
static NSString *const WhipDownloadLowStorage = @"Not enough storage. Free up space and download again.";
static NSString *const WhipDownloadFailure = @"Download failed. Try again from the page.";
static NSString *const WhipDownloadSizeLimit = @"Download exceeds the size limit.";
static NSString *const WhipDownloadHTTP = @"The server could not provide the file. Try again from the page.";
static NSString *const WhipDownloadTimeout = @"The download timed out. Check your connection and try again.";
static NSString *const WhipDownloadNetwork = @"The connection was interrupted. Check your connection and download again.";
static NSString *const WhipDownloadWrite = @"Could not save the download. Check device storage and try again.";
// Never forward localizedDescription/userInfo: they can include signed URLs and tokens.
static NSString *WhipDownloadErrorMessage(NSError *error, BOOL writing) {
  NSString *message = writing ? WhipDownloadWrite : WhipDownloadFailure;
  NSUInteger depth = 0;
  for (NSError *cause = error; cause && depth++ < 16; cause = cause.userInfo[NSUnderlyingErrorKey]) {
    if (([cause.domain isEqual:NSCocoaErrorDomain] && cause.code == NSFileWriteOutOfSpaceError) ||
        ([cause.domain isEqual:NSPOSIXErrorDomain] && cause.code == ENOSPC)) return WhipDownloadLowStorage;
    if ([cause.domain isEqual:NSURLErrorDomain]) {
      switch (cause.code) {
        case NSURLErrorBadServerResponse: message = WhipDownloadHTTP; break;
        case NSURLErrorTimedOut: message = WhipDownloadTimeout; break;
        case NSURLErrorCannotFindHost:
        case NSURLErrorCannotConnectToHost:
        case NSURLErrorNetworkConnectionLost:
        case NSURLErrorDNSLookupFailed:
        case NSURLErrorNotConnectedToInternet:
        case NSURLErrorSecureConnectionFailed: message = WhipDownloadNetwork; break;
        case NSURLErrorCannotCreateFile:
        case NSURLErrorCannotOpenFile:
        case NSURLErrorCannotWriteToFile:
        case NSURLErrorCannotMoveFile: message = WhipDownloadWrite; break;
        default: break;
      }
    } else if ([cause.domain isEqual:NSCocoaErrorDomain]) {
      message = WhipDownloadWrite;
    } else if ([cause.domain isEqual:NSPOSIXErrorDomain] &&
               (writing || cause.code == EACCES || cause.code == EIO || cause.code == EROFS || cause.code == EDQUOT)) {
      message = WhipDownloadWrite;
    }
  }
  return message;
}

@interface WhipBrowserDownload : NSObject <WKDownloadDelegate>
@property(nonatomic, strong) WKDownload *download;
@property(nonatomic, strong) NSURL *file;
@property(nonatomic, strong) NSTimer *timer;
@property(nonatomic, copy) NSString *mimeType;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic) int64_t maxBytes;
@property(nonatomic) NSUInteger redirects;
@property(nonatomic) BOOL cancelled;
@property(nonatomic) int64_t bytes;
@property(nonatomic, copy) NSString *error;
- (void)cancel;
@end

@implementation WhipBrowserDownload
- (void)cancel
{
  self.cancelled = YES;
  [self.timer invalidate];
  self.timer = nil;
  WKDownload *download = self.download;
  self.download = nil;
  NSURL *file = self.file;
  [download cancel:^(NSData *resumeData) {
    if (file) [[NSFileManager defaultManager] removeItemAtURL:file error:nil];
  }];
  if (self.file) [[NSFileManager defaultManager] removeItemAtURL:self.file error:nil];
  if (self.reject) self.reject(WhipBrowserDownloadError, self.error ?: WhipDownloadFailure, nil);
  self.resolve = nil;
  self.reject = nil;
}
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response
 suggestedFilename:(NSString *)suggestedFilename completionHandler:(void (^)(NSURL *))completionHandler
{
  NSInteger status = [response isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)response).statusCode : 0;
  BOOL validStatus = status >= 200 && status < 300 && status != 206;
  if (self.cancelled || !validStatus || response.expectedContentLength > self.maxBytes) {
    if (!self.cancelled) self.error = !validStatus
      ? (status >= 100 && status <= 599
        ? [NSString stringWithFormat:@"The server could not provide the file (HTTP %ld). Try again from the page.", (long)status]
        : WhipDownloadHTTP)
      : WhipDownloadSizeLimit;
    completionHandler(nil);
    [self cancel];
    return;
  }
  NSURL *directory = [[[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject
      URLByAppendingPathComponent:@"whip-browser-downloads" isDirectory:YES];
  NSError *error = nil;
  if (![[NSFileManager defaultManager] createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:&error]) {
    self.error = WhipDownloadErrorMessage(error, YES);
    completionHandler(nil);
    [self cancel];
    return;
  }
  // A server's filename cannot select either the phone cache path or host path.
  self.file = [directory URLByAppendingPathComponent:NSUUID.UUID.UUIDString];
  self.mimeType = response.MIMEType ?: @"application/octet-stream";
  __weak WhipBrowserDownload *weakSelf = self;
  self.timer = [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *timer) {
    WhipBrowserDownload *job = weakSelf;
    if (!job) { [timer invalidate]; return; }
    NSNumber *size = [[NSFileManager defaultManager] attributesOfItemAtPath:job.file.path error:nil][NSFileSize];
    job.bytes = MAX(size.longLongValue, job.download.progress.completedUnitCount);
    if (job.bytes > job.maxBytes) { job.error = WhipDownloadSizeLimit; [job cancel]; return; }
  }];
  completionHandler(self.file);
}
- (void)download:(WKDownload *)download willPerformHTTPRedirection:(NSHTTPURLResponse *)response
 newRequest:(NSURLRequest *)request decisionHandler:(void (^)(WKDownloadRedirectPolicy))decisionHandler
{
  NSURL *url = request.URL;
  BOOL valid = ([url.scheme isEqualToString:@"http"] || [url.scheme isEqualToString:@"https"])
    && url.host.length && !url.user && !url.password
    && (!([response.URL.scheme isEqualToString:@"https"]) || [url.scheme isEqualToString:@"https"]);
  if (self.cancelled || !valid || ++self.redirects > 10) {
    decisionHandler(WKDownloadRedirectPolicyCancel);
    [self cancel];
  } else decisionHandler(WKDownloadRedirectPolicyAllow);
}
- (void)downloadDidFinish:(WKDownload *)download
{
  [self.timer invalidate];
  self.timer = nil;
  NSNumber *size = [[NSFileManager defaultManager] attributesOfItemAtPath:self.file.path error:nil][NSFileSize];
  if (self.cancelled) return;
  if (!size || size.longLongValue > self.maxBytes) {
    self.error = size ? WhipDownloadSizeLimit : WhipDownloadWrite;
    [self cancel]; return;
  }
  if (self.resolve) self.resolve(@{@"local_path": self.file.path, @"bytes": size, @"mime_type": self.mimeType});
  self.resolve = nil;
  self.reject = nil;
}
- (void)download:(WKDownload *)download didReceiveAuthenticationChallenge:(NSURLAuthenticationChallenge *)challenge
 completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *))completionHandler
{
  completionHandler(NSURLSessionAuthChallengePerformDefaultHandling, nil);
}
- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)resumeData
{
  if (self.cancelled) return;
  if (!self.error) self.error = WhipDownloadErrorMessage(error, NO);
  [self cancel];
}
@end

@interface WhipBrowser ()
@property(nonatomic, strong) NSMutableDictionary<NSString *, WhipBrowserDownload *> *downloads;
@property(nonatomic, strong) NSMutableDictionary<NSString *, id> *savedStates;
@property(nonatomic, strong) NSHashTable<WKWebView *> *managedBrowsers;
@property(nonatomic, strong) NSMutableSet<NSURLSession *> *faviconSessions;
@end

/** Native operations are reachable only from React Native, never a webpage bridge. */
@implementation WhipBrowser
@synthesize viewRegistry_DEPRECATED = _viewRegistry_DEPRECATED;

RCT_EXPORT_MODULE(WhipBrowser)

+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

- (instancetype)init {
  if ((self = [super init])) {
    _managedBrowsers = [NSHashTable weakObjectsHashTable];
    _faviconSessions = [NSMutableSet new];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(routeChanged:) name:WhipBrowserRouteChanged object:nil];
  }
  return self;
}

- (void)dealloc { [[NSNotificationCenter defaultCenter] removeObserver:self]; }

- (NSDictionary *)constantsToExport {
  return @{@"supportsProxy": @([self.class supportsProxy])};
}

+ (BOOL)supportsProxy {
  // Public per-data-store proxy APIs are available from iOS 17. This feature
  // intentionally permits direct fallback; it is not a traffic privacy guard.
  if (@available(iOS 17.0, *)) return YES;
  return NO;
}

- (void)routeChanged:(NSNotification *)notification {
  for (NSURLSession *session in self.faviconSessions) [session invalidateAndCancel];
  [self.faviconSessions removeAllObjects];
  for (WhipBrowserDownload *job in self.downloads.allValues) [job cancel];
  [self.savedStates removeAllObjects];
  for (WKWebView *browser in self.managedBrowsers) {
    [browser stopLoading];
    [browser loadHTMLString:@"" baseURL:nil];
  }
}

RCT_EXPORT_METHOD(configureProxy:(NSString *)runtimeId port:(double)port
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  if (![self.class supportsProxy]) {
    reject(WhipBrowserProxyError, @"Browser tunneling requires iOS 17 or later", nil);
    return;
  }
  if (@available(iOS 17.0, *)) {
    // Invalid setup also retires the previous route, rather than leaving it live.
    BOOL valid = isfinite(port) && port == floor(port) && port >= -1 && port <= UINT16_MAX
      && ((port == -1 && !runtimeId.length) || (port == 0 && [runtimeId isEqual:@"*"])
        || (port > 0 && runtimeId.length && ![runtimeId isEqual:@"*"]));
    [WhipBrowserRoute configureRuntime:valid ? runtimeId : @"" port:valid ? (NSInteger)port : -1];
    if (valid) resolve(nil);
    else reject(WhipBrowserProxyError, @"Invalid browser proxy route", nil);
  } else reject(WhipBrowserProxyError, @"Browser tunneling requires iOS 17 or later", nil);
}

RCT_EXPORT_METHOD(favicon:(NSString *)runtimeId url:(NSString *)url
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSURLComponents *address = [NSURLComponents componentsWithString:url];
  WhipBrowserRoute *route = WhipBrowserRoute.shared;
  BOOL supported = [self.class supportsProxy];
  if (![@[@"http", @"https"] containsObject:address.scheme] || !address.host.length
      || address.user != nil || address.password != nil || !address.URL
      || (supported && (route.port < 0 || (route.port > 0 && ![route.runtime isEqual:runtimeId])))) {
    reject(WhipBrowserProxyError, @"Browser icon route is unavailable", nil); return;
  }
  NSURLSessionConfiguration *configuration = NSURLSessionConfiguration.ephemeralSessionConfiguration;
  configuration.HTTPCookieStorage = nil;
  configuration.URLCredentialStorage = nil;
  configuration.timeoutIntervalForResource = 15;
  if (@available(iOS 17.0, *))
    configuration.proxyConfigurations = route.port > 0 ? @[[WhipBrowserRoute proxyForPort:route.port]] : @[];
  NSURLSession *session = [NSURLSession sessionWithConfiguration:configuration];
  [self.faviconSessions addObject:session];
  [[session dataTaskWithURL:address.URL completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      BOOL current = [self.faviconSessions containsObject:session];
      [self.faviconSessions removeObject:session];
      [session finishTasksAndInvalidate];
      if (!current || error || !data.length || data.length > 256 * 1024
          || ![response.MIMEType hasPrefix:@"image/"]) {
        reject(WhipBrowserProxyError, @"Could not load browser icon", nil); return;
      }
      resolve([NSString stringWithFormat:@"data:%@;base64,%@", response.MIMEType, [data base64EncodedStringWithOptions:0]]);
    });
  }] resume];
}

- (WKWebView *)browserInView:(UIView *)view
{
  if ([view isKindOfClass:WKWebView.class]) return (WKWebView *)view;
  for (UIView *child in view.subviews) {
    WKWebView *browser = [self browserInView:child];
    if (browser) return browser;
  }
  return nil;
}

- (void)withBrowser:(NSNumber *)tag
            reject:(RCTPromiseRejectBlock)reject
            action:(void (^)(WKWebView *))action
{
  // RCTViewRegistry resolves Fabric tags in the bridgeless app. The supplied
  // tag belongs to our non-collapsible container, not WebView's JS wrapper.
  WKWebView *browser = [self browserInView:[self.viewRegistry_DEPRECATED viewForReactTag:tag]];
  if (!browser) {
    reject(WhipBrowserUnavailable, @"Browser tab is no longer mounted", nil);
    return;
  }
  if ([self.managedBrowsers containsObject:browser] && ![WhipBrowserRoute allowsBrowser:browser]) {
    reject(WhipBrowserProxyError, @"Browser route changed. Reopen this tab.", nil);
    return;
  }
  action(browser);
}

RCT_EXPORT_METHOD(prepare:(NSNumber *)tag
                  runtimeId:(NSString *)runtimeId
                  tunnelHostId:(NSString *)tunnelHostId
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    if (tunnelHostId.length) {
      if (![self.class supportsProxy]) {
        reject(WhipBrowserProxyError, @"SSH browser tunneling is unavailable on this device", nil); return;
      }
      if (@available(iOS 17.0, *)) {} else {
        reject(WhipBrowserProxyError, @"Browser tunneling requires iOS 17 or later", nil); return;
      }
    }
    if ([self.class supportsProxy]) {
      NSData *data = [NSJSONSerialization dataWithJSONObject:@[runtimeId ?: @"", tunnelHostId.length ? tunnelHostId : NSNull.null] options:0 error:nil];
      NSString *encoded = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
      if (![WhipBrowserRoute allowsBrowser:browser] || browser.configuration.websiteDataStore != [WhipBrowserRoute websiteDataStoreForRoute:encoded]) {
        reject(WhipBrowserProxyError, @"Browser route is unavailable or changed", nil); return;
      }
    }
    browser.allowsBackForwardNavigationGestures = YES;
    [self.managedBrowsers addObject:browser];
    resolve(nil);
  }];
}

RCT_EXPORT_METHOD(endSession)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    [WhipBrowserRoute.shared.stores removeAllObjects];
    [self.savedStates removeAllObjects];
  });
}

RCT_EXPORT_METHOD(saveState:(NSNumber *)tag
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    id state = browser.interactionState;
    if (!state) { resolve(nil); return; }
    if (!self.savedStates) self.savedStates = [NSMutableDictionary new];
    NSString *token = NSUUID.UUID.UUIDString;
    self.savedStates[token] = state;
    resolve(token);
  }];
}

RCT_EXPORT_METHOD(restoreState:(NSNumber *)tag
                  token:(NSString *)token
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    id state = self.savedStates[token];
    [self.savedStates removeObjectForKey:token];
    if (!state) { resolve(@NO); return; }
    browser.interactionState = state;
    resolve(@YES);
  }];
}

RCT_EXPORT_METHOD(discardState:(NSString *)token)
{
  [self.savedStates removeObjectForKey:token];
}

RCT_EXPORT_METHOD(defaultUserAgent:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.defaultWebpagePreferences.preferredContentMode = WKContentModeMobile;
  WKWebView *browser = [[WKWebView alloc] initWithFrame:CGRectZero configuration:configuration];
  [browser evaluateJavaScript:@"navigator.userAgent" completionHandler:^(id value, NSError *error) {
    // Keep the temporary view alive until WebKit completes the request.
    (void)browser;
    if (error || ![value isKindOfClass:NSString.class])
      reject(WhipBrowserUnavailable, @"Could not read browser user agent", error);
    else resolve(value);
  }];
}

RCT_EXPORT_METHOD(configureProfile:(NSNumber *)tag
                  userAgent:(NSString *)userAgent
                  contentMode:(NSString *)contentMode
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  NSDictionary *modes = @{@"mobile": @(WKContentModeMobile), @"desktop": @(WKContentModeDesktop),
                           @"recommended": @(WKContentModeRecommended)};
  NSNumber *mode = modes[contentMode];
  if (!mode) { reject(WhipBrowserUnavailable, @"Invalid browser profile", nil); return; }
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    browser.configuration.defaultWebpagePreferences.preferredContentMode = mode.integerValue;
    browser.customUserAgent = userAgent.length ? userAgent : nil;
    resolve(nil);
  }];
}

RCT_EXPORT_METHOD(navigate:(NSNumber *)tag
                  url:(NSString *)url
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  NSURLComponents *address = [NSURLComponents componentsWithString:url];
  if (!([address.scheme isEqualToString:@"http"] || [address.scheme isEqualToString:@"https"]) ||
      !address.host.length || address.user != nil || address.password != nil || !address.URL) {
    reject(WhipBrowserInvalidURL, @"Only valid HTTP and HTTPS links without credentials can be opened", nil);
    return;
  }
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    [browser loadRequest:[NSURLRequest requestWithURL:address.URL]];
    resolve(nil);
  }];
}

RCT_EXPORT_METHOD(evaluate:(NSNumber *)tag
                  script:(NSString *)script
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    __block BOOL finished = NO;
    __block id observer = nil;
    void (^finish)(NSString *, NSError *) = ^(NSString *encoded, NSError *failure) {
      if (finished) return;
      finished = YES;
      if (observer) { [[NSNotificationCenter defaultCenter] removeObserver:observer]; observer = nil; }
      if (failure) reject(WhipBrowserEvaluation, @"Could not evaluate browser action", failure);
      else resolve(encoded);
    };
    observer = [[NSNotificationCenter defaultCenter] addObserverForName:WhipBrowserDialogOpened object:browser queue:nil usingBlock:^(__unused NSNotification *note) {
      finish(WhipBrowserPopupResult, nil);
    }];
    if ([objc_getAssociatedObject(browser, NSSelectorFromString(@"whipJavaScriptDialogOpen")) boolValue]) {
      finish(WhipBrowserPopupResult, nil);
      return;
    }
    [browser evaluateJavaScript:script completionHandler:^(id value, NSError *error) {
      if (error) {
        finish(nil, error);
        return;
      }
      // Android returns JSON-encoded evaluateJavascript results. Preserve that
      // contract, including a DOM program that itself returns a JSON string.
      NSData *encoded = [NSJSONSerialization dataWithJSONObject:value ?: NSNull.null
                                                       options:NSJSONWritingFragmentsAllowed
                                                         error:&error];
      finish(encoded ? [[NSString alloc] initWithData:encoded encoding:NSUTF8StringEncoding] : nil, error);
    }];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      finish(nil, [NSError errorWithDomain:WhipBrowserEvaluation code:1 userInfo:nil]);
    });
  }];
}

RCT_EXPORT_METHOD(download:(NSNumber *)tag
                  identifier:(NSString *)identifier
                  url:(NSString *)url
                  maxBytes:(NSNumber *)maxBytes
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  NSURLComponents *address = [NSURLComponents componentsWithString:url];
  if (!([address.scheme isEqualToString:@"http"] || [address.scheme isEqualToString:@"https"]) ||
      !address.host.length || address.user != nil || address.password != nil || !address.URL ||
      maxBytes.longLongValue < 1 || maxBytes.longLongValue > WhipBrowserMaxDownloadBytes ||
      maxBytes.doubleValue != (double)maxBytes.longLongValue) {
    reject(WhipBrowserDownloadError, @"Invalid browser download request", nil);
    return;
  }
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    WhipBrowserDownload *job = [WhipBrowserDownload new];
    job.maxBytes = maxBytes.longLongValue;
    job.resolve = resolve;
    job.reject = reject;
    if (!self.downloads) self.downloads = [NSMutableDictionary new];
    self.downloads[identifier] = job;
    [browser startDownloadUsingRequest:[NSURLRequest requestWithURL:address.URL] completionHandler:^(WKDownload *download) {
      job.download = download;
      download.delegate = job;
      if (job.cancelled) [job cancel];
    }];
    __weak WhipBrowser *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(125 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      [job cancel];
      [weakSelf.downloads removeObjectForKey:identifier];
    });
  }];
}

RCT_EXPORT_METHOD(cancelDownload:(NSString *)identifier)
{
  [self.downloads[identifier] cancel];
  [self.downloads removeObjectForKey:identifier];
}

- (void)invalidate
{
  [WhipBrowserRoute configureRuntime:@"" port:-1];
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self.savedStates removeAllObjects];
  for (WhipBrowserDownload *job in self.downloads.allValues) [job cancel];
  [self.downloads removeAllObjects];
}

// Public iOS APIs provide a document navigator with an initial folder hint,
// rather than a guaranteed reveal in the standalone Files app.
RCT_EXPORT_METHOD(revealSavedDestination:(NSString *)savedUri directoryUri:(NSString *)directoryUri
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSURL *saved = [NSURL URLWithString:savedUri];
  NSURL *directory = [NSURL URLWithString:directoryUri];
  if (!saved.isFileURL || !directory.isFileURL) {
    reject(@"DESTINATION_OPEN", @"Unsupported saved destination", nil); return;
  }
  BOOL scoped = [directory startAccessingSecurityScopedResource];
  BOOL exists = [[NSFileManager defaultManager] fileExistsAtPath:saved.path];
  if (scoped) [directory stopAccessingSecurityScopedResource];
  if (!exists) {
    reject(@"DESTINATION_OPEN", @"The saved file is missing or access has expired", nil); return;
  }
  UIViewController *presenter = [self downloadPresenter];
  if (!presenter || presenter.isBeingDismissed) {
    reject(@"DESTINATION_OPEN", @"The system document browser is unavailable", nil); return;
  }
  UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc]
    initForOpeningContentTypes:@[UTTypeItem] asCopy:NO];
  picker.directoryURL = directory;
  picker.allowsMultipleSelection = NO;
  // No delegate consumes the selection, starts a scope, or stores a bookmark.
  [presenter presentViewController:picker animated:YES completion:nil];
  resolve(nil);
}

- (UIViewController *)downloadPresenter {
  UIViewController *presenter = nil;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (scene.activationState != UISceneActivationStateForegroundActive || ![scene isKindOfClass:UIWindowScene.class]) continue;
    for (UIWindow *window in ((UIWindowScene *)scene).windows) if (window.isKeyWindow) presenter = window.rootViewController;
  }
  while (presenter.presentedViewController) presenter = presenter.presentedViewController;
  return presenter;
}

RCT_EXPORT_METHOD(screenshot:(NSNumber *)tag
                  annotations:(NSDictionary *)annotations
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    CGSize size = browser.bounds.size;
    if (size.width <= 0 || size.height <= 0) {
      reject(WhipBrowserScreenshot, @"Browser has no drawable viewport", nil);
      return;
    }
    CGFloat scale = MIN(1, WhipBrowserScreenshotLimit / MAX(size.width, size.height));
    CGSize outputSize = CGSizeMake(MAX(1, floor(size.width * scale)), MAX(1, floor(size.height * scale)));
    WKSnapshotConfiguration *configuration = [WKSnapshotConfiguration new];
    configuration.rect = browser.bounds;
    configuration.snapshotWidth = @(outputSize.width);
    [browser takeSnapshotWithConfiguration:configuration completionHandler:^(UIImage *image, NSError *error) {
      if (!image || error) {
        reject(WhipBrowserScreenshot, @"Could not capture browser viewport", error);
        return;
      }
      // WebKit may return a Retina image. Normalize to bounded pixel dimensions.
      UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat defaultFormat];
      format.scale = 1;
      format.opaque = YES;
      UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:outputSize format:format];
      UIImage *bounded = [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
        [UIColor.whiteColor setFill];
        [context fillRect:CGRectMake(0, 0, outputSize.width, outputSize.height)];
        [image drawInRect:CGRectMake(0, 0, outputSize.width, outputSize.height)];
        if (annotations) {
          CGFloat viewportWidth = [annotations[@"viewport_width"] doubleValue];
          CGFloat viewportHeight = [annotations[@"viewport_height"] doubleValue];
          if (viewportWidth > 0 && viewportHeight > 0) {
            CGContextRef cg = context.CGContext;
            CGContextSaveGState(cg);
            CGContextScaleCTM(cg, outputSize.width / viewportWidth, outputSize.height / viewportHeight);
            NSDictionary *attributes = @{NSFontAttributeName: [UIFont systemFontOfSize:11],
                                         NSForegroundColorAttributeName: UIColor.whiteColor};
            NSArray *elements = annotations[@"elements"];
            for (NSDictionary *item in [elements subarrayWithRange:NSMakeRange(0, MIN(elements.count, 200))]) {
              NSString *label = item[@"ref"];
              label = [label substringToIndex:MIN(label.length, 256)];
              CGFloat width = [label sizeWithAttributes:attributes].width + 6;
              CGFloat x = MAX(0, MIN([item[@"x"] doubleValue], viewportWidth - width));
              CGFloat y = MAX(0, MIN([item[@"y"] doubleValue], viewportHeight - 17));
              [[UIColor colorWithRed:18.0/255 green:64.0/255 blue:148.0/255 alpha:1] setFill];
              UIRectFill(CGRectMake(x, y, width, 17));
              [label drawAtPoint:CGPointMake(x + 3, y + 1) withAttributes:attributes];
            }
            CGContextRestoreGState(cg);
          }
        }
      }];
      NSData *jpeg = UIImageJPEGRepresentation(bounded, WhipBrowserJPEGQuality);
      if (!jpeg) reject(WhipBrowserScreenshot, @"Could not encode browser viewport", nil);
      else resolve([jpeg base64EncodedStringWithOptions:0]);
    }];
  }];
}

// WKHTTPCookieStore enumerates domains directly; no visited URL history or
// cookie values need to cross the native boundary or be persisted separately.
RCT_EXPORT_METHOD(recordSite:(NSString *)url) {}

- (BOOL)checkSite:(WKWebView *)browser expected:(NSString *)expected
          reject:(RCTPromiseRejectBlock)reject
{
  NSURLComponents *address = [NSURLComponents componentsWithString:expected];
  NSURLComponents *current = [NSURLComponents componentsWithURL:browser.URL resolvingAgainstBaseURL:NO];
  BOOL matches = ([address.scheme isEqualToString:@"https"] || [address.scheme isEqualToString:@"http"])
    && address.host.length && address.user == nil && address.password == nil
    && [current.scheme isEqualToString:address.scheme] && [current.host isEqualToString:address.host]
    && ((current.port == nil && address.port == nil) || [current.port isEqualToNumber:address.port]);
  if (!matches) reject(WhipBrowserInvalidURL, @"Browser site changed", nil);
  return matches;
}

RCT_EXPORT_METHOD(currentSiteInfo:(NSNumber *)tag url:(NSString *)url
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    if (![self checkSite:browser expected:url reject:reject]) return;
    NSString *host = browser.URL.host.lowercaseString;
    NSMutableDictionary *result = [@{
      @"url": browser.URL.absoluteString,
      @"secure": @([browser.URL.scheme isEqualToString:@"https"] && browser.serverTrust != nil && browser.hasOnlySecureContent && !browser.loading),
      @"thirdPartyCookiesAllowed": NSNull.null, @"canClearSiteData": @YES,
      @"permissions": @{@"location": @"system", @"camera": @"system", @"microphone": @"system"}
    } mutableCopy];
    if (browser.serverTrust) {
      NSArray *chain = CFBridgingRelease(SecTrustCopyCertificateChain(browser.serverTrust));
      if (chain.count) {
        NSString *subject = CFBridgingRelease(SecCertificateCopySubjectSummary((__bridge SecCertificateRef)chain.firstObject));
        result[@"certificate"] = @{@"subject": subject ?: @""};
      }
    }
    [browser.configuration.websiteDataStore.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
      BOOL found = NO;
      for (NSHTTPCookie *cookie in cookies) {
        NSString *domain = cookie.domain.lowercaseString;
        if ([domain hasPrefix:@"."]) domain = [domain substringFromIndex:1];
        if ([host isEqualToString:domain] || [host hasSuffix:[@"." stringByAppendingString:domain]]) { found = YES; break; }
      }
      result[@"hasCookies"] = @(found);
      resolve(result);
    }];
  }];
}

RCT_EXPORT_METHOD(clearCurrentSiteData:(NSNumber *)tag url:(NSString *)url
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    if (![self checkSite:browser expected:url reject:reject]) return;
    NSString *host = browser.URL.host.lowercaseString;
    WKWebsiteDataStore *store = browser.configuration.websiteDataStore;
    NSSet *types = WKWebsiteDataStore.allWebsiteDataTypes;
    [store fetchDataRecordsOfTypes:types completionHandler:^(NSArray<WKWebsiteDataRecord *> *records) {
      NSMutableArray *selected = [NSMutableArray new];
      for (WKWebsiteDataRecord *record in records) {
        NSString *domain = record.displayName.lowercaseString;
        if ([host isEqualToString:domain] || [host hasSuffix:[@"." stringByAppendingString:domain]] || [domain hasSuffix:[@"." stringByAppendingString:host]]) [selected addObject:record];
      }
      [store removeDataOfTypes:types forDataRecords:selected completionHandler:^{ resolve(nil); }];
    }];
  }];
}

RCT_EXPORT_METHOD(siteData:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  dispatch_group_t reads = dispatch_group_create();
  NSMutableSet<NSString *> *domains = [NSMutableSet new];
  for (WKWebsiteDataStore *store in WhipBrowserRoute.allStores) {
    dispatch_group_enter(reads);
    [store.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
      for (NSHTTPCookie *cookie in cookies) {
        NSString *domain = cookie.domain.lowercaseString;
        if ([domain hasPrefix:@"."]) domain = [domain substringFromIndex:1];
        if (domain.length) [domains addObject:domain];
      }
      dispatch_group_leave(reads);
    }];
  }
  dispatch_group_notify(reads, dispatch_get_main_queue(), ^{
    resolve(@{@"hasCookies": @(domains.count > 0), @"canClearDomains": @YES,
              @"domains": [domains.allObjects sortedArrayUsingSelector:@selector(compare:)]});
  });
}

RCT_EXPORT_METHOD(clearDomainCookies:(NSString *)domain
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  dispatch_group_t deletions = dispatch_group_create();
  for (WKWebsiteDataStore *dataStore in WhipBrowserRoute.allStores) {
    WKHTTPCookieStore *store = dataStore.httpCookieStore;
    dispatch_group_enter(deletions);
    [store getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
      for (NSHTTPCookie *cookie in cookies) {
        NSString *cookieDomain = cookie.domain.lowercaseString;
        if ([cookieDomain hasPrefix:@"."]) cookieDomain = [cookieDomain substringFromIndex:1];
        if (![cookieDomain isEqualToString:domain.lowercaseString]) continue;
        dispatch_group_enter(deletions);
        [store deleteCookie:cookie completionHandler:^{ dispatch_group_leave(deletions); }];
      }
      dispatch_group_leave(deletions);
    }];
  }
  dispatch_group_notify(deletions, dispatch_get_main_queue(), ^{ resolve(nil); });
}

RCT_EXPORT_METHOD(clearSiteData:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [self.savedStates removeAllObjects];
  dispatch_group_t deletions = dispatch_group_create();
  for (WKWebsiteDataStore *store in WhipBrowserRoute.allStores) {
    dispatch_group_enter(deletions);
    [store removeDataOfTypes:[WKWebsiteDataStore allWebsiteDataTypes]
                                          modifiedSince:NSDate.distantPast
                                      completionHandler:^{ dispatch_group_leave(deletions); }];
  }
  dispatch_group_notify(deletions, dispatch_get_main_queue(), ^{ resolve(nil); });
}

RCT_EXPORT_METHOD(clearTabData:(NSNumber *)tag
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  [self withBrowser:tag reject:reject action:^(WKWebView *browser) {
    [browser stopLoading];
    NSSet *caches = [NSSet setWithObjects:WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeDiskCache, nil];
    [browser.configuration.websiteDataStore removeDataOfTypes:caches
                                              modifiedSince:NSDate.distantPast
                                          completionHandler:^{ resolve(nil); }];
    // The shared controller disposes the renderer to clear history, form and
    // session state. WKWebView has no public API to clear its back-forward list.
  }];
}
@end
