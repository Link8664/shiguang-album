#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface SGRoadCalculation : NSObject

+ (nullable NSString *)validateTile:(NSString *)path NS_SWIFT_NAME(validate(tile:));

- (NSString *)routeIn:(NSString *)segments
             profiles:(NSString *)profiles
                 mode:(NSString *)mode
         fromLatitude:(double)fromLatitude
        fromLongitude:(double)fromLongitude
           toLatitude:(double)toLatitude
          toLongitude:(double)toLongitude
    NS_SWIFT_NAME(calculate(segments:profiles:mode:fromLatitude:fromLongitude:toLatitude:toLongitude:));

- (void)cancel;

@end

NS_ASSUME_NONNULL_END
