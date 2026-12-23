package cn.shiguang.album;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

/** Offline home-screen summary. It uses only identity-validated cached locations. */
public final class PhotoWidgetProvider extends AppWidgetProvider {
    public static final String EXTRA_PERIOD = "cn.shiguang.album.extra.WIDGET_PERIOD";
    public static final String EXTRA_WIDGET_MODE = "cn.shiguang.album.extra.WIDGET_MODE";
    public static final String EXTRA_ALBUM_ID = "cn.shiguang.album.extra.WIDGET_ALBUM";
    public static final String EXTRA_PLACE_NAME = "cn.shiguang.album.extra.WIDGET_PLACE_NAME";
    public static final String EXTRA_PLACE_BOUNDS = "cn.shiguang.album.extra.WIDGET_PLACE_BOUNDS";
    public static final String PERIOD_MONTH = "month";
    public static final String PERIOD_YEAR = "year";
    public static final String PERIOD_RECENT_30 = "recent30";
    public static final String PERIOD_ALL = "all";
    public static final String MODE_HEAT = "heat";
    public static final String MODE_ROUTE = "route";
    public static final String MODE_BOTH = "both";
    public static final String VIEWPORT_AUTO = "auto";
    public static final String VIEWPORT_AREA = "area";
    public static final String VIEWPORT_CHINA = "china";
    public static final String VIEWPORT_WORLD = "world";
    static final String ACTION_OPEN_WIDGET_MAP = "cn.shiguang.album.action.OPEN_WIDGET_MAP";
    static final String ACTION_PLAY_WIDGET_MAP = "cn.shiguang.album.action.PLAY_WIDGET_MAP";
    static final String ACTION_STOP_WIDGET_MAP = "cn.shiguang.album.action.STOP_WIDGET_MAP";

    private static final String ACTION_REFRESH = "cn.shiguang.album.action.REFRESH_WIDGET";
    private static final String PREFS = "photo_widget_settings";
    private static final String PLACES_PREFS = "photo_widget_places";
    private static final String PLACES_KEY = "synced_places";
    private static final Object PLACES_LOCK = new Object();
    private static long placesGeneration;
    private static final double[] CHINA_BOUNDS = new double[] { 18.0d, 73.0d, 54.0d, 135.0d };
    private static final double[] WORLD_BOUNDS = new double[] { -55.0d, -180.0d, 75.0d, 180.0d };
    private static final int REFRESH_JOB_ID = 0x5347;
    private static final long REFRESH_DEBOUNCE_MS = 1500L;
    private static final AtomicLong LAST_REFRESH = new AtomicLong();
    private static final Object PUBLICATION_LOCK = new Object();
    private static long publicationGeneration;
    private static int playingWidget = AppWidgetManager.INVALID_APPWIDGET_ID;
    private static long playbackGeneration;
    private static int playbackPhotoAccess;
    private static final Object QUEUE_LOCK = new Object();
    private static final Set<Integer> QUEUED_IDS = new HashSet<Integer>();
    private static final List<PendingResult> QUEUED_RESULTS = new ArrayList<PendingResult>();
    private static boolean workerQueued;
    private static volatile List<GeoRing> countryRings;
    private static volatile List<GeoRing> waterRings;
    private static final AtomicBoolean WARMING = new AtomicBoolean();
    private static final AtomicLong CAPTURE_REQUEST = new AtomicLong();
    private static final ExecutorService BASEMAP_WORKER = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "widget-basemap");
        thread.setDaemon(true);
        return thread;
    });
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor(
            new ThreadFactory() {
                @Override public Thread newThread(Runnable runnable) {
                    Thread thread = new Thread(runnable, "photo-widget-worker");
                    thread.setDaemon(true);
                    return thread;
                }
            });

    @Override public void onUpdate(final Context context, AppWidgetManager manager, int[] ids) {
        updateAsync(context, ids);
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager,
            int appWidgetId, Bundle newOptions) {
        updateAsync(context, new int[] { appWidgetId });
    }

    @Override public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences.Editor editor = preferences(context).edit();
        for (int id : appWidgetIds) {
            editor.remove(periodKey(id)).remove(modeKey(id))
                    .remove(albumKey(id)).remove(albumNameKey(id))
                    .remove(placeIdKey(id)).remove(placeNameKey(id)).remove(placeBoundsKey(id))
                    .remove(viewportKey(id)).remove(zoomKey(id));
            WidgetMapImage.delete(context, id);
            stopPlayback(id);
        }
        editor.apply();
    }

    @Override public void onReceive(final Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_STOP_WIDGET_MAP.equals(action)) {
            int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (ownsWidget(context, id)) {
                if (stopPlayback(id)) context.stopService(new Intent(context, PhotoWidgetPlaybackService.class));
                refreshOne(context, id);
            }
            return;
        }
        if (ACTION_REFRESH.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(action)
                || AppWidgetManager.ACTION_APPWIDGET_OPTIONS_CHANGED.equals(action)) {
            int[] ids = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS);
            if (ids == null || ids.length == 0) {
                int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,
                        AppWidgetManager.INVALID_APPWIDGET_ID);
                ids = id == AppWidgetManager.INVALID_APPWIDGET_ID
                        ? widgetIds(context) : new int[] { id };
            }
            PendingResult pending = goAsync();
            if (!hasRequiredPermissions(context)) publishPermissionPlaceholders(context, ids);
            if (scheduleRefreshJob(context)) {
                pending.finish();
            } else {
                // Unusual scheduler failure: retain broadcast lifetime for the bounded fallback.
                enqueue(context, ids, pending);
            }
            return;
        }
        super.onReceive(context, intent);
    }

    /** Safe to call from app lifecycle/cache callbacks; bursts are coalesced. */
    public static void refreshAll(Context context) {
        if (!hasRequiredPermissions(context)) {
            publishPermissionPlaceholders(context, widgetIds(context));
            return;
        }
        long now = SystemClock.elapsedRealtime();
        long previous = LAST_REFRESH.get();
        if ((previous != 0L && now - previous < REFRESH_DEBOUNCE_MS)
                || !LAST_REFRESH.compareAndSet(previous, now)) return;
        updateAsync(context, widgetIds(context));
    }

    /** A permission or cache change supersedes any snapshot already being rendered. */
    static void invalidateSnapshots(Context context) {
        synchronized (PUBLICATION_LOCK) {
            publicationGeneration++;
            playingWidget = AppWidgetManager.INVALID_APPWIDGET_ID;
            playbackGeneration++;
            publishPermissionPlaceholders(context, widgetIds(context));
        }
    }

    static void refreshAfterPermissionChange(Context context) {
        if (!hasFullPhotoLocationPermissions(context)) clearPlaceOptions(context);
        invalidateSnapshots(context);
        if (hasRequiredPermissions(context)) updateAsync(context, widgetIds(context));
    }

    /** Requests launcher placement when supported; false means show long-press guidance. */
    public static boolean requestPin(Activity activity) {
        try {
            if (Build.VERSION.SDK_INT < 26) return false;
            AppWidgetManager manager = AppWidgetManager.getInstance(activity);
            if (!manager.isRequestPinAppWidgetSupported()) return false;
            return manager.requestPinAppWidget(
                    new ComponentName(activity, PhotoWidgetProvider.class), null, null);
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    static void saveSettings(Context context, int id, String period, String mode) {
        saveConfig(context, id, new WidgetConfig(period, "all", "所有照片", "", "", null,
                VIEWPORT_AUTO, 1.0f, mode));
    }

    static void saveConfig(Context context, int id, WidgetConfig config) {
        stopPlayback(id);
        SharedPreferences.Editor editor = preferences(context).edit()
                .putString(periodKey(id), sanitizePeriod(config.period))
                .putString(modeKey(id), sanitizeMode(config.mode))
                .putString(albumKey(id), config.albumId.isEmpty() ? "all" : config.albumId)
                .putString(albumNameKey(id), config.albumName)
                .putString(placeIdKey(id), config.placeId)
                .putString(placeNameKey(id), config.placeName)
                .putString(viewportKey(id), sanitizeViewport(config.viewportMode))
                .putFloat(zoomKey(id), clampZoom(config.zoomScale));
        if (config.placeBounds != null && config.placeBounds.length == 4) {
            editor.putString(placeBoundsKey(id), encodeBounds(config.placeBounds));
        } else {
            editor.remove(placeBoundsKey(id));
        }
        editor.apply();
    }

    static WidgetConfig loadConfig(Context context, int id) {
        SharedPreferences prefs = preferences(context);
        String period = sanitizePeriod(prefs.getString(periodKey(id), PERIOD_MONTH));
        String mode = sanitizeMode(prefs.getString(modeKey(id), MODE_HEAT));
        String albumId = prefs.getString(albumKey(id), "all");
        String albumName = prefs.getString(albumNameKey(id), "");
        String placeId = prefs.getString(placeIdKey(id), "");
        String placeName = prefs.getString(placeNameKey(id), "");
        double[] bounds = decodeBounds(prefs.getString(placeBoundsKey(id), null));
        String viewport = sanitizeViewport(prefs.getString(viewportKey(id), VIEWPORT_AUTO));
        float zoom = clampZoom(prefs.getFloat(zoomKey(id), 1.0f));
        return new WidgetConfig(period, albumId, albumName, placeId, placeName, bounds, viewport, zoom, mode);
    }

    static String savedPeriod(Context context, int id) {
        return loadConfig(context, id).period;
    }

    static String savedMode(Context context, int id) {
        return loadConfig(context, id).mode;
    }

    static boolean savePlaceOptions(Context context, JSONArray places) {
        if (places == null) return false;
        final long expectedGeneration;
        synchronized (PLACES_LOCK) {
            if (!hasFullPhotoLocationPermissions(context)) return false;
            expectedGeneration = placesGeneration;
        }
        JSONArray sanitized = new JSONArray();
        int count = Math.min(places.length(), 120);
        for (int i = 0; i < count; i++) {
            JSONObject item = places.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "").trim();
            String name = item.optString("name", "").trim();
            double south = item.optDouble("south", Double.NaN);
            double west = item.optDouble("west", Double.NaN);
            double north = item.optDouble("north", Double.NaN);
            double east = item.optDouble("east", Double.NaN);
            if (id.isEmpty() || name.isEmpty() || !validLatLng(south, west) || !validLatLng(north, east) || south > north) {
                continue;
            }
            try {
                sanitized.put(new JSONObject()
                        .put("id", id)
                        .put("name", name)
                        .put("level", "region".equals(item.optString("level")) ? "region" : "city")
                        .put("count", Math.max(0, item.optInt("count")))
                        .put("south", south)
                        .put("west", west)
                        .put("north", north)
                        .put("east", east));
            } catch (Exception ignored) { }
        }
        synchronized (PLACES_LOCK) {
            if (placesGeneration != expectedGeneration
                    || !hasFullPhotoLocationPermissions(context)) return false;
            SharedPreferences prefs = context.getSharedPreferences(PLACES_PREFS, Context.MODE_PRIVATE);
            String updated = sanitized.toString();
            if (updated.equals(prefs.getString(PLACES_KEY, "[]"))) return false;
            return prefs.edit().putString(PLACES_KEY, updated).commit();
        }
    }

    /** Clears Web-supplied place choices when media/location access is no longer trustworthy. */
    public static void clearPlaceOptions(Context context) {
        if (context == null) return;
        synchronized (PLACES_LOCK) {
            placesGeneration++;
            context.getSharedPreferences(PLACES_PREFS, Context.MODE_PRIVATE)
                    .edit().remove(PLACES_KEY).commit();
            SharedPreferences prefs = preferences(context);
            SharedPreferences.Editor editor = prefs.edit();
            for (String key : prefs.getAll().keySet()) {
                if (!key.startsWith("place_id_")) continue;
                String placeId = prefs.getString(key, "");
                if (placeId.isEmpty() || "preset:china".equals(placeId)) continue;
                String suffix = key.substring("place_id_".length());
                editor.remove("place_name_" + suffix).remove("place_bounds_" + suffix);
            }
            editor.commit();
        }
    }

    static List<PlaceOption> placeOptions(Context context) {
        List<PlaceOption> result = new ArrayList<PlaceOption>();
        result.add(new PlaceOption("", "不限区域（全部地点）", "all", 0, null));
        result.add(new PlaceOption("preset:china", "中国范围", "region", 0, CHINA_BOUNDS));
        if (!hasFullPhotoLocationPermissions(context)) return result;
        String raw = context.getSharedPreferences(PLACES_PREFS, Context.MODE_PRIVATE)
                .getString(PLACES_KEY, "[]");
        try {
            JSONArray array = new JSONArray(raw);
            for (int i = 0; i < array.length(); i++) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "").trim();
                String name = item.optString("name", "").trim();
                String level = item.optString("level", "city");
                int count = item.optInt("count", 0);
                double south = item.optDouble("south", Double.NaN);
                double west = item.optDouble("west", Double.NaN);
                double north = item.optDouble("north", Double.NaN);
                double east = item.optDouble("east", Double.NaN);
                if (id.isEmpty() || name.isEmpty() || !validLatLng(south, west) || !validLatLng(north, east) || south > north) {
                    continue;
                }
                String label = ("region".equals(level) ? "地区 · " : "城市 · ") + name
                        + (count > 0 ? " (" + count + "张)" : "");
                result.add(new PlaceOption(id, label, level, count, new double[] { south, west, north, east }, name));
            }
        } catch (Exception ignored) { }
        if (result.size() == 2) {
            result.set(0, new PlaceOption("",
                    "不限区域（分地区选择需先在地点相册整理）", "all", 0, null));
        }
        return result;
    }

    static void refreshOne(Context context, int id) {
        updateAsync(context, new int[] { id });
    }

    public static boolean ownsWidget(Context context, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return false;
        try {
            android.appwidget.AppWidgetProviderInfo info =
                    AppWidgetManager.getInstance(context).getAppWidgetInfo(id);
            return info != null && new ComponentName(context, PhotoWidgetProvider.class)
                    .equals(info.provider);
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    private static void updateAsync(Context context, final int[] ids) {
        if (ids == null || ids.length == 0) return;
        if (!hasRequiredPermissions(context)) publishPermissionPlaceholders(context, ids);
        if (!scheduleRefreshJob(context)) enqueue(context, ids, null);
    }

    static void runScheduledRefresh(final Context context, final BooleanSupplier active, final Runnable completion) {
        final Context app = context.getApplicationContext();
        final Context safeContext = app != null ? app : context;
        EXECUTOR.execute(new Runnable() {
            @Override public void run() {
                try {
                    if (active.getAsBoolean()) updateNow(safeContext, widgetIds(safeContext), active);
                } finally {
                    completion.run();
                }
            }
        });
    }

    private static boolean scheduleRefreshJob(Context context) {
        try {
            JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return false;
            JobInfo job = new JobInfo.Builder(REFRESH_JOB_ID,
                    new ComponentName(context, PhotoWidgetRefreshJobService.class))
                    .setMinimumLatency(0L)
                    .setOverrideDeadline(1200L)
                    .setPersisted(false)
                    .build();
            return scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS;
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    private static void publishPermissionPlaceholders(Context context, int[] ids) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : ids) {
            if (!ownsWidget(context, id)) continue;
            try {
                manager.updateAppWidget(id, permissionViews(context, id));
            } catch (RuntimeException ignored) {
                // A launcher may remove the widget between ownership check and publication.
            }
        }
    }

    private static void enqueue(Context context, int[] ids, PendingResult result) {
        if (ids == null || ids.length == 0) {
            if (result != null) result.finish();
            return;
        }
        Context app = context.getApplicationContext();
        final Context safeContext = app != null ? app : context;
        if (!hasRequiredPermissions(safeContext)) publishPermissionPlaceholders(safeContext, ids);
        synchronized (QUEUE_LOCK) {
            for (int id : ids) QUEUED_IDS.add(id);
            if (result != null) QUEUED_RESULTS.add(result);
            if (workerQueued) return;
            workerQueued = true;
        }
        EXECUTOR.execute(new Runnable() {
            @Override public void run() { drainQueue(safeContext); }
        });
    }

    private static void drainQueue(Context context) {
        for (;;) {
            int[] ids;
            List<PendingResult> results;
            synchronized (QUEUE_LOCK) {
                ids = new int[QUEUED_IDS.size()];
                int index = 0;
                for (Integer id : QUEUED_IDS) ids[index++] = id;
                QUEUED_IDS.clear();
                results = new ArrayList<PendingResult>(QUEUED_RESULTS);
                QUEUED_RESULTS.clear();
            }
            try {
                updateNow(context, ids);
            } finally {
                for (PendingResult result : results) result.finish();
            }
            synchronized (QUEUE_LOCK) {
                if (QUEUED_IDS.isEmpty()) {
                    workerQueued = false;
                    return;
                }
            }
        }
    }

    private static void updateNow(Context context, int[] ids) {
        updateNow(context, ids, () -> true);
    }

    private static void updateNow(Context context, int[] ids, BooleanSupplier active) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        final long snapshotGeneration;
        final int photoAccess;
        synchronized (PUBLICATION_LOCK) {
            snapshotGeneration = publicationGeneration;
            photoAccess = widgetPhotoAccess(context);
        }
        PhotoLocationCache cache = null;
        DeviceLibrary library = null;
        if (photoAccess != 0) {
            cache = new PhotoLocationCache(context);
            library = new DeviceLibrary(context, cache);
        }
        Map<String, DeviceLibrary.WidgetSnapshot> snapshots =
                new HashMap<String, DeviceLibrary.WidgetSnapshot>();
        try {
            for (int id : ids) {
                if (!active.getAsBoolean()) return;
                synchronized (PUBLICATION_LOCK) { if (id == playingWidget) continue; }
                try {
                    RemoteViews views = buildViews(context, manager, id, library, snapshots);
                    synchronized (PUBLICATION_LOCK) {
                        if (!active.getAsBoolean() || publicationGeneration != snapshotGeneration) return;
                        if (widgetPhotoAccess(context) != photoAccess) {
                            publishPermissionPlaceholders(context, ids);
                            return;
                        }
                        if (id != playingWidget) manager.updateAppWidget(id, views);
                    }
                } catch (RuntimeException ignored) {
                    // One removed or launcher-rejected widget must not block the rest.
                }
            }
        } finally {
            if (library != null) library.retire();
            if (cache != null) cache.shutdown();
        }
    }

    private static RemoteViews buildViews(Context context, AppWidgetManager manager, int id,
            DeviceLibrary library, Map<String, DeviceLibrary.WidgetSnapshot> snapshots) {
        WidgetConfig config = loadConfig(context, id);
        WidgetSize size = widgetSize(context, manager.getAppWidgetOptions(id));
        int mapId = resource(context, "id", "widget_map");
        int subtitleId = resource(context, "id", "widget_subtitle");
        int playId = resource(context, "id", "widget_play");

        if (library == null || !hasRequiredPermissions(context)) return permissionViews(context, id);
        RemoteViews views = widgetViews(context, id, config, size);
        try {
            PlaceOption selectedPlace = selectedPlaceOption(context, config);
            if (selectedPlace == null) {
                views.setTextViewText(resource(context, "id", "widget_title"), widgetTitle(config, false));
                views.setImageViewBitmap(mapId, renderPlaceholder(context, size.width, size.height));
                views.setTextViewText(subtitleId, "已选地点不可用 · 请重新设置");
                return views;
            }
            WidgetConfig effectiveConfig = configuredPlace(config, selectedPlace);
            views.setTextViewText(resource(context, "id", "widget_title"), widgetTitle(effectiveConfig,
                    hasFullPhotoLocationPermissions(context)));
            String boundsKey = selectedPlace.bounds == null ? "" : encodeBounds(selectedPlace.bounds);
            String key = config.albumId + "|" + config.period + "|" + boundsKey;
            DeviceLibrary.WidgetSnapshot snapshot = snapshots.get(key);
            if (snapshot == null) {
                long[] range = range(config.period);
                snapshot = library.widgetSnapshot(config.albumId, range[0], range[1],
                        selectedPlace.bounds, 480);
                snapshots.put(key, snapshot);
            }
            // Permission may be revoked while the cache query is running.
            if (!hasRequiredPermissions(context)) throw new SecurityException("Permission revoked");
            boolean empty = MODE_ROUTE.equals(config.mode)
                    ? snapshot.routePoints.isEmpty()
                    : MODE_BOTH.equals(config.mode)
                            ? snapshot.routePoints.isEmpty() && snapshot.heatPoints.isEmpty()
                            : snapshot.heatPoints.isEmpty();
            if (empty) {
                views.setImageViewBitmap(mapId, renderPlaceholder(context, size.width, size.height));
                views.setTextViewText(subtitleId,
                        snapshot.photoCount == 0 ? "当前筛选范围还没有照片" : "暂无已缓存的位置 · 打开拾光生成");
            } else {
                try (MapLayer layer = prepareMap(context, id, size, snapshot, effectiveConfig)) {
                    views.setImageViewBitmap(mapId, layer.frame(1d, false));
                }
                views.setTextViewText(subtitleId, snapshot.locatedCount == snapshot.photoCount
                        ? String.format(Locale.CHINA, "%,d 张照片", snapshot.photoCount)
                        : String.format(Locale.CHINA, "%,d / %,d 张有位置", snapshot.locatedCount, snapshot.photoCount));
                if (!snapshot.routePoints.isEmpty()) views.setViewVisibility(playId, View.VISIBLE);
            }
        } catch (IllegalArgumentException unavailableSelection) {
            views.setTextViewText(resource(context, "id", "widget_title"), widgetTitle(config, false));
            views.setImageViewBitmap(mapId, renderPlaceholder(context, size.width, size.height));
            views.setTextViewText(subtitleId, "已选相册不可用 · 请重新设置");
        } catch (Exception unavailable) {
            views.setImageViewBitmap(mapId, renderPlaceholder(context, size.width, size.height));
            views.setTextViewText(subtitleId, "打开拾光以更新足迹");
        }
        return views;
    }

    private static RemoteViews permissionViews(Context context, int id) {
        WidgetConfig config = loadConfig(context, id);
        WidgetSize size = widgetSize(context, AppWidgetManager.getInstance(context).getAppWidgetOptions(id));
        RemoteViews views = widgetViews(context, id, config, size);
        views.setTextViewText(resource(context, "id", "widget_title"), widgetTitle(config, false));
        views.setImageViewBitmap(resource(context, "id", "widget_map"), renderPlaceholder(context, size.width, size.height));
        views.setTextViewText(resource(context, "id", "widget_subtitle"), "打开拾光并允许照片位置权限");
        return views;
    }

    private static RemoteViews widgetViews(Context context, int id, WidgetConfig config, WidgetSize size) {
        RemoteViews views = new RemoteViews(context.getPackageName(),
                resource(context, "layout", "photo_widget"));
        views.setTextViewText(resource(context, "id", "widget_title"), widgetTitle(config, false));
        int detail = resource(context, "id", "widget_detail");
        views.setTextViewText(detail, periodLabel(config.period) + " · " + modeLabel(config.mode));
        views.setViewVisibility(detail, size.compact ? View.GONE : View.VISIBLE);
        PendingIntent open = openMapIntent(context, id);
        views.setOnClickPendingIntent(resource(context, "id", "widget_map"), open);
        views.setOnClickPendingIntent(resource(context, "id", "widget_heading"), open);
        views.setOnClickPendingIntent(resource(context, "id", "widget_subtitle"), open);
        int play = resource(context, "id", "widget_play");
        views.setOnClickPendingIntent(play, playbackIntent(context, id, false));
        views.setViewVisibility(play, View.GONE);
        views.setOnClickPendingIntent(resource(context, "id", "widget_settings"),
                settingsIntent(context, id));
        views.setOnClickPendingIntent(resource(context, "id", "widget_refresh"),
                refreshIntent(context, id));
        return views;
    }

    private static WidgetSize widgetSize(Context context, Bundle options) {
        boolean landscape = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        int width = 290, height = 145;
        if (options != null) {
            int minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width);
            int minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height);
            int maxWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, minWidth);
            int maxHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, minHeight);
            if (minWidth > 0 && minHeight > 0) {
                width = landscape ? Math.max(minWidth, maxWidth) : minWidth;
                height = landscape ? minHeight : Math.max(minHeight, maxHeight);
            }
        }
        return new WidgetSize(clamp(width - 4, 160, 720), clamp(height - 4, 80, 480));
    }

    private static final class WidgetSize {
        final int width, height;
        final float density;
        final boolean compact;

        WidgetSize(int widthDp, int heightDp) {
            density = Math.min(2f, Math.min(640f / widthDp, 400f / heightDp));
            width = Math.round(widthDp * density);
            height = Math.round(heightDp * density);
            compact = heightDp < 110;
        }
    }

    static boolean hasRequiredPermissions(Context context) {
        return widgetPhotoAccess(context) != 0;
    }

    private static int widgetPhotoAccess(Context context) {
        if (context.checkSelfPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return 0;
        boolean full = Build.VERSION.SDK_INT < 33
                ? context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                        == PackageManager.PERMISSION_GRANTED
                : context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES)
                        == PackageManager.PERMISSION_GRANTED;
        if (full) return 2;
        return Build.VERSION.SDK_INT >= 34
                && context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
                        == PackageManager.PERMISSION_GRANTED ? 1 : 0;
    }

    static boolean hasFullPhotoLocationPermissions(Context context) {
        return widgetPhotoAccess(context) == 2;
    }

    static boolean isPlaceAvailable(Context context, WidgetConfig config) {
        return selectedPlaceOption(context, config) != null;
    }

    private static PlaceOption selectedPlaceOption(Context context, WidgetConfig config) {
        if (config == null) return null;
        String placeId = config.placeId;
        if (placeId == null || placeId.isEmpty()) {
            return new PlaceOption("", "", "all", 0, null, "");
        }
        for (PlaceOption option : placeOptions(context)) {
            if (placeId.equals(option.id)) return option;
        }
        return null;
    }

    /** Validated persisted payload for widget deep links; never trusts incoming Intent metadata. */
    static JSONObject loadConfigPayload(Context context, int id) {
        if (!ownsWidget(context, id)) return null;
        WidgetConfig config = loadConfig(context, id);
        PlaceOption selectedPlace = selectedPlaceOption(context, config);
        boolean validPlace = selectedPlace != null;
        JSONObject payload = new JSONObject();
        try {
            payload.put("period", config.period)
                    .put("mode", config.mode)
                    .put("albumId", config.albumId)
                    .put("placeId", config.placeId)
                    .put("invalidPlace", !validPlace);
            if (validPlace && !selectedPlace.shortName.isEmpty()) {
                payload.put("placeName", selectedPlace.shortName);
            }
            if (validPlace && selectedPlace.bounds != null) payload.put("bounds", jsonBounds(selectedPlace.bounds));
            double[] view = fixedViewportBounds(config);
            if (validPlace && view != null) payload.put("viewBounds", jsonBounds(view));
        } catch (Exception impossible) {
            throw new IllegalStateException("Unable to build widget payload", impossible);
        }
        return payload;
    }

    private static JSONObject jsonBounds(double[] bounds) throws org.json.JSONException {
        return new JSONObject().put("south", bounds[0]).put("west", bounds[1])
                .put("north", bounds[2]).put("east", bounds[3]);
    }

    private static long[] range(String period) {
        if (PERIOD_ALL.equals(period)) {
            return new long[] { 0L, Long.MAX_VALUE };
        }
        if (PERIOD_RECENT_30.equals(period)) {
            long now = System.currentTimeMillis();
            return new long[] { now - 30L * 24L * 60L * 60L * 1000L,
                    now == Long.MAX_VALUE ? Long.MAX_VALUE : now + 1L };
        }
        Calendar start = Calendar.getInstance();
        if (period != null && period.startsWith("year:")) {
            try {
                int year = Integer.parseInt(period.substring(5));
                start.set(Calendar.YEAR, year);
                start.set(Calendar.MONTH, Calendar.JANUARY);
            } catch (NumberFormatException ignored) { }
        } else if (PERIOD_YEAR.equals(period)) {
            start.set(Calendar.MONTH, Calendar.JANUARY);
        }
        start.set(Calendar.DAY_OF_MONTH, 1);
        start.set(Calendar.HOUR_OF_DAY, 0);
        start.set(Calendar.MINUTE, 0);
        start.set(Calendar.SECOND, 0);
        start.set(Calendar.MILLISECOND, 0);
        Calendar end = (Calendar) start.clone();
        end.add(PERIOD_YEAR.equals(period) || (period != null && period.startsWith("year:"))
                ? Calendar.YEAR : Calendar.MONTH, 1);
        return new long[] { start.getTimeInMillis(), end.getTimeInMillis() };
    }

    private static boolean isNightMode(Context context) {
        int uiMode = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return uiMode == Configuration.UI_MODE_NIGHT_YES;
    }

    private static Bitmap renderPlaceholder(Context context, int width, int height) {
        boolean dark = isNightMode(context);
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(dark ? 0xff23363c : 0xffe6ebe2);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(dark ? 0x386b8c90 : 0x3665857c);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(Math.max(2f, width / 180f));
        for (int i = 1; i < 6; i++) {
            float x = width * i / 6f;
            canvas.drawLine(x, height * .16f, x, height * .84f, paint);
        }
        for (int i = 1; i < 4; i++) {
            float y = height * (.15f + i * .175f);
            canvas.drawLine(width * .06f, y, width * .94f, y, paint);
        }
        paint.setColor(dark ? Color.rgb(169, 216, 189) : Color.rgb(49, 93, 71));
        paint.setStyle(Paint.Style.FILL);
        canvas.drawCircle(width * .48f, height * .51f, Math.max(5f, width / 50f), paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(Math.max(3f, width / 120f));
        canvas.drawCircle(width * .48f, height * .51f, Math.max(12f, width / 24f), paint);
        return bitmap;
    }

    private static WidgetConfig configuredPlace(WidgetConfig config, PlaceOption place) {
        return new WidgetConfig(config.period, config.albumId, config.albumName, place.id, place.shortName,
                place.bounds, config.viewportMode, config.zoomScale, config.mode);
    }

    interface BasemapCapture {
        void capture(int widget, WidgetProjection view, BooleanSupplier active) throws Exception;
    }

    static boolean warmBasemaps(Context source, BasemapCapture capture, BooleanSupplier active) {
        Context context = source.getApplicationContext();
        int[] ids = widgetIds(context);
        if (ids.length == 0 || !hasRequiredPermissions(context)) return true;
        if (!WARMING.compareAndSet(false, true)) return false;
        BASEMAP_WORKER.execute(() -> {
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
            PhotoLocationCache cache = new PhotoLocationCache(context);
            DeviceLibrary library = new DeviceLibrary(context, cache);
            int access = widgetPhotoAccess(context);
            try {
                for (int id : ids) {
                    if (!active.getAsBoolean() || widgetPhotoAccess(context) != access) break;
                    try {
                        WidgetConfig saved = loadConfig(context, id);
                        PlaceOption place = selectedPlaceOption(context, saved);
                        if (place == null || VIEWPORT_WORLD.equals(saved.viewportMode)) continue;
                        WidgetConfig config = configuredPlace(saved, place);
                        WidgetSize size = widgetSize(context, AppWidgetManager.getInstance(context).getAppWidgetOptions(id));
                        DeviceLibrary.WidgetSnapshot snapshot = readSnapshot(library, config);
                        if (snapshot.routePoints.isEmpty() && snapshot.heatPoints.isEmpty()) continue;
                        WidgetProjection view = new WidgetProjection(projector(size, snapshot, config), size, snapshot,
                                isNightMode(context), WidgetMapImage.activeProvider(context));
                        if (WidgetMapImage.fresh(context, id, view.key)) continue;
                        capture.capture(id, view, () -> active.getAsBoolean() && ownsWidget(context, id)
                                && access != 0 && widgetPhotoAccess(context) == access);
                        refreshOne(context, id);
                    } catch (Exception ignored) {
                        // A failed online capture leaves the widget's offline base available.
                    }
                }
            } finally {
                library.retire();
                cache.shutdown();
                WARMING.set(false);
            }
        });
        return true;
    }

    static final class PreviewResult {
        final Bitmap bitmap;
        final String title;
        final String detail;
        final String subtitle;

        PreviewResult(Bitmap bitmap, String title, String detail, String subtitle) {
            this.bitmap = bitmap;
            this.title = title;
            this.detail = detail;
            this.subtitle = subtitle;
        }
    }

    static PreviewResult renderPreview(Context context, int id, WidgetConfig config, int widthDp, int heightDp) {
        WidgetSize size = new WidgetSize(clamp(widthDp, 180, 420), clamp(heightDp, 100, 260));
        String detail = periodLabel(config.period) + " · " + modeLabel(config.mode);
        if (!hasRequiredPermissions(context)) {
            return new PreviewResult(renderPlaceholder(context, size.width, size.height),
                    widgetTitle(config, false), detail, "需要照片位置权限");
        }
        PlaceOption selectedPlace = selectedPlaceOption(context, config);
        if (selectedPlace == null) {
            return new PreviewResult(renderPlaceholder(context, size.width, size.height),
                    widgetTitle(config, false), detail, "已选地点不可用");
        }
        WidgetConfig effective = configuredPlace(config, selectedPlace);
        String title = widgetTitle(effective, hasFullPhotoLocationPermissions(context));
        PhotoLocationCache cache = new PhotoLocationCache(context.getApplicationContext());
        DeviceLibrary library = new DeviceLibrary(context.getApplicationContext(), cache);
        try {
            DeviceLibrary.WidgetSnapshot snapshot = readSnapshot(library, effective);
            boolean empty = MODE_ROUTE.equals(effective.mode)
                    ? snapshot.routePoints.isEmpty()
                    : MODE_BOTH.equals(effective.mode)
                            ? snapshot.routePoints.isEmpty() && snapshot.heatPoints.isEmpty()
                            : snapshot.heatPoints.isEmpty();
            if (empty) {
                return new PreviewResult(renderPlaceholder(context, size.width, size.height), title, detail,
                        snapshot.photoCount == 0 ? "当前范围还没有照片" : "暂无已缓存位置");
            }
            try (MapLayer layer = prepareMap(context, id, size, snapshot, effective)) {
                String subtitle = snapshot.locatedCount == snapshot.photoCount
                        ? String.format(Locale.CHINA, "%,d 张照片", snapshot.photoCount)
                        : String.format(Locale.CHINA, "%,d / %,d 张有位置", snapshot.locatedCount, snapshot.photoCount);
                return new PreviewResult(layer.frame(1d, false), title, detail, subtitle);
            }
        } catch (Exception unavailable) {
            return new PreviewResult(renderPlaceholder(context, size.width, size.height), title, detail, "预览生成中…");
        } finally {
            library.retire();
            cache.shutdown();
        }
    }

    private static DeviceLibrary.WidgetSnapshot readSnapshot(DeviceLibrary library, WidgetConfig config) throws Exception {
        long[] period = range(config.period);
        return library.widgetSnapshot(config.albumId, period[0], period[1], config.placeBounds, 480);
    }

    static long beginPlayback(Context context, int id) {
        synchronized (PUBLICATION_LOCK) {
            playingWidget = id;
            playbackPhotoAccess = widgetPhotoAccess(context);
            return ++playbackGeneration;
        }
    }

    static boolean playbackActive(Context context, int id, long token) {
        synchronized (PUBLICATION_LOCK) {
            return token == playbackGeneration && id == playingWidget && playbackPhotoAccess != 0
                    && playbackPhotoAccess == widgetPhotoAccess(context) && ownsWidget(context, id);
        }
    }

    static boolean stopPlayback(int id) {
        synchronized (PUBLICATION_LOCK) {
            if (playingWidget == id) {
                playingWidget = AppWidgetManager.INVALID_APPWIDGET_ID;
                playbackGeneration++;
                return true;
            }
            return false;
        }
    }

    static Playback loadPlayback(Context context, int id) throws Exception {
        WidgetConfig saved = loadConfig(context, id);
        PlaceOption place = selectedPlaceOption(context, saved);
        if (place == null) return null;
        WidgetConfig config = configuredPlace(saved, place);
        PhotoLocationCache cache = new PhotoLocationCache(context);
        DeviceLibrary library = new DeviceLibrary(context, cache);
        try {
            DeviceLibrary.WidgetSnapshot snapshot = readSnapshot(library, config);
            if (snapshot.routePoints.isEmpty()) return null;
            WidgetSize size = widgetSize(context, AppWidgetManager.getInstance(context).getAppWidgetOptions(id));
            return new Playback(prepareMap(context, id, size, snapshot, config), config);
        } finally {
            library.retire();
            cache.shutdown();
        }
    }

    static final class Playback implements AutoCloseable {
        private final MapLayer layer;
        private final WidgetConfig config;
        private final SimpleDateFormat date = new SimpleDateFormat("yyyy.MM.dd", Locale.CHINA);

        Playback(MapLayer layer, WidgetConfig config) { this.layer = layer; this.config = config; }

        int frameCount() { return Math.min(32, Math.max(8, layer.route.size() * 3)); }

        boolean publish(Context context, int id, long token, int index) {
            double progress = index / (double) (frameCount() - 1);
            Bitmap frame = layer.frame(progress, true);
            try {
                RemoteViews views = index == 0 ? widgetViews(context, id, config, layer.size)
                        : new RemoteViews(context.getPackageName(), resource(context, "layout", "photo_widget"));
                views.setImageViewBitmap(resource(context, "id", "widget_map"), frame);
                int play = resource(context, "id", "widget_play");
                views.setViewVisibility(play, View.VISIBLE);
                views.setTextViewText(play, context.getString(resource(context, "string", "widget_stop")));
                views.setTextViewCompoundDrawablesRelative(play, resource(context, "drawable", "ic_widget_stop"), 0, 0, 0);
                views.setContentDescription(play, "停止桌面足迹回放");
                views.setOnClickPendingIntent(play, playbackIntent(context, id, true));
                views.setTextViewText(resource(context, "id", "widget_title"), widgetTitle(config, hasFullPhotoLocationPermissions(context)));
                int routeIndex = (int) Math.floor(progress * (layer.route.size() - 1));
                views.setTextViewText(resource(context, "id", "widget_subtitle"),
                        date.format(new Date(layer.route.get(routeIndex).takenAt)));
                int timeline = resource(context, "id", "widget_timeline");
                views.setViewVisibility(timeline, View.VISIBLE);
                views.setProgressBar(timeline, frameCount() - 1, index, false);
                synchronized (PUBLICATION_LOCK) {
                    if (!playbackActive(context, id, token)) return false;
                    AppWidgetManager manager = AppWidgetManager.getInstance(context);
                    if (index == 0) manager.updateAppWidget(id, views);
                    else manager.partiallyUpdateAppWidget(id, views);
                }
                return true;
            } finally { frame.recycle(); }
        }

        @Override public void close() { layer.close(); }
    }

    private static long widgetCoordinateKey(DeviceLibrary.WidgetPoint point) {
        return (Math.round(point.latitude * 1_000_000d) << 32) | (Math.round(point.longitude * 1_000_000d) & 0xffffffffL);
    }

    static final class WidgetProjection {
        final TreeMap<Long, DeviceLibrary.WidgetPoint> coordinates = new TreeMap<>();
        final JSONObject request;
        final String key;

        WidgetProjection(Projector projector, WidgetSize size, DeviceLibrary.WidgetSnapshot snapshot,
                boolean dark, String provider) throws Exception {
            for (DeviceLibrary.WidgetPoint point : snapshot.routePoints) coordinates.put(widgetCoordinateKey(point), point);
            for (DeviceLibrary.WidgetPoint point : snapshot.heatPoints) coordinates.put(widgetCoordinateKey(point), point);
            JSONArray points = new JSONArray();
            for (DeviceLibrary.WidgetPoint point : coordinates.values()) {
                points.put(new JSONArray().put(point.latitude).put(wrapLongitude(point.longitude)));
            }
            double lat = projector.centerLatitude + (projector.centerY - size.height / 2d) / projector.scale;
            request = new JSONObject().put("width", size.width).put("height", size.height)
                    .put("lat", Math.max(-85d, Math.min(85d, lat))).put("lng", wrapLongitude(projector.centerLongitude))
                    .put("pixelsPerDegree", projector.scale * projector.longitudeScale).put("points", points);
            key = WidgetMapImage.key(request.toString() + "|" + provider + "|" + dark + "|" + Locale.getDefault().toLanguageTag());
            long serial = CAPTURE_REQUEST.incrementAndGet();
            request.put("id", serial).put("generation", serial);
        }

        Map<Long, float[]> projected(WidgetMapImage image, WidgetSize size) throws Exception {
            Map<Long, float[]> result = new HashMap<>();
            double dx = size.width / (double) image.bitmap.getWidth(), dy = size.height / (double) image.bitmap.getHeight();
            int index = 0;
            for (long point : coordinates.keySet()) {
                JSONArray xy = image.points.getJSONArray(index++);
                result.put(point, new float[]{(float) (xy.getDouble(0) * dx), (float) (xy.getDouble(1) * dy)});
            }
            return result;
        }

        private static double wrapLongitude(double longitude) {
            return longitude - 360d * Math.floor((longitude + 180d) / 360d);
        }
    }

    private static void drawMapApproval(Canvas canvas, Paint paint, WidgetSize size, boolean dark, String approval) {
        if (approval.isEmpty()) return;
        paint.setStyle(Paint.Style.FILL);
        paint.setTextAlign(Paint.Align.RIGHT);
        paint.setTextSize(7 * size.density);
        paint.setColor(dark ? 0xffe8f0f3 : 0xff223c44);
        paint.setShadowLayer(1.5f * size.density, 0, 0, dark ? 0xff152832 : 0xfff5fbf8);
        canvas.drawText(approval, size.width - 7 * size.density, size.height - 4 * size.density, paint);
        paint.clearShadowLayer();
    }

    private static Projector projector(WidgetSize size, DeviceLibrary.WidgetSnapshot snapshot, WidgetConfig config) {
        List<DeviceLibrary.WidgetPoint> points = snapshot.routePoints;
        if (MODE_HEAT.equals(config.mode)) points = snapshot.heatPoints;
        else if (MODE_BOTH.equals(config.mode)) {
            points = new ArrayList<>(snapshot.routePoints);
            points.addAll(snapshot.heatPoints);
        }
        return new Projector(points, fixedViewportBounds(config), config.zoomScale, size);
    }

    private static MapLayer prepareMap(Context context, int id, WidgetSize size,
            DeviceLibrary.WidgetSnapshot snapshot, WidgetConfig config) throws Exception {
        boolean dark = isNightMode(context);
        int width = size.width, height = size.height;
        float density = size.density;
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        Projector projector = projector(size, snapshot, config);
        Function<DeviceLibrary.WidgetPoint, float[]> project = point -> projector.point(point.latitude, point.longitude);
        String activeProvider = WidgetMapImage.activeProvider(context);
        WidgetProjection nativeView = !activeProvider.isEmpty()
                ? new WidgetProjection(projector, size, snapshot, dark, activeProvider) : null;
        WidgetMapImage image = nativeView == null ? null : WidgetMapImage.load(context, id, nativeView.key);
        boolean hasNativeMap = image != null && image.points.length() == nativeView.coordinates.size();
        if (hasNativeMap) {
            paint.setFilterBitmap(true);
            canvas.drawBitmap(image.bitmap, null, new Rect(0, 0, width, height), paint);
            Map<Long, float[]> projected = nativeView.projected(image, size);
            project = point -> projected.get(widgetCoordinateKey(point));
            drawMapApproval(canvas, paint, size, dark, image.approval);
        } else {
            canvas.drawColor(dark ? 0xff1c394b : 0xffc9e1e8);
            drawGeography(canvas, projector, loadGeoRings(context, false), dark ? 0xff293e44 : 0xffe9eee1,
                    dark ? 0xff4a6269 : 0xffb8cdc7, .65f * density);
            drawGeography(canvas, projector, loadGeoRings(context, true), dark ? 0xff1c394b : 0xffc5e0e7,
                    dark ? 0xff456f86 : 0xff91c1d3, 1.25f * density);
            drawGrid(canvas, paint, projector, size, dark);
            drawOfflineCities(canvas, paint, projector, size, dark);
        }
        if (image != null) image.bitmap.recycle();
        boolean drawHeat = MODE_HEAT.equals(config.mode) || MODE_BOTH.equals(config.mode);
        boolean drawRoute = MODE_ROUTE.equals(config.mode) || MODE_BOTH.equals(config.mode);
        if (drawHeat && !snapshot.heatPoints.isEmpty()) {
            HeatRaster raster = new HeatRaster();
            raster.reset(width, height, density);
            Map<Long, Integer> cells = new HashMap<Long, Integer>();
            int cellSize = Math.max(1, Math.round(5 * density));
            for (DeviceLibrary.WidgetPoint point : snapshot.heatPoints) {
                float[] projected = project.apply(point);
                int x = Math.round(projected[0]);
                int y = Math.round(projected[1]);
                if (x < 0 || x >= width || y < 0 || y >= height) continue;
                long key = ((long) (x / cellSize) << 32) | ((y / cellSize) & 0xffffffffL);
                Integer count = cells.get(key);
                cells.put(key, (count == null ? 0 : count) + point.weight);
            }
            for (Map.Entry<Long, Integer> cell : cells.entrySet()) {
                long key = cell.getKey().longValue();
                int x = (int) (key >> 32) * cellSize + cellSize / 2;
                int y = (int) key * cellSize + cellSize / 2;
                raster.add(x, y, cell.getValue(), density, 12f);
            }
            Bitmap heat = Bitmap.createBitmap(raster.pixels(), raster.width(), raster.height(),
                    Bitmap.Config.ARGB_8888);
            paint.setFilterBitmap(true);
            paint.setAlpha(drawRoute ? 220 : 255);
            canvas.drawBitmap(heat, null, new Rect(0, 0, width, height), paint);
            paint.setAlpha(255);
            heat.recycle();
        }
        drawPhotoBubbles(context, canvas, project, snapshot.routePoints, size, dark);
        drawChromeShade(canvas, size, dark, hasNativeMap);
        if (!size.compact && !hasNativeMap) drawScale(canvas, paint, projector, size, dark);
        return new MapLayer(bitmap, size, snapshot.routePoints, project, drawRoute, dark,
                hasNativeMap ? Double.POSITIVE_INFINITY : 180d * projector.longitudeScale * projector.scale);
    }

    private static final class MapLayer implements AutoCloseable {
        final Bitmap base;
        final WidgetSize size;
        final List<DeviceLibrary.WidgetPoint> route;
        final Function<DeviceLibrary.WidgetPoint, float[]> project;
        final boolean showsRoute, dark;
        final double seam;

        MapLayer(Bitmap base, WidgetSize size, List<DeviceLibrary.WidgetPoint> route,
                Function<DeviceLibrary.WidgetPoint, float[]> project, boolean showsRoute, boolean dark, double seam) {
            this.base = base; this.size = size; this.route = route; this.project = project;
            this.showsRoute = showsRoute; this.dark = dark; this.seam = seam;
        }

        Bitmap frame(double progress, boolean playing) {
            Bitmap output = base.copy(Bitmap.Config.ARGB_8888, true);
            if ((showsRoute || playing) && !route.isEmpty()) {
                drawWidgetRoute(new Canvas(output), new Paint(Paint.ANTI_ALIAS_FLAG), project,
                        route, size.density, dark, progress, seam);
            }
            return output;
        }

        @Override public void close() { base.recycle(); }
    }

    private static void drawWidgetRoute(Canvas canvas, Paint paint, Function<DeviceLibrary.WidgetPoint, float[]> project,
            List<DeviceLibrary.WidgetPoint> points, float density, boolean dark, double progress, double seam) {
        Path tracks = new Path(), transfers = new Path();
        DeviceLibrary.WidgetPoint first = points.get(0), previous = first;
        float[] start = project.apply(first), from = start;
        double step = progress * (points.size() - 1);
        for (int index = 1; index <= Math.ceil(step); index++) {
            DeviceLibrary.WidgetPoint point = points.get(index);
            float[] to = project.apply(point);
            double distance = haversineKm(previous, point);
            boolean contiguous = Math.abs(from[0] - to[0]) < seam;
            float fraction = (float) Math.min(1d, step - index + 1);
            if (fraction < 1f && contiguous) {
                to = new float[]{from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction};
            }
            if (contiguous && distance > 0d) {
                boolean jump = distance > 50d
                        || distance > 15d && point.takenAt - previous.takenAt > 12L * 60L * 60L * 1000L;
                Path target = jump ? transfers : tracks;
                target.moveTo(from[0], from[1]);
                target.lineTo(to[0], to[1]);
            }
            previous = point;
            from = to;
        }
        int line = dark ? 0xffb8edce : 0xff286c58, outline = dark ? 0xee152b36 : 0xdcf1f6ec;
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(4.6f * density);
        paint.setColor(outline);
        canvas.drawPath(tracks, paint);
        paint.setStrokeWidth(2.3f * density);
        paint.setColor(line);
        canvas.drawPath(tracks, paint);
        if (!transfers.isEmpty()) {
            paint.setStrokeWidth(1.8f * density);
            paint.setAlpha(176);
            paint.setPathEffect(new DashPathEffect(new float[] { 4f * density, 4f * density }, 0f));
            canvas.drawPath(transfers, paint);
            paint.setPathEffect(null);
            paint.setAlpha(255);
        }
        paint.setStyle(Paint.Style.FILL);
        if (Math.hypot(start[0] - from[0], start[1] - from[1]) >= 10 * density) {
            paint.setColor(outline);
            canvas.drawCircle(start[0], start[1], 3.6f * density, paint);
            paint.setColor(line);
            canvas.drawCircle(start[0], start[1], 2.3f * density, paint);
        }
        paint.setColor(outline);
        canvas.drawCircle(from[0], from[1], 6.2f * density, paint);
        paint.setColor(dark ? 0xffffb189 : 0xffb75036);
        canvas.drawCircle(from[0], from[1], 4.6f * density, paint);
    }

    private static void drawGrid(Canvas canvas, Paint paint, Projector projector, WidgetSize size, boolean dark) {
        paint.setColor(dark ? 0x4167848c : 0x427a9a94);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(.55f * size.density);
        double step = niceStep((projector.maxLatitude - projector.minLatitude) / 4d);
        double firstLon = Math.ceil(projector.minLongitude / step) * step;
        for (int i = 0; i < 24; i++) {
            double longitude = firstLon + i * step;
            if (longitude > projector.maxLongitude) break;
            float x = projector.x(longitude);
            canvas.drawLine(x, 0, x, size.height, paint);
        }
        double firstLat = Math.ceil(projector.minLatitude / step) * step;
        for (double latitude = firstLat; latitude < projector.maxLatitude; latitude += step) {
            float y = projector.y(latitude);
            canvas.drawLine(0, y, size.width, y, paint);
        }
    }

    private static double niceStep(double maximum) {
        double unit = Math.pow(10d, Math.floor(Math.log10(Math.max(.00001d, maximum))));
        double ratio = maximum / unit;
        return unit * (ratio >= 5d ? 5d : ratio >= 2d ? 2d : 1d);
    }

    private static final Object[][] OFFLINE_CITIES = new Object[][] {
            { "北京", 39.9042, 116.4074 }, { "上海", 31.2304, 121.4737 }, { "杭州", 30.2741, 120.1551 },
            { "苏州", 31.2990, 120.5853 }, { "南京", 32.0603, 118.7969 }, { "无锡", 31.4912, 120.3119 },
            { "广州", 23.1291, 113.2644 }, { "深圳", 22.5431, 114.0579 }, { "成都", 30.5728, 104.0668 },
            { "重庆", 29.5630, 106.5516 }, { "武汉", 30.5928, 114.3055 }, { "西安", 34.3416, 108.9398 },
            { "厦门", 24.4798, 118.0894 }, { "青岛", 36.0671, 120.3826 }, { "长沙", 28.2282, 112.9388 },
            { "昆明", 25.0389, 102.7183 }, { "大理", 25.6065, 100.2676 }, { "拉萨", 29.6500, 91.1000 },
            { "三亚", 18.2528, 109.5119 }, { "哈尔滨", 45.8038, 126.5350 }, { "乌鲁木齐", 43.8256, 87.6168 },
            { "香港", 22.3193, 114.1694 }, { "台北", 25.0330, 121.5654 }, { "东京", 35.6762, 139.6503 },
            { "京都", 35.0116, 135.7681 }, { "大阪", 34.6937, 135.5023 }, { "首尔", 37.5665, 126.9780 },
            { "新加坡", 1.3521, 103.8198 }, { "曼谷", 13.7563, 100.5018 }, { "伦敦", 51.5074, -0.1278 },
            { "巴黎", 48.8566, 2.3522 }, { "纽约", 40.7128, -74.0060 }, { "旧金山", 37.7749, -122.4194 },
            { "悉尼", -33.8688, 151.2093 },
    };

    private static void drawOfflineCities(Canvas canvas, Paint paint, Projector projector, WidgetSize size, boolean dark) {
        float density = size.density;
        float topSafe = (size.compact ? 26f : 44f) * density;
        float bottomSafe = size.height - 44f * density;
        float minGap = 44f * density;
        List<float[]> drawn = new ArrayList<float[]>();
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(8.5f * density);
        for (Object[] entry : OFFLINE_CITIES) {
            String name = (String) entry[0];
            double lat = (Double) entry[1];
            double lng = (Double) entry[2];
            if (lat < projector.minLatitude || lat > projector.maxLatitude) continue;
            float[] pt = projector.point(lat, lng);
            if (pt[0] < 24f * density || pt[0] > size.width - 24f * density
                    || pt[1] < topSafe || pt[1] > bottomSafe) continue;
            boolean crowded = false;
            for (float[] prev : drawn) {
                if (Math.hypot(prev[0] - pt[0], prev[1] - pt[1]) < minGap) { crowded = true; break; }
            }
            if (crowded) continue;
            drawn.add(pt);
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(dark ? 0xff7da6a6 : 0xff5a7d76);
            canvas.drawCircle(pt[0], pt[1], 1.7f * density, paint);
            paint.setColor(dark ? 0xdde5f0ee : 0xcc2c4c45);
            paint.setShadowLayer(2f * density, 0, 0, dark ? 0xff162933 : 0xfff2f6ee);
            canvas.drawText(name, pt[0], pt[1] - 4f * density, paint);
            paint.clearShadowLayer();
            if (drawn.size() >= 6) break;
        }
    }

    private static void drawPhotoBubbles(Context context, Canvas canvas,
            Function<DeviceLibrary.WidgetPoint, float[]> project,
            List<DeviceLibrary.WidgetPoint> routePoints, WidgetSize size, boolean dark) {
        if (size.compact || routePoints == null || routePoints.isEmpty()) return;
        float density = size.density;
        float radius = 12.5f * density;
        float minGap = 36f * density;
        float topSafe = 44f * density + radius;
        float bottomSafe = size.height - 46f * density - radius;
        if (bottomSafe <= topSafe) return;

        // Pick up to 3 well-spaced representative photos (newest, middle, oldest).
        int[] indices = routePoints.size() == 1 ? new int[] { 0 }
                : routePoints.size() == 2 ? new int[] { 1, 0 }
                : new int[] { routePoints.size() - 1, routePoints.size() / 2, 0 };
        List<float[]> placed = new ArrayList<float[]>();
        Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        Paint shadowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        Paint imgPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        android.content.ContentResolver resolver = context.getContentResolver();
        int thumbPx = Math.max(48, Math.round(radius * 2.5f));

        for (int idx : indices) {
            DeviceLibrary.WidgetPoint pt = routePoints.get(idx);
            if (pt.uri == null) continue;
            float[] xy = project.apply(pt);
            if (xy == null || xy[0] < radius + 8 * density || xy[0] > size.width - radius - 8 * density
                    || xy[1] < topSafe || xy[1] > bottomSafe) continue;
            boolean overlaps = false;
            for (float[] prev : placed) {
                if (Math.hypot(prev[0] - xy[0], prev[1] - xy[1]) < minGap) { overlaps = true; break; }
            }
            if (overlaps) continue;
            Bitmap thumb = null;
            try {
                thumb = resolver.loadThumbnail(pt.uri, new android.util.Size(thumbPx, thumbPx), null);
            } catch (Exception ignored) { }
            if (thumb == null) continue;
            try {
                placed.add(xy);
                shadowPaint.setStyle(Paint.Style.FILL);
                shadowPaint.setColor(dark ? 0x80000000 : 0x44162d24);
                canvas.drawCircle(xy[0], xy[1] + 2f * density, radius + 1.8f * density, shadowPaint);

                int save = canvas.save();
                Path clip = new Path();
                clip.addCircle(xy[0], xy[1], radius, Path.Direction.CW);
                canvas.clipPath(clip);
                int tw = thumb.getWidth(), th = thumb.getHeight();
                int side = Math.min(tw, th);
                Rect src = new Rect((tw - side) / 2, (th - side) / 2, (tw + side) / 2, (th + side) / 2);
                Rect dst = new Rect(Math.round(xy[0] - radius), Math.round(xy[1] - radius),
                        Math.round(xy[0] + radius), Math.round(xy[1] + radius));
                canvas.drawBitmap(thumb, src, dst, imgPaint);
                canvas.restoreToCount(save);

                borderPaint.setStyle(Paint.Style.STROKE);
                borderPaint.setStrokeWidth(2.1f * density);
                borderPaint.setColor(dark ? 0xffeef6f2 : 0xffffffff);
                canvas.drawCircle(xy[0], xy[1], radius, borderPaint);
            } finally {
                thumb.recycle();
            }
        }
    }

    private static void drawScale(Canvas canvas, Paint paint, Projector projector, WidgetSize size, boolean dark) {
        float density = size.density;
        double distance = niceStep(62 * density / projector.scale * 111_200d);
        float span = (float) (distance / 111_200d * projector.scale);
        // Bottom-left above the subtitle pill so it never collides with the bottom-right Play/Stop button.
        float left = 13 * density, y = size.height - 47 * density;
        paint.setColor(dark ? 0xffbfd2d2 : 0xff486862);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(density);
        canvas.drawLine(left, y, left + span, y, paint);
        canvas.drawLine(left, y - 3 * density, left, y, paint);
        canvas.drawLine(left + span, y - 3 * density, left + span, y, paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setTextAlign(Paint.Align.LEFT);
        paint.setTextSize(8.5f * density);
        String label = distance >= 1000d ? String.format(Locale.CHINA, "%.0f 公里", distance / 1000d)
                : String.format(Locale.CHINA, "%.0f 米", distance);
        canvas.drawText(label, left, y - 5 * density, paint);
    }

    private static void drawChromeShade(Canvas canvas, WidgetSize size, boolean dark, boolean online) {
        int edge = dark ? 0xcf152832 : 0xcfeef3eb, clear = edge & 0x00ffffff;
        Paint fade = new Paint();
        float top = (size.compact ? 32 : 43) * size.density, bottom = size.height - 41 * size.density;
        fade.setShader(new LinearGradient(0, 0, 0, top, edge, clear, Shader.TileMode.CLAMP));
        canvas.drawRect(0, 0, size.width, top, fade);
        if (online) return;
        fade.setShader(new LinearGradient(0, bottom, 0, size.height, clear, edge, Shader.TileMode.CLAMP));
        canvas.drawRect(0, bottom, size.width, size.height, fade);
    }

    private static double[] fixedViewportBounds(WidgetConfig config) {
        if (VIEWPORT_CHINA.equals(config.viewportMode)) return CHINA_BOUNDS;
        if (VIEWPORT_WORLD.equals(config.viewportMode)) return WORLD_BOUNDS;
        if (VIEWPORT_AREA.equals(config.viewportMode) && config.placeBounds != null) {
            return config.placeBounds;
        }
        return null;
    }

    private static void drawGeography(Canvas canvas, Projector projector, List<GeoRing> rings,
            int bodyColor, int borderColor, float lineWidth) {
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(bodyColor);
        Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
        border.setStyle(Paint.Style.STROKE);
        border.setStrokeWidth(lineWidth);
        border.setStrokeJoin(Paint.Join.ROUND);
        border.setColor(borderColor);
        for (GeoRing ring : rings) {
            if (ring.maxLatitude < projector.minLatitude || ring.minLatitude > projector.maxLatitude) continue;
            double midpoint = (ring.minLongitude + ring.maxLongitude) / 2d;
            double closest = 360d * Math.round((projector.centerLongitude - midpoint) / 360d);
            for (int copy = -1; copy <= 1; copy++) {
                double shift = closest + 360d * copy;
                if (ring.maxLongitude + shift < projector.minLongitude || ring.minLongitude + shift > projector.maxLongitude) continue;
                Path path = new Path();
                path.moveTo(projector.x(ring.coordinates[0] + shift), projector.y(ring.coordinates[1]));
                for (int i = 2; i < ring.coordinates.length; i += 2) {
                    path.lineTo(projector.x(ring.coordinates[i] + shift), projector.y(ring.coordinates[i + 1]));
                }
                if (ring.closed) {
                    path.close();
                    canvas.drawPath(path, fill);
                }
                canvas.drawPath(path, border);
            }
        }
    }

    private static List<GeoRing> loadGeoRings(Context context, boolean water) throws Exception {
        List<GeoRing> cached = water ? waterRings : countryRings;
        if (cached != null) return cached;
        synchronized (PhotoWidgetProvider.class) {
            cached = water ? waterRings : countryRings;
            if (cached != null) return cached;
            StringBuilder json = new StringBuilder(2 * 1024 * 1024);
            String asset = water ? "poster-water.geojson" : "world-countries.geojson";
            try (InputStream input = context.getAssets().open(asset);
                    BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
                char[] buffer = new char[16384];
                int count;
                while ((count = reader.read(buffer)) >= 0) json.append(buffer, 0, count);
            }
            JSONArray features = new JSONObject(json.toString()).getJSONArray("features");
            List<GeoRing> rings = new ArrayList<GeoRing>();
            for (int i = 0; i < features.length(); i++) {
                JSONObject geometry = features.getJSONObject(i).optJSONObject("geometry");
                if (geometry == null) continue;
                String type = geometry.optString("type");
                JSONArray coordinates = geometry.optJSONArray("coordinates");
                if (coordinates == null) continue;
                if ("Polygon".equals(type) && coordinates.length() > 0) {
                    appendGeoRing(rings, coordinates.getJSONArray(0), true);
                } else if ("LineString".equals(type)) {
                    appendGeoRing(rings, coordinates, false);
                } else if ("MultiPolygon".equals(type) || "MultiLineString".equals(type)) {
                    boolean polygon = "MultiPolygon".equals(type);
                    for (int part = 0; part < coordinates.length(); part++) {
                        JSONArray source = coordinates.getJSONArray(part);
                        if (polygon && source.length() > 0) appendGeoRing(rings, source.getJSONArray(0), true);
                        else if (!polygon) appendGeoRing(rings, source, false);
                    }
                }
            }
            cached = Collections.unmodifiableList(rings);
            if (water) waterRings = cached;
            else countryRings = cached;
            return cached;
        }
    }

    private static void appendGeoRing(List<GeoRing> output, JSONArray source, boolean closed) throws Exception {
        if (source.length() < (closed ? 3 : 2)) return;
        double[] coordinates = new double[source.length() * 2];
        for (int i = 0; i < source.length(); i++) {
            JSONArray coordinate = source.getJSONArray(i);
            double longitude = coordinate.getDouble(0);
            if (i > 0) longitude += 360d * Math.round((coordinates[i * 2 - 2] - longitude) / 360d);
            coordinates[i * 2] = longitude;
            coordinates[i * 2 + 1] = coordinate.getDouble(1);
        }
        output.add(new GeoRing(coordinates, closed));
    }

    private static double haversineKm(DeviceLibrary.WidgetPoint first,
            DeviceLibrary.WidgetPoint second) {
        double lat1 = Math.toRadians(first.latitude);
        double lat2 = Math.toRadians(second.latitude);
        double deltaLat = lat2 - lat1;
        double deltaLng = Math.toRadians(second.longitude - first.longitude);
        double a = Math.sin(deltaLat / 2d) * Math.sin(deltaLat / 2d)
                + Math.cos(lat1) * Math.cos(lat2)
                * Math.sin(deltaLng / 2d) * Math.sin(deltaLng / 2d);
        return 6371d * 2d * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0d, 1d - a)));
    }

    private static final class GeoRing {
        final double[] coordinates;
        final double minLatitude;
        final double maxLatitude;
        final double minLongitude;
        final double maxLongitude;
        final boolean closed;

        GeoRing(double[] coordinates, boolean closed) {
            this.coordinates = coordinates;
            this.closed = closed;
            double minimum = 90d;
            double maximum = -90d;
            double west = Double.POSITIVE_INFINITY, east = Double.NEGATIVE_INFINITY;
            for (int i = 0; i < coordinates.length; i += 2) {
                minimum = Math.min(minimum, coordinates[i + 1]);
                maximum = Math.max(maximum, coordinates[i + 1]);
                west = Math.min(west, coordinates[i]);
                east = Math.max(east, coordinates[i]);
            }
            minLatitude = minimum;
            maxLatitude = maximum;
            minLongitude = west;
            maxLongitude = east;
        }
    }

    private static final class Projector {
        final int width;
        final int height;
        final double centerLatitude;
        final double centerLongitude;
        final double longitudeScale;
        final double scale;
        final double centerY;
        final double minLatitude;
        final double maxLatitude;
        final double minLongitude;
        final double maxLongitude;

        Projector(List<DeviceLibrary.WidgetPoint> points, double[] fixedBounds, float zoomScale, WidgetSize size) {
            width = size.width;
            height = size.height;
            double south = 90d, north = -90d, west, east;
            if (fixedBounds != null && fixedBounds.length == 4) {
                south = fixedBounds[0];
                north = fixedBounds[2];
                double fixedWest = normalize360(fixedBounds[1]);
                double fixedEast = normalize360(fixedBounds[3]);
                if (fixedBounds[3] - fixedBounds[1] >= 359d) {
                    west = -180d;
                    east = 180d;
                } else if (fixedWest <= fixedEast) {
                    west = fixedWest;
                    east = fixedEast;
                } else {
                    west = fixedWest;
                    east = fixedEast + 360d;
                }
            } else {
                List<Double> longitudes = new ArrayList<Double>(points.size());
                for (DeviceLibrary.WidgetPoint point : points) {
                    south = Math.min(south, point.latitude);
                    north = Math.max(north, point.latitude);
                    longitudes.add(normalize360(point.longitude));
                }
                Collections.sort(longitudes);
                double largestGap = -1d;
                int gapIndex = 0;
                for (int i = 0; i < longitudes.size(); i++) {
                    double current = longitudes.get(i);
                    double next = i + 1 < longitudes.size() ? longitudes.get(i + 1)
                            : longitudes.get(0) + 360d;
                    if (next - current > largestGap) {
                        largestGap = next - current;
                        gapIndex = i;
                    }
                }
                double intervalStart = longitudes.get((gapIndex + 1) % longitudes.size());
                west = Double.POSITIVE_INFINITY;
                east = Double.NEGATIVE_INFINITY;
                for (double longitude : longitudes) {
                    double unwrapped = longitude < intervalStart ? longitude + 360d : longitude;
                    west = Math.min(west, unwrapped);
                    east = Math.max(east, unwrapped);
                }
            }
            double zoom = Math.max(0.5d, Math.min(3.0d, zoomScale));
            double cLat = (south + north) / 2d;
            double cLng = (west + east) / 2d;
            if (fixedBounds == null && points != null && !points.isEmpty() && zoom > 1.05d) {
                DeviceLibrary.WidgetPoint anchor = points.get(0);
                for (DeviceLibrary.WidgetPoint pt : points) {
                    if (pt.weight > anchor.weight
                            || (pt.weight == anchor.weight && pt.takenAt > anchor.takenAt)) {
                        anchor = pt;
                    }
                }
                double anchorLng = normalize360(anchor.longitude);
                anchorLng += 360d * Math.round((cLng - anchorLng) / 360d);
                double blend = Math.min(1d, (zoom - 1d) / 0.85d);
                cLat = cLat + (anchor.latitude - cLat) * blend;
                cLng = cLng + (anchorLng - cLng) * blend;
            }
            centerLatitude = cLat;
            centerLongitude = cLng;
            longitudeScale = Math.max(.2d, Math.cos(Math.toRadians(centerLatitude)));
            double latitudeSpan = Math.max(.016d, (north - south) * 1.18d) / zoom;
            double longitudeSpan = Math.max(.016d, (east - west) * 1.18d) / zoom;
            double top = Math.min(height * .36d, (size.compact ? 35d : 49d) * size.density);
            double bottom = Math.min(height * .28d, 42 * size.density);
            double availableWidth = Math.max(1d, width - 34 * size.density);
            double availableHeight = Math.max(1d, height - top - bottom);
            centerY = top + availableHeight / 2d;
            scale = Math.min(availableWidth / (longitudeSpan * longitudeScale),
                    availableHeight / latitudeSpan);
            double halfLng = width / (2d * scale * longitudeScale);
            minLatitude = centerLatitude - (height - centerY) / scale;
            maxLatitude = centerLatitude + centerY / scale;
            minLongitude = centerLongitude - halfLng;
            maxLongitude = centerLongitude + halfLng;
        }

        float[] point(double latitude, double longitude) {
            double unwrapped = normalize360(longitude);
            unwrapped += 360d * Math.round((centerLongitude - unwrapped) / 360d);
            return new float[] { x(unwrapped), y(latitude) };
        }

        float x(double longitude) {
            return (float) (width / 2d + (longitude - centerLongitude) * longitudeScale * scale);
        }

        float y(double latitude) {
            return (float) (centerY - (latitude - centerLatitude) * scale);
        }

        private static double normalize360(double longitude) {
            double normalized = longitude % 360d;
            return normalized < 0d ? normalized + 360d : normalized;
        }
    }

    private static PendingIntent openMapIntent(Context context, int id) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction(ACTION_OPEN_WIDGET_MAP)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        intent.setData(Uri.parse("shiguang://widget/map/" + id));
        return PendingIntent.getActivity(context, id * 10 + 1, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent playbackIntent(Context context, int id, boolean stop) {
        Intent intent = new Intent(context, stop ? PhotoWidgetProvider.class : PhotoWidgetPlaybackService.class)
                .setAction(stop ? ACTION_STOP_WIDGET_MAP : ACTION_PLAY_WIDGET_MAP)
                .setData(Uri.parse("shiguang://widget/" + (stop ? "stop/" : "play/") + id))
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return stop ? PendingIntent.getBroadcast(context, id * 10 + 5, intent, flags)
                : PendingIntent.getForegroundService(context, id * 10 + 4, intent, flags);
    }

    private static PendingIntent settingsIntent(Context context, int id) {
        Intent intent = new Intent(context, PhotoWidgetConfigActivity.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .setData(Uri.parse("shiguang://widget/settings/" + id));
        return PendingIntent.getActivity(context, id * 10 + 2, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent refreshIntent(Context context, int id) {
        Intent intent = new Intent(context, PhotoWidgetProvider.class)
                .setAction(ACTION_REFRESH)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .setData(Uri.parse("shiguang://widget/refresh/" + id));
        return PendingIntent.getBroadcast(context, id * 10 + 3, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static int[] widgetIds(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(
                new ComponentName(context, PhotoWidgetProvider.class));
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String periodKey(int id) { return "period_" + id; }
    private static String modeKey(int id) { return "mode_" + id; }
    private static String albumKey(int id) { return "album_" + id; }
    private static String albumNameKey(int id) { return "album_name_" + id; }
    private static String placeIdKey(int id) { return "place_id_" + id; }
    private static String placeNameKey(int id) { return "place_name_" + id; }
    private static String placeBoundsKey(int id) { return "place_bounds_" + id; }
    private static String viewportKey(int id) { return "viewport_" + id; }
    private static String zoomKey(int id) { return "zoom_" + id; }

    static String sanitizePeriod(String value) {
        if (PERIOD_YEAR.equals(value) || PERIOD_RECENT_30.equals(value) || PERIOD_ALL.equals(value)) {
            return value;
        }
        if (value != null && value.matches("year:(19|20)[0-9]{2}")) return value;
        return PERIOD_MONTH;
    }

    static String sanitizeMode(String value) {
        if (MODE_ROUTE.equals(value) || MODE_BOTH.equals(value)) return value;
        return MODE_HEAT;
    }

    static String sanitizeViewport(String value) {
        if (VIEWPORT_AREA.equals(value) || VIEWPORT_CHINA.equals(value) || VIEWPORT_WORLD.equals(value)) {
            return value;
        }
        return VIEWPORT_AUTO;
    }

    static float clampZoom(float value) {
        if (!Float.isFinite(value)) return 1.0f;
        return Math.max(0.6f, Math.min(3.0f, value));
    }

    private static boolean validLatLng(double lat, double lng) {
        return Double.isFinite(lat) && Double.isFinite(lng) && Math.abs(lat) <= 90d && Math.abs(lng) <= 180d;
    }

    private static String encodeBounds(double[] bounds) {
        return bounds[0] + "," + bounds[1] + "," + bounds[2] + "," + bounds[3];
    }

    private static double[] decodeBounds(String encoded) {
        if (encoded == null || encoded.isEmpty()) return null;
        String[] parts = encoded.split(",", -1);
        if (parts.length != 4) return null;
        try {
            double south = Double.parseDouble(parts[0]);
            double west = Double.parseDouble(parts[1]);
            double north = Double.parseDouble(parts[2]);
            double east = Double.parseDouble(parts[3]);
            if (validLatLng(south, west) && validLatLng(north, east) && south <= north) {
                return new double[] { south, west, north, east };
            }
        } catch (NumberFormatException ignored) { }
        return null;
    }

    private static String widgetTitle(WidgetConfig config, boolean includePrivateSelection) {
        if (includePrivateSelection) {
            if (!config.placeName.isEmpty()) return config.placeName;
            if (!"all".equals(config.albumId) && !config.albumName.isEmpty()) return config.albumName;
        }
        return "拾光足迹";
    }

    private static String periodLabel(String period) {
        if (PERIOD_YEAR.equals(period)) return "本年";
        if (PERIOD_RECENT_30.equals(period)) return "近 30 天";
        if (PERIOD_ALL.equals(period)) return "全部时间";
        return period.startsWith("year:") ? period.substring(5) + " 年" : "本月";
    }

    private static String modeLabel(String mode) {
        return MODE_ROUTE.equals(mode) ? "足迹" : MODE_BOTH.equals(mode) ? "热力 + 足迹" : "热力";
    }

    static final class PlaceOption {
        final String id;
        final String displayLabel;
        final String level;
        final int count;
        final double[] bounds;
        final String shortName;

        PlaceOption(String id, String displayLabel, String level, int count, double[] bounds) {
            this(id, displayLabel, level, count, bounds, id.isEmpty() ? "" : displayLabel);
        }

        PlaceOption(String id, String displayLabel, String level, int count, double[] bounds, String shortName) {
            this.id = id;
            this.displayLabel = displayLabel;
            this.level = level;
            this.count = count;
            this.bounds = bounds;
            this.shortName = shortName;
        }

        @Override public String toString() { return displayLabel; }
    }

    static final class WidgetConfig {
        final String period;
        final String albumId;
        final String albumName;
        final String placeId;
        final String placeName;
        final double[] placeBounds;
        final String viewportMode;
        final float zoomScale;
        final String mode;

        WidgetConfig(String period, String albumId, String albumName, String placeId,
                String placeName, double[] placeBounds, String viewportMode, float zoomScale, String mode) {
            this.period = sanitizePeriod(period);
            this.albumId = albumId == null || albumId.isEmpty() ? "all" : albumId;
            this.albumName = albumName == null ? "" : albumName;
            this.placeId = placeId == null ? "" : placeId;
            this.placeName = placeName == null ? "" : placeName;
            this.placeBounds = placeBounds;
            this.viewportMode = sanitizeViewport(viewportMode);
            this.zoomScale = clampZoom(zoomScale);
            this.mode = sanitizeMode(mode);
        }

        String snapshotKey() {
            String bounds = placeBounds == null ? "" : encodeBounds(placeBounds);
            return albumId + "|" + period + "|" + bounds;
        }
    }
    private static int resource(Context context, String type, String name) {
        int id = context.getResources().getIdentifier(name, type, context.getPackageName());
        if (id == 0) throw new IllegalStateException("Missing resource: " + type + "/" + name);
        return id;
    }
    private static int clamp(int value, int minimum, int maximum) {
        return Math.max(minimum, Math.min(maximum, value));
    }
}
