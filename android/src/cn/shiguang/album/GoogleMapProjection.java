package cn.shiguang.album;

import android.graphics.Point;

/** Pure Web Mercator projection, China Mainland GCJ-02 correction, and host validation for Google Maps WebView hosts. */
final class GoogleMapProjection {
    static final double MAX_LATITUDE = 85.05112878;
    private static final double EARTH_RADIUS_METERS = 6_371_008.8;
    private static final double EQUATOR_CIRCUMFERENCE_METERS = 40_075_016.68557849;
    private static final double KRASOVSKY_A = 6378245.0;
    private static final double KRASOVSKY_EE = 0.00669342162296594323;

    private GoogleMapProjection() { }

    static boolean validCoordinate(double lat, double lng) {
        return Double.isFinite(lat) && Double.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    }

    /**
     * Returns true when a coordinate lies in Mainland China where Google Maps roadmap tiles use GCJ-02.
     * Explicitly excludes Hong Kong, Macau, Taiwan, and neighboring offshore/foreign regions that use WGS-84.
     */
    static boolean isInChinaMainland(double lat, double lng) {
        if (!validCoordinate(lat, lng)) return false;
        if (lat < 18.0 || lat > 53.6 || lng < 73.4 || lng > 135.1) return false;
        // Taiwan (WGS-84)
        if (lat >= 21.8 && lat <= 25.4 && lng >= 119.3 && lng <= 122.2) return false;
        // Hong Kong (WGS-84)
        if (lat >= 22.13 && lat <= 22.58 && lng >= 113.82 && lng <= 114.52) return false;
        // Macau (WGS-84)
        if (lat >= 22.10 && lat <= 22.23 && lng >= 113.52 && lng <= 113.60) return false;
        // South Korea & Kyushu Japan (WGS-84)
        if (lng > 124.2 && lat < 39.8) return false;
        // Northern Vietnam / Laos / Myanmar south of Yunnan & west of Hainan (WGS-84)
        if (lat < 21.4 && lng < 108.0) return false;
        // South China Sea / Philippines east of Hainan (WGS-84)
        if (lat < 20.3 && lng > 111.4) return false;
        return true;
    }

    private static double transformLat(double x, double y) {
        double ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
        ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin(y / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (160.0 * Math.sin(y / 12.0 * Math.PI) + 320.0 * Math.sin(y * Math.PI / 30.0)) * 2.0 / 3.0;
        return ret;
    }

    private static double transformLng(double x, double y) {
        double ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
        ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin(x / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (150.0 * Math.sin(x / 12.0 * Math.PI) + 300.0 * Math.sin(x / 30.0 * Math.PI)) * 2.0 / 3.0;
        return ret;
    }

    static double[] wgs84ToGcj02(double lat, double lng) {
        if (!isInChinaMainland(lat, lng)) return new double[] { lat, lng };
        double dLat = transformLat(lng - 105.0, lat - 35.0);
        double dLng = transformLng(lng - 105.0, lat - 35.0);
        double radLat = lat / 180.0 * Math.PI;
        double magic = Math.sin(radLat);
        magic = 1.0 - KRASOVSKY_EE * magic * magic;
        double sqrtMagic = Math.sqrt(magic);
        dLat = (dLat * 180.0) / ((KRASOVSKY_A * (1.0 - KRASOVSKY_EE)) / (magic * sqrtMagic) * Math.PI);
        dLng = (dLng * 180.0) / (KRASOVSKY_A / sqrtMagic * Math.cos(radLat) * Math.PI);
        return new double[] { lat + dLat, lng + dLng };
    }

    static double[] gcj02ToWgs84(double lat, double lng) {
        if (!isInChinaMainland(lat, lng)) return new double[] { lat, lng };
        double guessLat = lat;
        double guessLng = lng;
        for (int step = 0; step < 4; step++) {
            double[] projected = wgs84ToGcj02(guessLat, guessLng);
            double latErr = lat - projected[0];
            double lngErr = lng - projected[1];
            guessLat += latErr;
            guessLng += lngErr;
            if (Math.abs(latErr) < 1e-7 && Math.abs(lngErr) < 1e-7) break;
        }
        return new double[] { guessLat, guessLng };
    }

    /** Converts a WGS-84 coordinate to the active Google Maps tile coordinate system. */
    static double[] toGoogleCoord(double lat, double lng, boolean satellite) {
        return satellite ? new double[] { lat, lng } : wgs84ToGcj02(lat, lng);
    }

    /** Converts an active Google Maps tile coordinate back to raw WGS-84. */
    static double[] fromGoogleCoord(double lat, double lng, boolean satellite) {
        return satellite ? new double[] { lat, lng } : gcj02ToWgs84(lat, lng);
    }

    static double clampLatitude(double lat) {
        return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
    }

    static double worldSize(double zoom, float density) {
        return 256.0 * Math.pow(2.0, zoom) * density;
    }

    static double mercatorX(double lng, double worldSize) {
        return ((lng + 180.0) / 360.0) * worldSize;
    }

    static double mercatorY(double lat, double worldSize) {
        double sin = Math.sin(Math.toRadians(clampLatitude(lat)));
        double y = 0.5 - Math.log((1.0 + sin) / (1.0 - sin)) / (4.0 * Math.PI);
        return y * worldSize;
    }

    static Point toScreen(double lat, double lng, double centerLat, double centerLng, double zoom,
            int widthPx, int heightPx, float density) {
        if (!validCoordinate(lat, lng) || !validCoordinate(centerLat, centerLng)
                || !Double.isFinite(zoom) || widthPx <= 0 || heightPx <= 0 || density <= 0f) {
            return null;
        }
        double world = worldSize(zoom, density);
        double dx = mercatorX(lng, world) - mercatorX(centerLng, world);
        if (dx > world * 0.5) dx -= world;
        if (dx < -world * 0.5) dx += world;
        double dy = mercatorY(lat, world) - mercatorY(centerLat, world);
        int x = (int) Math.round(widthPx * 0.5 + dx);
        int y = (int) Math.round(heightPx * 0.5 + dy);
        return new Point(x, y);
    }

    static double[] fromScreen(double x, double y, double centerLat, double centerLng, double zoom,
            int widthPx, int heightPx, float density) {
        if (!validCoordinate(centerLat, centerLng) || !Double.isFinite(zoom)
                || widthPx <= 0 || heightPx <= 0 || density <= 0f) {
            return null;
        }
        double world = worldSize(zoom, density);
        double mx = mercatorX(centerLng, world) + (x - widthPx * 0.5);
        double my = mercatorY(centerLat, world) + (y - heightPx * 0.5);
        double lng = ((mx / world) * 360.0) - 180.0;
        while (lng > 180.0) lng -= 360.0;
        while (lng < -180.0) lng += 360.0;
        double n = Math.PI - 2.0 * Math.PI * (my / world);
        double lat = Math.toDegrees(Math.atan(Math.sinh(n)));
        lat = Math.max(-90.0, Math.min(90.0, lat));
        return new double[] { lat, lng };
    }

    /** Returns [west, south, east, north] for the current viewport. */
    static double[] visibleBounds(double centerLat, double centerLng, double zoom,
            int widthPx, int heightPx, float density) {
        double[] sw = fromScreen(0, heightPx, centerLat, centerLng, zoom, widthPx, heightPx, density);
        double[] ne = fromScreen(widthPx, 0, centerLat, centerLng, zoom, widthPx, heightPx, density);
        if (sw == null || ne == null) return null;
        double world = worldSize(zoom, density);
        if (widthPx >= world * 0.98) {
            return new double[] { -180.0, Math.min(sw[0], ne[0]), 180.0, Math.max(sw[0], ne[0]) };
        }
        return new double[] { sw[1], Math.min(sw[0], ne[0]), ne[1], Math.max(sw[0], ne[0]) };
    }

    static double zoomForPixelsPerDegree(double pixelsPerDegree, float density) {
        if (!Double.isFinite(pixelsPerDegree) || pixelsPerDegree <= 0 || density <= 0f) return 4.0;
        double zoom = Math.log(pixelsPerDegree * 360.0 / (256.0 * density)) / Math.log(2.0);
        return Math.max(2.0, Math.min(20.0, zoom));
    }

    static double pixelsPerDegree(double zoom, float density) {
        return worldSize(zoom, density) / 360.0;
    }

    static double horizontalSpanMeters(double centerLat, double zoom, int widthPx, float density) {
        double cosLat = Math.max(0.05, Math.cos(Math.toRadians(clampLatitude(centerLat))));
        double metersPerPx = (EQUATOR_CIRCUMFERENCE_METERS * cosLat) / worldSize(zoom, density);
        return metersPerPx * Math.max(1, widthPx);
    }

    static double zoomForSpanMeters(double spanMeters, double lat, int widthPx, float density) {
        if (!Double.isFinite(spanMeters) || spanMeters <= 0 || widthPx <= 0 || density <= 0f) return 12.0;
        double cosLat = Math.max(0.05, Math.cos(Math.toRadians(clampLatitude(lat))));
        double worldNeeded = (EQUATOR_CIRCUMFERENCE_METERS * cosLat * widthPx) / spanMeters;
        double zoom = Math.log(worldNeeded / (256.0 * density)) / Math.log(2.0);
        return Math.max(2.0, Math.min(18.5, zoom));
    }

    static double distanceMeters(double lat1, double lng1, double lat2, double lng2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat * 0.5) * Math.sin(dLat * 0.5)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLng * 0.5) * Math.sin(dLng * 0.5);
        return 2.0 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0.0, 1.0 - a)));
    }

    static double distanceKm(double lat1, double lng1, double lat2, double lng2) {
        return distanceMeters(lat1, lng1, lat2, lng2) / 1000.0;
    }

    static boolean isAllowedGoogleHost(String host) {
        if (host == null || host.isEmpty()) return false;
        String lower = host.toLowerCase(java.util.Locale.US);
        return lower.equals("googleapis.com") || lower.endsWith(".googleapis.com")
                || lower.equals("gstatic.com") || lower.endsWith(".gstatic.com")
                || lower.equals("google.com") || lower.endsWith(".google.com")
                || lower.equals("ggpht.com") || lower.endsWith(".ggpht.com")
                || lower.equals("googleusercontent.com") || lower.endsWith(".googleusercontent.com");
    }

    static boolean isValidApiKey(String value) {
        return value != null && value.matches("[A-Za-z0-9_-]{20,128}");
    }
}
