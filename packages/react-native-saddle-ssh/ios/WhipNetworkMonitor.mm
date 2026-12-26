#import "WhipNetworkMonitor.h"
#import <Foundation/Foundation.h>
#import <Network/Network.h>

extern "C" void whip_notify_network_changed(bool available);

static NSString *WhipNetworkPathKey(nw_path_t path, bool *outAvailable) {
    nw_path_status_t status = nw_path_get_status(path);
    bool available = (status == nw_path_status_satisfied || status == nw_path_status_satisfiable);
    if (outAvailable) *outAvailable = available;
    if (!available) return @"offline";

    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    [parts addObject:[NSString stringWithFormat:@"s:%d:e:%d:c:%d",
        (int)status,
        nw_path_is_expensive(path) ? 1 : 0,
        nw_path_is_constrained(path) ? 1 : 0]];
    NSMutableArray<NSString *> *interfaces = [NSMutableArray array];
    nw_path_enumerate_interfaces(path, ^bool(nw_interface_t interface) {
        const char *name = nw_interface_get_name(interface);
        nw_interface_type_t type = nw_interface_get_type(interface);
        [interfaces addObject:[NSString stringWithFormat:@"%d:%s", (int)type, name ? name : ""]];
        return true;
    });
    [interfaces sortUsingSelector:@selector(compare:)];
    [parts addObjectsFromArray:interfaces];
    return [parts componentsJoinedByString:@"|"];
}

void WhipInstallNetworkMonitor(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        static nw_path_monitor_t monitor = nil;
        static dispatch_queue_t queue = nil;
        __block NSString *lastKey = nil;

        queue = dispatch_queue_create("com.whipssh.network-monitor", DISPATCH_QUEUE_SERIAL);
        monitor = nw_path_monitor_create();
        nw_path_monitor_set_update_handler(monitor, ^(nw_path_t path) {
            bool available = true;
            NSString *key = WhipNetworkPathKey(path, &available);
            if (lastKey == nil) {
                lastKey = key;
                return;
            }
            if ([lastKey isEqualToString:key]) {
                return;
            }
            lastKey = key;
            whip_notify_network_changed(available);
        });
        nw_path_monitor_set_queue(monitor, queue);
        nw_path_monitor_start(monitor);
    });
}
