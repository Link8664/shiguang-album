package cn.shiguang.album;

import android.graphics.Point;

/** Pure Web Mercator projection and host validation for Google Maps WebView hosts. */
final class GoogleMapProjection {
    static final double MAX_LATITUDE = 85.05112878;
    private static final double EARTH_RADIUS_METERS = 6_371_008.8;
    private static final double EQUATOR_CIRCUMFERENCE_METERS = 40_075_016.68557849;

    private GoogleMapProjection() { }

    static boolean validCoordinate(double lat, double lng) {
        return Double.isFinite(lat) && Double.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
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
