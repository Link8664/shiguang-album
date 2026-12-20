#import "ShiguangBRouter.h"
#import "cn/shiguang/iosroads/RouteBridge.h"

@implementation SGRoadCalculation {
    CnShiguangIosroadsRouteBridge *_router;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _router = [[CnShiguangIosroadsRouteBridge alloc] init];
    }
    return self;
}

+ (NSString *)validateTile:(NSString *)path {
    @try {
        return [CnShiguangIosroadsRouteBridge validateTileWithNSString:path];
    } @catch (NSException *exception) {
        return @"路网校验失败";
    }
}

- (NSString *)routeIn:(NSString *)segments
             profiles:(NSString *)profiles
                 mode:(NSString *)mode
         fromLatitude:(double)fromLatitude
        fromLongitude:(double)fromLongitude
           toLatitude:(double)toLatitude
          toLongitude:(double)toLongitude {
    @try {
        return [_router routeWithNSString:segments withNSString:profiles withNSString:mode
                              withDouble:fromLatitude withDouble:fromLongitude
                              withDouble:toLatitude withDouble:toLongitude];
    } @catch (NSException *exception) {
        return @"{\"status\":\"unavailable\",\"message\":\"离线路线计算失败\"}";
    }
}

- (void)cancel {
    [_router cancel];
}

@end
