package cn.shiguang.album;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Point;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;

import com.amap.api.maps.AMap;
import com.amap.api.maps.AMapOptions;
import com.amap.api.maps.CameraUpdateFactory;
import com.amap.api.maps.CoordinateConverter;
import com.amap.api.maps.Projection;
import com.amap.api.maps.TextureMapView;
import com.amap.api.maps.model.CameraPosition;
import com.amap.api.maps.model.LatLng;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.function.BooleanSupplier;

/** A short-lived, WebView-covered AMap used only for official SDK screenshots. */
final class PosterMapCapture {
    private static final long REQUEST_TIMEOUT_MS = 45_000;
    private static final double EQUATOR_METERS_PER_DEGREE = 111_319.49079327358;
    private static final float POSTER_LOGO_SCALE = 0.75f;
    private final Activity activity;
    private final FrameLayout host;
    private final NativeMap owner;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final CoordinateConverter converter;
    private TextureMapView view;
    private AMap map;
    private boolean resumed;
    private boolean darkMode;
    private boolean loaded;
    private long generation;
    private long lastId;
    private boolean generationCancelled;
    private long token;
    private Request pending;
    private CompletableFuture<Result> pendingFuture;
    private Runnable timeout;
    private Result retained;
    private LatLng desiredCenter;
    private float desiredZoom;
    private int layoutAttempts;
    private boolean screenshotScheduled;
    private boolean screenshotInFlight;
    private long exposedGeneration;
    private long exposedId;
    private CompletableFuture<Result> exposedFuture;

    static final class Failure extends Exception {
        final int status;
        Failure(int status, String message) { super(message); this.status = status; }
    }

    static final class Request {
        final long id;
        final long generation;
        final int width;
        final int height;
        final double latitude;
        final double longitude;
        final double pixelsPerDegree;
        final boolean cityNames;
        final boolean simplifyLabels;
        final String mapStyle;
        final List<LatLng> points;

        private Request(long id, long generation, int width, int height, double latitude,
                double longitude, double pixelsPerDegree, boolean cityNames, boolean simplifyLabels, String mapStyle, List<LatLng> points) {
            this.id = id;
            this.generation = generation;
            this.width = width;
            this.height = height;
            this.latitude = latitude;
            this.longitude = longitude;
            this.pixelsPerDegree = pixelsPerDegree;
            this.cityNames = cityNames;
            this.simplifyLabels = simplifyLabels;
            this.mapStyle = mapStyle;
            this.points = points;
        }

        static Request parse(JSONObject json) throws Failure {
            long id = json.optLong("id", -1);
            long generation = json.optLong("generation", -1);
            int width = json.optInt("width", -1);
            int height = json.optInt("height", -1);
            double latitude = json.optDouble("lat", Double.NaN);
            double longitude = json.optDouble("lng", Double.NaN);
            double scale = json.optDouble("pixelsPerDegree", Double.NaN);
            String mapStyle = json.optString("mapStyle", "standard");
            JSONArray source = json.optJSONArray("points");
            if (id <= 0 || generation <= 0 || width <= 0 || width > 1440 || height <= 0
                    || height > 1440 || (long) width * height > 1_800_000L
                    || !Double.isFinite(latitude) || latitude < -85.05112878 || latitude > 85.05112878
                    || !Double.isFinite(longitude) || longitude < -180 || longitude >= 180
                    || !Double.isFinite(scale) || scale <= 0 || source == null || source.length() > 1200
                    || (!mapStyle.equals("standard") && !mapStyle.equals("satellite"))) {
                throw new Failure(400, "Invalid poster map request");
            }
            List<LatLng> points = new ArrayList<>(source.length());
            for (int i = 0; i < source.length(); i++) {
                JSONArray pair = source.optJSONArray(i);
                if (pair == null || pair.length() != 2) throw new Failure(400, "Invalid map point");
                double lat = pair.optDouble(0, Double.NaN);
                double lng = pair.optDouble(1, Double.NaN);
                if (!Double.isFinite(lat) || lat < -90 || lat > 90 || !Double.isFinite(lng)
                        || lng < -180 || lng >= 180) throw new Failure(400, "Invalid map point");
                points.add(new LatLng(lat, lng));
            }
            return new Request(id, generation, width, height, latitude, longitude, scale,
                    json.optBoolean("cityNames", true), json.optBoolean("simplifyLabels"), mapStyle, points);
        }
    }

    static final class Result {
        final long generation;
        final long id;
        final int width;
        final int height;
        final JSONArray points;
        final String approval;
        final JSONArray logo;
        final JSONArray center;
        final double scale;
        final String mapStyle;
        private Bitmap bitmap;

        Result(Request request, Bitmap bitmap, JSONArray points, String approval, JSONArray logo,
                JSONArray center, double scale) {
            generation = request.generation;
            id = request.id;
            width = bitmap.getWidth();
            height = bitmap.getHeight();
            this.bitmap = bitmap;
            this.points = points;
            this.approval = approval == null ? "" : approval;
            this.logo = logo;
            this.center = center;
            this.scale = scale;
            this.mapStyle = request.mapStyle;
        }

        JSONObject metadata(String imagePath) throws Exception {
            return new JSONObject().put("image", imagePath).put("width", width).put("height", height)
                    .put("points", points).put("approval", approval).put("logo", logo)
                    .put("center", center).put("scale", scale).put("mapStyle", mapStyle);
        }

        byte[] consumeJpeg() {
            Bitmap image = bitmap;
            bitmap = null;
            if (image == null || image.isRecycled()) return null;
            try (ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                if (!image.compress(Bitmap.CompressFormat.JPEG, 94, output)) return null;
                return output.toByteArray();
            } catch (Exception ignored) {
                return null;
            } finally {
                image.recycle();
            }
        }

        void recycle() {
            Bitmap image = bitmap;
            bitmap = null;
            if (image != null && !image.isRecycled()) image.recycle();
        }
    }

    PosterMapCapture(Activity activity, FrameLayout host, NativeMap owner) {
        this.activity = activity;
        this.host = host;
        this.owner = owner;
        converter = new CoordinateConverter(activity).from(CoordinateConverter.CoordType.GPS);
    }

    void setResumed(boolean resumed) {
        this.resumed = resumed;
        if (!resumed) close(new Failure(503, "Activity paused"));
    }

    void setDarkMode(boolean darkMode) {
        if (this.darkMode == darkMode) return;
        this.darkMode = darkMode;
        close(new Failure(503, "Map theme changed"));
    }

    synchronized CompletableFuture<Result> capture(Request request, BooleanSupplier sessionGuard) {
        CompletableFuture<Result> future = new CompletableFuture<>();
        if (request.generation < exposedGeneration
                || (request.generation == exposedGeneration && request.id < exposedId)) {
            future.completeExceptionally(new Failure(409, "Stale poster request"));
            return future;
        }
        exposedGeneration = request.generation;
        exposedId = request.id;
        exposedFuture = future;
        ui.post(() -> start(request, future, sessionGuard));
        return future;
    }

    synchronized Result status(long requestedGeneration, long id) throws Failure {
        if (requestedGeneration != exposedGeneration || id != exposedId || exposedFuture == null) {
            throw new Failure(409, "Stale poster request");
        }
        if (!exposedFuture.isDone()) return null;
        try {
            return exposedFuture.getNow(null);
        } catch (CompletionException failed) {
            Throwable cause = failed.getCause();
            if (cause instanceof Failure) throw (Failure) cause;
            throw new Failure(503, "Poster map failed");
        }
    }

    private void start(Request request, CompletableFuture<Result> future, BooleanSupplier sessionGuard) {
        if (!sessionGuard.getAsBoolean()) {
            future.completeExceptionally(new Failure(403, "Poster session expired"));
            return;
        }
        if (!resumed || !owner.posterCaptureAvailable()) {
            owner.recordPosterMapFailure("Online map unavailable");
            future.completeExceptionally(new Failure(503, "Online map unavailable"));
            return;
        }
        if (request.generation < generation) {
            future.completeExceptionally(new Failure(409, "Stale poster generation"));
            return;
        }
        if (request.generation > generation) {
            cancelPending(new Failure(409, "Superseded poster generation"));
            generation = request.generation;
            lastId = 0;
            generationCancelled = false;
        } else if (generationCancelled || request.id < lastId) {
            future.completeExceptionally(new Failure(409, "Stale poster request"));
            return;
        } else {
            cancelPending(new Failure(409, "Superseded poster request"));
        }
        lastId = Math.max(lastId, request.id);
        clearRetained();
        pending = request;
        pendingFuture = future;
        layoutAttempts = 0;
        screenshotScheduled = false;
        screenshotInFlight = false;
        long active = ++token;
        timeout = () -> fail(active, new Failure(503, "Poster map timed out"));
        ui.postDelayed(timeout, REQUEST_TIMEOUT_MS);
        try {
            ensureMap(request.width, request.height);
            if (loaded) position(active, false);
        } catch (RuntimeException | LinkageError error) {
            fail(active, new Failure(503, "Poster map initialization failed"));
        }
    }

    private void ensureMap(int width, int height) {
        boolean satellite = "satellite".equals(pending.mapStyle);
        int mapType = NativeMap.baseMapType(darkMode, satellite);
        if (view != null && (view.getLayoutParams().width != width || view.getLayoutParams().height != height
                || map == null || map.getMapType() != mapType)) {
            destroyView();
        }
        if (view == null) {
            owner.preparePosterCaptureSdk();
            view = new TextureMapView(activity, new AMapOptions().mapType(mapType));
            view.setVisibility(View.VISIBLE);
            host.addView(view, 0, new FrameLayout.LayoutParams(width, height, Gravity.TOP | Gravity.LEFT));
            view.onCreate(new Bundle());
            view.onResume();
            map = view.getMap();
            owner.applySharedBaseMapStyle(map, null, darkMode, satellite);
            map.getUiSettings().setAllGesturesEnabled(false);
            map.getUiSettings().setLogoSizeScale(POSTER_LOGO_SCALE);
            map.showMapText(pending.cityNames);
            final TextureMapView activeView = view;
            map.setOnMapLoadedListener(() -> ui.post(() -> {
                if (view != activeView || map == null) return;
                loaded = true;
                position(token, false);
            }));
            map.setOnCameraChangeListener(new AMap.OnCameraChangeListener() {
                @Override public void onCameraChange(CameraPosition ignored) { }
                @Override public void onCameraChangeFinish(CameraPosition ignored) {
                    long current = token;
                    ui.post(() -> cameraReady(current));
                }
            });
        } else {
            map.showMapText(pending.cityNames);
            view.setVisibility(View.VISIBLE);
        }
    }

    private void position(long active, boolean calibrated) {
        if (!current(active) || !loaded || view.getWidth() == 0 || view.getHeight() == 0) {
            if (current(active) && ++layoutAttempts <= 20) {
                view.postDelayed(() -> position(active, calibrated), 50);
            } else if (current(active)) {
                fail(active, new Failure(503, "Poster map has no drawable size"));
            }
            return;
        }
        try {
            LatLng center = convert(new LatLng(pending.latitude, pending.longitude));
            float zoom;
            if (calibrated) {
                double actual = actualScale(center);
                CameraPosition camera = map.getCameraPosition();
                zoom = (float) (camera.zoom + log2(pending.pixelsPerDegree / actual));
            } else {
                zoom = (float) log2(pending.pixelsPerDegree * 360.0 / 256.0);
            }
            zoom = Math.max(map.getMinZoomLevel(), Math.min(map.getMaxZoomLevel(), zoom));
            desiredCenter = center;
            desiredZoom = zoom;
            screenshotScheduled = false;
            map.moveCamera(CameraUpdateFactory.newLatLngZoom(center, zoom));
            ui.postDelayed(() -> cameraReady(active), 450);
        } catch (RuntimeException error) {
            fail(active, new Failure(503, "Poster camera failed"));
        }
    }

    private void cameraReady(long active) {
        if (!current(active) || !loaded) return;
        try {
            CameraPosition settled = map.getCameraPosition();
            if (!sameCamera(settled, desiredCenter, desiredZoom, pending.pixelsPerDegree)) return;
            LatLng center = settled.target;
            double actual = actualScale(center);
            double ratio = pending.pixelsPerDegree / actual;
            if (Double.isFinite(ratio) && (ratio < .992 || ratio > 1.008)) {
                float currentZoom = map.getCameraPosition().zoom;
                float nextZoom = (float) Math.max(map.getMinZoomLevel(), Math.min(map.getMaxZoomLevel(),
                        currentZoom + log2(ratio)));
                if (Math.abs(nextZoom - currentZoom) > .001f) {
                    desiredCenter = center;
                    desiredZoom = nextZoom;
                    screenshotScheduled = false;
                    map.moveCamera(CameraUpdateFactory.newLatLngZoom(center, nextZoom));
                    ui.postDelayed(() -> cameraReady(active), 450);
                    return;
                }
            }
            if (screenshotScheduled || screenshotInFlight) return;
            owner.applySharedQuickFilters(map, center, view.getWidth(), view.getHeight(),
                    "poster", pending.cityNames, settled.zoom, pending.simplifyLabels);
            screenshotScheduled = true;
            ui.postDelayed(() -> screenshot(active), 180);
        } catch (RuntimeException error) {
            fail(active, new Failure(503, "Poster camera failed"));
        }
    }

    private void screenshot(long active) {
        if (!current(active)) return;
        screenshotScheduled = false;
        if (screenshotInFlight) return;
        screenshotInFlight = true;
        try {
            final Request request = pending;
            if (map.getMapType() != NativeMap.baseMapType(darkMode, "satellite".equals(request.mapStyle))) {
                fail(active, new Failure(503, "Poster map style unavailable"));
                return;
            }
            final Projection projection = map.getProjection();
            final CameraPosition camera = map.getCameraPosition();
            final double scale = actualScale(camera.target);
            final int projectionWidth = view.getWidth();
            final int projectionHeight = view.getHeight();
            final JSONArray pointPixels = new JSONArray();
            for (LatLng original : request.points) {
                Point point = projection.toScreenLocation(convert(original));
                double world = scale * 360.0;
                if (Double.isFinite(world) && world > 0) {
                    long worldPixels = Math.max(1L, Math.round(world));
                    long wraps = Math.round((point.x - request.width * .5) / worldPixels);
                    long wrapped = point.x - wraps * worldPixels;
                    point.x = (int) Math.max(Integer.MIN_VALUE, Math.min(Integer.MAX_VALUE, wrapped));
                }
                pointPixels.put(new JSONArray().put(point.x).put(point.y));
            }
            Point logoSize = map.getUiSettings().getLogoSize();
            final JSONArray logo = new JSONArray().put(logoSize == null ? 0 : logoSize.x)
                    .put(logoSize == null ? 0 : logoSize.y);
            final JSONArray center = new JSONArray().put(Double.valueOf(camera.target.latitude))
                    .put(Double.valueOf(camera.target.longitude));
            final String approval = map.getMapContentApprovalNumber();
            map.getMapScreenShot(new AMap.OnMapScreenShotListener() {
                private boolean delivered;
                @Override public void onMapScreenShot(Bitmap bitmap) { /* status overload is authoritative */ }
                @Override public void onMapScreenShot(Bitmap bitmap, int status) {
                    if (delivered) { recycle(bitmap); return; }
                    delivered = true;
                    if (!current(active)) { recycle(bitmap); return; }
                    screenshotInFlight = false;
                    if (status != 1 || bitmap == null || bitmap.isRecycled()
                            || bitmap.getWidth() <= 0 || bitmap.getHeight() <= 0) {
                        recycle(bitmap);
                        screenshotScheduled = true;
                        ui.postDelayed(() -> screenshot(active), 400);
                        return;
                    }
                    double widthRatio = bitmap.getWidth() / (double) projectionWidth;
                    double heightRatio = bitmap.getHeight() / (double) projectionHeight;
                    JSONArray actualPoints = scalePoints(pointPixels, widthRatio, heightRatio);
                    JSONArray actualLogo = new JSONArray()
                            .put(Math.round(logo.optDouble(0) * widthRatio))
                            .put(Math.round(logo.optDouble(1) * heightRatio));
                    complete(active, new Result(request, bitmap, actualPoints, approval, actualLogo,
                            center, scale * widthRatio));
                }
            }, ui);
        } catch (RuntimeException error) {
            screenshotInFlight = false;
            fail(active, new Failure(503, "AMap screenshot failed"));
        }
    }

    byte[] takeImage(long requestedGeneration, long id) {
        Result result;
        synchronized (this) {
            if (retained == null || retained.generation != requestedGeneration || retained.id != id) return null;
            result = retained;
            retained = null;
        }
        return result.consumeJpeg();
    }

    void cancel(long requestedGeneration, Long id) {
        synchronized (this) {
            if (requestedGeneration < exposedGeneration
                    || (id != null && requestedGeneration == exposedGeneration && id != exposedId)) return;
            if (exposedFuture != null && !exposedFuture.isDone()) {
                exposedFuture.completeExceptionally(new Failure(409, id == null
                        ? "Poster generation cancelled" : "Poster request cancelled"));
            }
            if (requestedGeneration > exposedGeneration || id == null) {
                exposedGeneration = requestedGeneration;
                exposedId = 0;
                exposedFuture = null;
            }
        }
        ui.post(() -> {
            if (requestedGeneration < generation) return;
            if (requestedGeneration > generation) {
                generation = requestedGeneration;
                lastId = 0;
                generationCancelled = id == null;
                cancelPending(new Failure(409, "Poster generation cancelled"));
                clearRetained();
                destroyView();
                return;
            }
            if (id == null) {
                generationCancelled = true;
                cancelPending(new Failure(409, "Poster generation cancelled"));
                clearRetained();
                destroyView();
                return;
            }
            if ((pending != null && pending.id == id) || retainedMatches(requestedGeneration, id)) {
                cancelPending(new Failure(409, "Poster request cancelled"));
                clearRetainedIf(requestedGeneration, id);
                destroyView();
            }
        });
    }

    void close() { close(new Failure(503, "Poster map closed")); }

    private void close(Failure reason) {
        synchronized (this) {
            if (exposedFuture != null && !exposedFuture.isDone()) exposedFuture.completeExceptionally(reason);
        }
        token++;
        cancelPending(reason);
        clearRetained();
        destroyView();
    }

    private boolean current(long active) { return active == token && pending != null && pendingFuture != null; }

    private void complete(long active, Result result) {
        if (!current(active)) { result.recycle(); return; }
        if (timeout != null) ui.removeCallbacks(timeout);
        CompletableFuture<Result> future = pendingFuture;
        pending = null;
        pendingFuture = null;
        timeout = null;
        storeRetained(result);
        future.complete(result);
    }

    private void fail(long active, Failure failure) {
        if (!current(active)) return;
        owner.recordPosterMapFailure(failure.getMessage());
        cancelPending(failure);
        destroyView();
    }

    private void cancelPending(Failure reason) {
        if (timeout != null) ui.removeCallbacks(timeout);
        CompletableFuture<Result> future = pendingFuture;
        pending = null;
        pendingFuture = null;
        timeout = null;
        desiredCenter = null;
        screenshotScheduled = false;
        screenshotInFlight = false;
        token++;
        if (future != null) future.completeExceptionally(reason);
    }

    private synchronized void clearRetained() {
        if (retained != null) retained.recycle();
        retained = null;
    }

    private synchronized void storeRetained(Result result) {
        if (retained != null) retained.recycle();
        retained = result;
    }

    private synchronized boolean retainedMatches(long requestedGeneration, long id) {
        return retained != null && retained.generation == requestedGeneration && retained.id == id;
    }

    private synchronized void clearRetainedIf(long requestedGeneration, long id) {
        if (retainedMatches(requestedGeneration, id)) clearRetained();
    }

    private void destroyView() {
        loaded = false;
        AMap oldMap = map;
        map = null;
        if (oldMap != null) {
            oldMap.setOnMapLoadedListener(null);
            oldMap.setOnCameraChangeListener(null);
        }
        TextureMapView oldView = view;
        view = null;
        if (oldView != null) {
            oldView.onPause();
            oldView.onDestroy();
            host.removeView(oldView);
        }
    }

    private LatLng convert(LatLng wgs84) {
        LatLng projectable = new LatLng(Math.max(-85.05112878,
                Math.min(85.05112878, wgs84.latitude)), wgs84.longitude);
        LatLng converted = converter.coord(projectable).convert();
        return converted == null ? projectable : converted;
    }

    private double actualScale(LatLng center) {
        float metersPerPixel = map.getScalePerPixel();
        if (!(metersPerPixel > 0)) return pending.pixelsPerDegree;
        return EQUATOR_METERS_PER_DEGREE * Math.cos(Math.toRadians(center.latitude)) / metersPerPixel;
    }

    private static double log2(double value) { return Math.log(value) / Math.log(2); }

    private static boolean sameCamera(CameraPosition camera, LatLng center, float zoom,
            double pixelsPerDegree) {
        if (camera == null || center == null || Math.abs(camera.zoom - zoom) > .02f) return false;
        double longitude = Math.abs(camera.target.longitude - center.longitude);
        longitude = Math.min(longitude, 360 - longitude);
        double tolerance = Math.max(1e-7, .75 / pixelsPerDegree);
        return Math.abs(camera.target.latitude - center.latitude) < tolerance && longitude < tolerance;
    }

    private static JSONArray scalePoints(JSONArray source, double xScale, double yScale) {
        JSONArray scaled = new JSONArray();
        for (int i = 0; i < source.length(); i++) {
            JSONArray point = source.optJSONArray(i);
            scaled.put(new JSONArray().put(Double.valueOf(point.optDouble(0) * xScale))
                    .put(Double.valueOf(point.optDouble(1) * yScale)));
        }
        return scaled;
    }
    private static void recycle(Bitmap bitmap) {
        if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
    }
}
