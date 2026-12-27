package cn.shiguang.album;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Point;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.amap.api.maps.model.LatLng;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.function.BooleanSupplier;

/** A short-lived, WebView-covered Google Maps JS WebView used for poster and widget basemap captures. */
final class GooglePosterMapCapture {
    private static final String HOST_URL = "https://appassets.androidplatform.net/google-map.html";
    private static final long REQUEST_TIMEOUT_MS = 45_000;
    private final Activity activity;
    private final FrameLayout host;
    private final GoogleNativeMap owner;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private WebView view;
    private boolean resumed;
    private boolean darkMode;
    private boolean pageLoaded;
    private boolean mapReady;
    private long generation;
    private long lastId;
    private boolean generationCancelled;
    private long token;
    private PosterMapCapture.Request pending;
    private CompletableFuture<PosterMapCapture.Result> pendingFuture;
    private Runnable timeout;
    private PosterMapCapture.Result retained;
    private long exposedGeneration;
    private long exposedId;
    private CompletableFuture<PosterMapCapture.Result> exposedFuture;

    GooglePosterMapCapture(Activity activity, FrameLayout host, GoogleNativeMap owner) {
        this.activity = activity;
        this.host = host;
        this.owner = owner;
    }

    void setResumed(boolean resumed) {
        this.resumed = resumed;
        if (!resumed) close(new PosterMapCapture.Failure(503, "Activity paused"));
    }

    void setDarkMode(boolean darkMode) {
        if (this.darkMode == darkMode) return;
        this.darkMode = darkMode;
        close(new PosterMapCapture.Failure(503, "Map theme changed"));
    }

    synchronized CompletableFuture<PosterMapCapture.Result> capture(
            PosterMapCapture.Request request, BooleanSupplier sessionGuard) {
        CompletableFuture<PosterMapCapture.Result> future = new CompletableFuture<>();
        if (request.generation < exposedGeneration
                || (request.generation == exposedGeneration && request.id < exposedId)) {
            future.completeExceptionally(new PosterMapCapture.Failure(409, "Stale poster request"));
            return future;
        }
        exposedGeneration = request.generation;
        exposedId = request.id;
        exposedFuture = future;
        ui.post(() -> start(request, future, sessionGuard));
        return future;
    }

    synchronized PosterMapCapture.Result status(long requestedGeneration, long id)
            throws PosterMapCapture.Failure {
        if (requestedGeneration != exposedGeneration || id != exposedId || exposedFuture == null) {
            throw new PosterMapCapture.Failure(409, "Stale poster request");
        }
        if (!exposedFuture.isDone()) return null;
        try {
            return exposedFuture.getNow(null);
        } catch (CompletionException failed) {
            Throwable cause = failed.getCause();
            if (cause instanceof PosterMapCapture.Failure) throw (PosterMapCapture.Failure) cause;
            throw new PosterMapCapture.Failure(503, "Poster map failed");
        }
    }

    private void start(PosterMapCapture.Request request, CompletableFuture<PosterMapCapture.Result> future,
            BooleanSupplier sessionGuard) {
        if (!sessionGuard.getAsBoolean()) {
            future.completeExceptionally(new PosterMapCapture.Failure(403, "Poster session expired"));
            return;
        }
        if (!resumed || !owner.posterCaptureAvailable()) {
            owner.recordPosterMapFailure("Google Maps unavailable");
            future.completeExceptionally(new PosterMapCapture.Failure(503, "Online map unavailable"));
            return;
        }
        if (request.generation < generation) {
            future.completeExceptionally(new PosterMapCapture.Failure(409, "Stale poster generation"));
            return;
        }
        if (request.generation > generation) {
            cancelPending(new PosterMapCapture.Failure(409, "Superseded poster generation"));
            generation = request.generation;
            lastId = 0;
            generationCancelled = false;
        } else if (generationCancelled || request.id < lastId) {
            future.completeExceptionally(new PosterMapCapture.Failure(409, "Stale poster request"));
            return;
        } else {
            cancelPending(new PosterMapCapture.Failure(409, "Superseded poster request"));
        }
        lastId = Math.max(lastId, request.id);
        clearRetained();
        pending = request;
        pendingFuture = future;
        final long active = ++token;
        timeout = () -> fail(active, new PosterMapCapture.Failure(504, "Google Maps poster timed out"));
        ui.postDelayed(timeout, REQUEST_TIMEOUT_MS);

        try {
            ensureView(request, active);
        } catch (RuntimeException error) {
            fail(active, new PosterMapCapture.Failure(503, "Google Maps poster init failed"));
            return;
        }

        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                request.width, request.height, Gravity.TOP | Gravity.LEFT);
        view.setLayoutParams(params);
        view.setVisibility(View.VISIBLE);
        view.requestLayout();
        if (mapReady) {
            ui.post(() -> dispatchPrepare(active));
        } else if (pageLoaded) {
            ui.post(() -> dispatchInit(active));
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void ensureView(PosterMapCapture.Request request, long active) {
        if (view != null) return;
        pageLoaded = false;
        mapReady = false;
        WebView web = new WebView(activity);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        web.setVisibility(View.INVISIBLE);
        web.addJavascriptInterface(new PosterBridge(), "ShiguangGoogleMap");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri uri = req.getUrl();
                String url = uri == null ? "" : uri.toString();
                if (HOST_URL.equals(url)) {
                    try {
                        InputStream stream = activity.getAssets().open("google-map.html");
                        return new WebResourceResponse("text/html", "UTF-8", stream);
                    } catch (IOException ignored) {
                        return forbidden();
                    }
                }
                if ("https".equalsIgnoreCase(uri.getScheme())
                        && GoogleMapProjection.isAllowedGoogleHost(uri.getHost())) {
                    return null;
                }
                return forbidden();
            }

            @Override public void onPageFinished(WebView v, String url) {
                if (v != view || !HOST_URL.equals(url)) return;
                pageLoaded = true;
                dispatchInit(token);
            }
        });
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                request.width, request.height, Gravity.TOP | Gravity.LEFT);
        host.addView(web, 0, params);
        view = web;
        web.loadUrl(HOST_URL);
    }

    private void dispatchInit(long active) {
        if (!current(active) || view == null || !pageLoaded) return;
        String apiKey = owner.apiKey();
        if (!GoogleMapProjection.isValidApiKey(apiKey)) {
            fail(active, new PosterMapCapture.Failure(503, "Google Maps API Key missing"));
            return;
        }
        PosterMapCapture.Request req = pending;
        float density = activity.getResources().getDisplayMetrics().density;
        double zoom = GoogleMapProjection.zoomForPixelsPerDegree(req.pixelsPerDegree, density);
        boolean satellite = "satellite".equals(req.mapStyle);
        double[] center = GoogleMapProjection.toGoogleCoord(req.latitude, req.longitude, satellite);
        try {
            JSONObject cfg = new JSONObject()
                    .put("apiKey", apiKey)
                    .put("lat", center[0])
                    .put("lng", center[1])
                    .put("zoom", zoom)
                    .put("dark", darkMode)
                    .put("satellite", satellite)
                    .put("simplifyLabels", req.simplifyLabels)
                    .put("cityNames", req.cityNames)
                    .put("elements", owner.mapElementsObject())
                    .put("themeSkin", owner.themeSkin())
                    .put("posterMode", true);
            view.evaluateJavascript("window.__sgApi&&window.__sgApi.init(" + cfg.toString() + ")", null);
        } catch (Exception error) {
            fail(active, new PosterMapCapture.Failure(503, "Google Maps poster config failed"));
        }
    }

    private void dispatchPrepare(long active) {
        if (!current(active) || view == null || !mapReady) return;
        PosterMapCapture.Request req = pending;
        float density = activity.getResources().getDisplayMetrics().density;
        double zoom = GoogleMapProjection.zoomForPixelsPerDegree(req.pixelsPerDegree, density);
        boolean satellite = "satellite".equals(req.mapStyle);
        double[] center = GoogleMapProjection.toGoogleCoord(req.latitude, req.longitude, satellite);
        String js = "window.__sgApi&&window.__sgApi.preparePoster("
                + center[0] + "," + center[1] + "," + zoom + ","
                + darkMode + "," + satellite + ","
                + req.simplifyLabels + "," + req.cityNames + ","
                + owner.mapElementsJson() + "," + JSONObject.quote(owner.themeSkin()) + ")";
        view.evaluateJavascript(js, null);
    }

    private void captureBitmap(long active, double centerLat, double centerLng, double zoom) {
        if (!current(active) || view == null) return;
        PosterMapCapture.Request req = pending;
        int w = view.getWidth();
        int h = view.getHeight();
        if (w <= 0 || h <= 0) {
            ui.postDelayed(() -> captureBitmap(active, centerLat, centerLng, zoom), 120);
            return;
        }
        Bitmap bitmap = null;
        try {
            bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            view.draw(canvas);
            float density = activity.getResources().getDisplayMetrics().density;
            boolean satellite = "satellite".equals(req.mapStyle);
            JSONArray points = new JSONArray();
            for (LatLng pt : req.points) {
                double[] g = GoogleMapProjection.toGoogleCoord(pt.latitude, pt.longitude, satellite);
                Point p = GoogleMapProjection.toScreen(
                        g[0], g[1], centerLat, centerLng, zoom, w, h, density);
                if (p == null) {
                    points.put(new JSONArray().put(w * 0.5).put(h * 0.5));
                } else {
                    points.put(new JSONArray().put(p.x).put(p.y));
                }
            }
            JSONArray logo = new JSONArray()
                    .put(Math.round(72 * density))
                    .put(Math.round(26 * density));
            double[] centerWgs = GoogleMapProjection.fromGoogleCoord(centerLat, centerLng, satellite);
            JSONArray center = new JSONArray().put(centerWgs[0]).put(centerWgs[1]);
            double scale = GoogleMapProjection.pixelsPerDegree(zoom, density);
            complete(active, new PosterMapCapture.Result(req, bitmap, points, "", logo, center, scale));
        } catch (Exception error) {
            if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
            fail(active, new PosterMapCapture.Failure(503, "Google Maps poster snapshot failed"));
        }
    }

    private final class PosterBridge {
        @JavascriptInterface public void onReady(double lat, double lng, double zoom,
                double west, double south, double east, double north) {
            ui.post(() -> {
                mapReady = true;
                dispatchPrepare(token);
            });
        }

        @JavascriptInterface public void onCameraMove(double lat, double lng, double zoom,
                double west, double south, double east, double north, boolean dragging) { }

        @JavascriptInterface public void onCameraIdle(double lat, double lng, double zoom,
                double west, double south, double east, double north) { }

        @JavascriptInterface public void onTilesLoaded() { }

        @JavascriptInterface public void onPosterReady(double lat, double lng, double zoom) {
            ui.post(() -> captureBitmap(token, lat, lng, zoom));
        }

        @JavascriptInterface public void onAuthFailure() {
            ui.post(() -> fail(token, new PosterMapCapture.Failure(503, "Google Maps API Key auth failed")));
        }

        @JavascriptInterface public void onError(String message) {
            ui.post(() -> fail(token, new PosterMapCapture.Failure(503,
                    message == null || message.isEmpty() ? "Google Maps poster error" : message)));
        }
    }

    byte[] takeImage(long requestedGeneration, long id) {
        PosterMapCapture.Result result;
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
                exposedFuture.completeExceptionally(new PosterMapCapture.Failure(409, id == null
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
                cancelPending(new PosterMapCapture.Failure(409, "Poster generation cancelled"));
                clearRetained();
                destroyView();
                return;
            }
            if (id == null) {
                generationCancelled = true;
                cancelPending(new PosterMapCapture.Failure(409, "Poster generation cancelled"));
                clearRetained();
                destroyView();
                return;
            }
            if ((pending != null && pending.id == id) || retainedMatches(requestedGeneration, id)) {
                cancelPending(new PosterMapCapture.Failure(409, "Poster request cancelled"));
                clearRetainedIf(requestedGeneration, id);
                destroyView();
            }
        });
    }

    void close() { close(new PosterMapCapture.Failure(503, "Poster map closed")); }

    private void close(PosterMapCapture.Failure reason) {
        synchronized (this) {
            if (exposedFuture != null && !exposedFuture.isDone()) exposedFuture.completeExceptionally(reason);
        }
        token++;
        cancelPending(reason);
        clearRetained();
        destroyView();
    }

    private boolean current(long active) { return active == token && pending != null && pendingFuture != null; }

    private void complete(long active, PosterMapCapture.Result result) {
        if (!current(active)) { result.recycle(); return; }
        if (timeout != null) ui.removeCallbacks(timeout);
        CompletableFuture<PosterMapCapture.Result> future = pendingFuture;
        pending = null;
        pendingFuture = null;
        timeout = null;
        storeRetained(result);
        future.complete(result);
    }

    private void fail(long active, PosterMapCapture.Failure failure) {
        if (!current(active)) return;
        owner.recordPosterMapFailure(failure.getMessage());
        cancelPending(failure);
        destroyView();
    }

    private void cancelPending(PosterMapCapture.Failure reason) {
        if (timeout != null) ui.removeCallbacks(timeout);
        CompletableFuture<PosterMapCapture.Result> future = pendingFuture;
        pending = null;
        pendingFuture = null;
        timeout = null;
        token++;
        if (future != null) future.completeExceptionally(reason);
    }

    private synchronized void clearRetained() {
        if (retained != null) retained.recycle();
        retained = null;
    }

    private synchronized void storeRetained(PosterMapCapture.Result result) {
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
        pageLoaded = false;
        mapReady = false;
        WebView old = view;
        view = null;
        if (old != null) {
            old.stopLoading();
            old.removeJavascriptInterface("ShiguangGoogleMap");
            old.onPause();
            host.removeView(old);
            old.destroy();
        }
    }

    private static WebResourceResponse forbidden() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                null, new ByteArrayInputStream("Forbidden".getBytes(StandardCharsets.UTF_8)));
    }
}
