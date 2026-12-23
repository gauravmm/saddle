#import <React/RCTEventEmitter.h>
#import <UIKit/UIKit.h>

extern void whip_cancel_background_download(const char *, const char *);
extern void whip_download_execution_expired(const char *, bool);

@interface HerdrBackground : RCTEventEmitter
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSMutableDictionary *> *downloadTasks;
@property(nonatomic, strong) NSCountedSet<NSString *> *downloadScopes;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSDictionary *> *downloadDestinationLeases;
@end

@implementation HerdrBackground
RCT_EXPORT_MODULE(HerdrBackground)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }
- (NSArray<NSString *> *)supportedEvents { return @[@"WhipDownloadExpired"]; }
- (instancetype)init
{
  if ((self = [super init])) {
    _downloadTasks = [NSMutableDictionary new];
    _downloadScopes = [NSCountedSet new];
    _downloadDestinationLeases = [NSMutableDictionary new];
  }
  return self;
}
- (void)stopDownload:(NSString *)identifier notify:(BOOL)notify
{
  NSDictionary *task = self.downloadTasks[identifier];
  if (!task) return;
  whip_download_execution_expired(identifier.UTF8String, false);
  [self.downloadTasks removeObjectForKey:identifier];
  [UIApplication.sharedApplication endBackgroundTask:[task[@"task"] unsignedIntegerValue]];
  if (notify) [self sendEventWithName:@"WhipDownloadExpired" body:@{@"id": identifier}];
}
- (void)expireDownload:(NSString *)identifier { [self stopDownload:identifier notify:YES]; }
RCT_EXPORT_METHOD(beginDownloadExecution:(NSString *)identifier name:(NSString *)name
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
    reject(@"E_DOWNLOAD_EXECUTION", @"Return to Whip to start a download", nil); return;
  }
  __weak HerdrBackground *weakSelf = self;
  UIBackgroundTaskIdentifier task = [UIApplication.sharedApplication beginBackgroundTaskWithName:name expirationHandler:^{
    [weakSelf expireDownload:identifier];
  }];
  if (task == UIBackgroundTaskInvalid) {
    reject(@"E_DOWNLOAD_EXECUTION", @"iOS could not grant download background time", nil); return;
  }
  self.downloadTasks[identifier] = [@{@"task": @(task)} mutableCopy];
  resolve(nil);
}
RCT_EXPORT_METHOD(bindDownloadTransfer:(NSString *)identifier hostId:(NSString *)host transferId:(NSString *)transfer)
{
  NSMutableDictionary *task = self.downloadTasks[identifier];
  if (!task) { whip_cancel_background_download(host.UTF8String, transfer.UTF8String); return; }
  task[@"host"] = host; task[@"transfer"] = transfer;
}
RCT_EXPORT_METHOD(updateDownloadExecution:(NSString *)identifier status:(NSString *)status transferred:(double)transferred total:(double)total) {}
RCT_EXPORT_METHOD(downloadCancellations:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) { resolve(@[]); }
RCT_EXPORT_METHOD(acknowledgeDownloadCancellation:(NSString *)identifier resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) { resolve(nil); }
RCT_EXPORT_METHOD(endDownloadExecution:(NSString *)identifier resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSDictionary *task = self.downloadTasks[identifier];
  if (task) {
    [UIApplication.sharedApplication endBackgroundTask:[task[@"task"] unsignedIntegerValue]];
    [self.downloadTasks removeObjectForKey:identifier];
  }
  resolve(nil);
}
- (BOOL)retainDownloadScope:(NSURL *)url
{
  if (!url.isFileURL) return NO;
  if ([self.downloadScopes countForObject:url.absoluteString] == 0 && ![url startAccessingSecurityScopedResource]) return NO;
  [self.downloadScopes addObject:url.absoluteString];
  return YES;
}
RCT_EXPORT_METHOD(retainDownloadDestination:(NSString *)uri resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:uri];
  BOOL retained = [self retainDownloadScope:url];
  NSError *error = nil;
  NSData *bookmark = [url bookmarkDataWithOptions:0 includingResourceValuesForKeys:nil relativeToURL:nil error:&error];
  if (!bookmark) {
    if (retained) [self releaseDownloadScope:uri];
    reject(@"E_DOWNLOAD_PERMISSION", @"The selected folder permission could not be saved. Choose another folder.", error); return;
  }
  resolve([bookmark base64EncodedStringWithOptions:0]);
}
RCT_EXPORT_METHOD(resolveDownloadDestination:(NSString *)uri permission:(NSString *)permission
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSData *data = [[NSData alloc] initWithBase64EncodedString:permission options:0];
  BOOL stale = NO;
  NSError *error = nil;
  NSURL *url = data ? [NSURL URLByResolvingBookmarkData:data options:NSURLBookmarkResolutionWithoutUI relativeToURL:nil bookmarkDataIsStale:&stale error:&error] : nil;
  if (!url || stale) {
    reject(@"E_DOWNLOAD_PERMISSION", @"Folder access expired. Choose the destination again.", error); return;
  }
  [self retainDownloadScope:url];
  resolve(url.absoluteString);
}
- (void)releaseDownloadScope:(NSString *)uri
{
  if ([self.downloadScopes countForObject:uri] == 0) return;
  [self.downloadScopes removeObject:uri];
  if ([self.downloadScopes countForObject:uri] == 0) [[NSURL URLWithString:uri] stopAccessingSecurityScopedResource];
}
RCT_EXPORT_METHOD(retainDownloadJobDestination:(NSString *)identifier uri:(NSString *)uri
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSDictionary *lease = self.downloadDestinationLeases[identifier];
  if (lease) { resolve(lease[@"permission"]); return; }
  [self retainDownloadDestination:uri resolve:^(id permission) {
    self.downloadDestinationLeases[identifier] = @{@"uri": uri, @"permission": permission};
    resolve(permission);
  } reject:reject];
}
RCT_EXPORT_METHOD(resolveDownloadJobDestination:(NSString *)identifier uri:(NSString *)uri permission:(NSString *)permission
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSDictionary *lease = self.downloadDestinationLeases[identifier];
  if (lease) { resolve(lease[@"uri"]); return; }
  [self resolveDownloadDestination:uri permission:permission resolve:^(id resolvedUri) {
    self.downloadDestinationLeases[identifier] = @{@"uri": resolvedUri, @"permission": permission};
    resolve(resolvedUri);
  } reject:reject];
}
RCT_EXPORT_METHOD(releaseDownloadJobDestination:(NSString *)identifier
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSDictionary *lease = self.downloadDestinationLeases[identifier];
  [self.downloadDestinationLeases removeObjectForKey:identifier];
  if (lease) [self releaseDownloadScope:lease[@"uri"]];
  resolve(nil);
}
RCT_EXPORT_METHOD(releaseDownloadDestination:(NSString *)uri resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  [self releaseDownloadScope:uri]; resolve(nil);
}

- (void)invalidate
{
  dispatch_async(dispatch_get_main_queue(), ^{
    for (NSString *identifier in self.downloadTasks.allKeys) [self stopDownload:identifier notify:NO];
    for (NSString *uri in self.downloadScopes.allObjects) [[NSURL URLWithString:uri] stopAccessingSecurityScopedResource];
    [self.downloadScopes removeAllObjects];
    [self.downloadDestinationLeases removeAllObjects];
  });
  [super invalidate];
}
@end
