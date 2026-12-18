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
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;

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
    private static final Object QUEUE_LOCK = new Object();
    private static final Set<Integer> QUEUED_IDS = new HashSet<Integer>();
    private static final List<PendingResult> QUEUED_RESULTS = new ArrayList<PendingResult>();
    private static boolean workerQueued;
    private static volatile List<GeoRing> countryRings;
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
        }
        editor.apply();
    }

    @Override public void onReceive(final Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_REFRESH.equals(action)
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
                try {
                    RemoteViews views = buildViews(context, manager, id, library, snapshots);
                    synchronized (PUBLICATION_LOCK) {
                        if (!active.getAsBoolean() || publicationGeneration != snapshotGeneration) return;
                        if (widgetPhotoAccess(context) != photoAccess) {
                            publishPermissionPlaceholders(context, ids);
                            return;
                        }
                        manager.updateAppWidget(id, views);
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
        int mapId = resource(context, "id", "widget_map");
        int titleId = resource(context, "id", "widget_title");
        int subtitleId = resource(context, "id", "widget_subtitle");
        int settingsId = resource(context, "id", "widget_settings");
        int refreshId = resource(context, "id", "widget_refresh");
        RemoteViews views = new RemoteViews(context.getPackageName(),
                resource(context, "layout", "photo_widget"));
        views.setTextViewText(titleId,
                widgetTitle(config, hasFullPhotoLocationPermissions(context)));
        views.setOnClickPendingIntent(mapId, openAppIntent(context, id));
        views.setOnClickPendingIntent(titleId, openAppIntent(context, id));
        views.setOnClickPendingIntent(settingsId, settingsIntent(context, id));
        views.setOnClickPendingIntent(refreshId, refreshIntent(context, id));

        int width = 420;
        int height = 210;
        Bundle options = manager.getAppWidgetOptions(id);
        if (options != null) {
            width = clamp(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width) * 2,
                    260, 600);
            height = clamp(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, height) * 2,
                    160, 300);
        }
        if (!hasRequiredPermissions(context)) {
            views.setImageViewBitmap(mapId, renderPlaceholder(context, width, height));
            views.setTextViewText(subtitleId, "打开拾光并允许照片位置权限");
            return views;
        }

        if (library == null) return permissionViews(context, id);
        try {
            PlaceOption selectedPlace = selectedPlaceOption(context, config);
            if (selectedPlace == null) {
                views.setTextViewText(titleId, widgetTitle(config, false));
                views.setImageViewBitmap(mapId, renderPlaceholder(context, width, height));
                views.setTextViewText(subtitleId, "已选地点不可用 · 请重新设置");
                return views;
            }
            WidgetConfig effectiveConfig = new WidgetConfig(config.period, config.albumId,
                    config.albumName, selectedPlace.id, selectedPlace.shortName,
                    selectedPlace.bounds, config.viewportMode, config.zoomScale, config.mode);
            views.setTextViewText(titleId, widgetTitle(effectiveConfig,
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
                views.setImageViewBitmap(mapId, renderPlaceholder(context, width, height));
                views.setTextViewText(subtitleId,
                        snapshot.photoCount == 0 ? "当前筛选范围还没有照片" : "暂无已缓存的位置 · 打开拾光生成");
            } else {
                views.setImageViewBitmap(mapId,
                        renderMap(context, width, height, snapshot, effectiveConfig));
                views.setTextViewText(subtitleId,
                        String.format(Locale.CHINA, "%d 张含位置 · %d 张照片",
                                snapshot.locatedCount, snapshot.photoCount));
            }
        } catch (IllegalArgumentException unavailableSelection) {
            views.setTextViewText(titleId, widgetTitle(config, false));
            views.setImageViewBitmap(mapId, renderPlaceholder(context, width, height));
            views.setTextViewText(subtitleId, "已选相册不可用 · 请重新设置");
        } catch (Exception unavailable) {
            views.setImageViewBitmap(mapId, renderPlaceholder(context, width, height));
            views.setTextViewText(subtitleId, "打开拾光以更新足迹");
        }
        return views;
    }

    private static RemoteViews permissionViews(Context context, int id) {
        WidgetConfig config = loadConfig(context, id);
        int mapId = resource(context, "id", "widget_map");
        int titleId = resource(context, "id", "widget_title");
        int subtitleId = resource(context, "id", "widget_subtitle");
        RemoteViews views = new RemoteViews(context.getPackageName(),
                resource(context, "layout", "photo_widget"));
        views.setTextViewText(titleId, widgetTitle(config, false));
        views.setImageViewBitmap(mapId, renderPlaceholder(context, 420, 210));
        views.setTextViewText(subtitleId, "打开拾光并允许照片位置权限");
        views.setOnClickPendingIntent(mapId, openAppIntent(context, id));
        views.setOnClickPendingIntent(titleId, openAppIntent(context, id));
        views.setOnClickPendingIntent(resource(context, "id", "widget_settings"),
                settingsIntent(context, id));
        views.setOnClickPendingIntent(resource(context, "id", "widget_refresh"),
                refreshIntent(context, id));
        return views;
    }

    private static boolean hasRequiredPermissions(Context context) {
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
            if (validPlace && selectedPlace.bounds != null && selectedPlace.bounds.length == 4) {
                payload.put("bounds", new JSONObject()
                        .put("south", selectedPlace.bounds[0])
                        .put("west", selectedPlace.bounds[1])
                        .put("north", selectedPlace.bounds[2])
                        .put("east", selectedPlace.bounds[3]));
            }
        } catch (Exception impossible) {
            throw new IllegalStateException("Unable to build widget payload", impossible);
        }
        return payload;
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
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(dark ? Color.rgb(55, 68, 60) : Color.rgb(226, 224, 207));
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

    private static Bitmap renderMap(Context context, int width, int height,
            DeviceLibrary.WidgetSnapshot snapshot, WidgetConfig config) throws Exception {
        boolean dark = isNightMode(context);
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        List<DeviceLibrary.WidgetPoint> framePoints;
        if (MODE_ROUTE.equals(config.mode)) {
            framePoints = snapshot.routePoints;
        } else if (MODE_BOTH.equals(config.mode)) {
            framePoints = new ArrayList<DeviceLibrary.WidgetPoint>(
                    snapshot.routePoints.size() + snapshot.heatPoints.size());
            framePoints.addAll(snapshot.routePoints);
            framePoints.addAll(snapshot.heatPoints);
        } else {
            framePoints = snapshot.heatPoints;
        }
        double[] fixedBounds = fixedViewportBounds(config);
        Projector projector = new Projector(framePoints, fixedBounds, config.zoomScale,
                width, height, Math.max(16, width / 24));
        drawCountries(context, canvas, paint, projector, width, dark);
        boolean drawHeat = MODE_HEAT.equals(config.mode) || MODE_BOTH.equals(config.mode);
        boolean drawRoute = MODE_ROUTE.equals(config.mode) || MODE_BOTH.equals(config.mode);
        if (drawHeat && !snapshot.heatPoints.isEmpty()) {
            HeatRaster raster = new HeatRaster();
            raster.reset(width, height, 1f);
            Map<Long, Integer> cells = new HashMap<Long, Integer>();
            for (DeviceLibrary.WidgetPoint point : snapshot.heatPoints) {
                float[] projected = projector.point(point.latitude, point.longitude);
                int x = Math.round(projected[0]);
                int y = Math.round(projected[1]);
                if (x < 0 || x >= width || y < 0 || y >= height) continue;
                long key = ((long) (x / 8) << 32) | ((y / 8) & 0xffffffffL);
                Integer count = cells.get(key);
                cells.put(key, (count == null ? 0 : count) + point.weight);
            }
            for (Map.Entry<Long, Integer> cell : cells.entrySet()) {
                long key = cell.getKey().longValue();
                int x = (int) (key >> 32) * 8 + 4;
                int y = (int) key * 8 + 4;
                raster.add(x, y, cell.getValue(), 1f, 14f);
            }
            Bitmap heat = Bitmap.createBitmap(raster.pixels(), raster.width(), raster.height(),
                    Bitmap.Config.ARGB_8888);
            paint.setFilterBitmap(true);
            paint.setAlpha(drawRoute ? 185 : 255);
            canvas.drawBitmap(heat, null, new Rect(0, 0, width, height), paint);
            paint.setAlpha(255);
            heat.recycle();
        }
        if (drawRoute && !snapshot.routePoints.isEmpty()) {
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            List<DeviceLibrary.WidgetPoint> points = snapshot.routePoints;
            for (int i = 1; i < points.size(); i++) {
                DeviceLibrary.WidgetPoint previous = points.get(i - 1);
                DeviceLibrary.WidgetPoint point = points.get(i);
                float[] from = projector.point(previous.latitude, previous.longitude);
                float[] to = projector.point(point.latitude, point.longitude);
                double distance = haversineKm(previous, point);
                boolean jump = distance > 50d
                        || distance > 15d && point.takenAt - previous.takenAt > 12L * 60L * 60L * 1000L;
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(Math.max(jump ? 2f : 3f, width / (jump ? 210f : 135f)));
                if (dark) {
                    paint.setColor(jump ? Color.argb(120, 169, 216, 189) : Color.rgb(169, 216, 189));
                } else {
                    paint.setColor(jump ? Color.argb(105, 49, 93, 71) : Color.rgb(43, 91, 70));
                }
                paint.setPathEffect(jump
                        ? new android.graphics.DashPathEffect(new float[] { 8f, 9f }, 0f) : null);
                canvas.drawLine(from[0], from[1], to[0], to[1], paint);
            }
            paint.setPathEffect(null);
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(dark ? Color.rgb(229, 155, 121) : Color.rgb(222, 117, 74));
            DeviceLibrary.WidgetPoint last = points.get(points.size() - 1);
            float[] end = projector.point(last.latitude, last.longitude);
            canvas.drawCircle(end[0], end[1],
                    Math.max(5f, width / 58f), paint);
        }
        return bitmap;
    }

    private static double[] fixedViewportBounds(WidgetConfig config) {
        if (VIEWPORT_CHINA.equals(config.viewportMode)) return CHINA_BOUNDS;
        if (VIEWPORT_WORLD.equals(config.viewportMode)) return WORLD_BOUNDS;
        if (VIEWPORT_AREA.equals(config.viewportMode) && config.placeBounds != null) {
            return config.placeBounds;
        }
        return null;
    }

    private static void drawCountries(Context context, Canvas canvas, Paint paint,
            Projector projector, int width, boolean dark) throws Exception {
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(dark ? Color.rgb(39, 50, 43) : Color.rgb(231, 231, 215));
        Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
        border.setStyle(Paint.Style.STROKE);
        border.setStrokeWidth(Math.max(1f, width / 440f));
        border.setColor(dark ? Color.rgb(74, 89, 79) : Color.rgb(195, 202, 184));
        for (GeoRing ring : loadCountryRings(context)) {
            if (!projector.intersects(ring)) continue;
            Path path = new Path();
            float previousX = 0f;
            boolean started = false;
            for (int i = 0; i < ring.coordinates.length; i += 2) {
                float[] point = projector.point(ring.coordinates[i + 1], ring.coordinates[i]);
                if (!started || Math.abs(point[0] - previousX) > projector.width * .75f) {
                    path.moveTo(point[0], point[1]);
                } else {
                    path.lineTo(point[0], point[1]);
                }
                previousX = point[0];
                started = true;
            }
            path.close();
            canvas.drawPath(path, paint);
            canvas.drawPath(path, border);
        }
    }

    private static List<GeoRing> loadCountryRings(Context context) throws Exception {
        List<GeoRing> cached = countryRings;
        if (cached != null) return cached;
        synchronized (PhotoWidgetProvider.class) {
            if (countryRings != null) return countryRings;
            StringBuilder json = new StringBuilder(2 * 1024 * 1024);
            InputStream input = context.getAssets().open("world-countries.geojson");
            try {
                BufferedReader reader = new BufferedReader(new InputStreamReader(
                        input, StandardCharsets.UTF_8));
                char[] buffer = new char[16384];
                int count;
                while ((count = reader.read(buffer)) >= 0) json.append(buffer, 0, count);
            } finally {
                input.close();
            }
            JSONArray features = new JSONObject(json.toString()).getJSONArray("features");
            List<GeoRing> rings = new ArrayList<GeoRing>();
            for (int i = 0; i < features.length(); i++) {
                JSONObject geometry = features.getJSONObject(i).optJSONObject("geometry");
                if (geometry == null) continue;
                String type = geometry.optString("type");
                JSONArray coordinates = geometry.optJSONArray("coordinates");
                if (coordinates == null) continue;
                if ("Polygon".equals(type)) {
                    appendPolygon(rings, coordinates);
                } else if ("MultiPolygon".equals(type)) {
                    for (int polygon = 0; polygon < coordinates.length(); polygon++) {
                        appendPolygon(rings, coordinates.getJSONArray(polygon));
                    }
                }
            }
            countryRings = Collections.unmodifiableList(rings);
            return countryRings;
        }
    }

    private static void appendPolygon(List<GeoRing> output, JSONArray polygon) throws Exception {
        // Exterior rings are sufficient for the compact muted widget silhouette.
        if (polygon.length() == 0) return;
        JSONArray source = polygon.getJSONArray(0);
        if (source.length() < 3) return;
        int step = Math.max(1, (int) Math.ceil(source.length() / 220d));
        int size = (source.length() + step - 1) / step;
        double[] coordinates = new double[(size + 1) * 2];
        int cursor = 0;
        for (int i = 0; i < source.length(); i += step) {
            JSONArray coordinate = source.getJSONArray(i);
            coordinates[cursor++] = coordinate.getDouble(0);
            coordinates[cursor++] = coordinate.getDouble(1);
        }
        JSONArray last = source.getJSONArray(source.length() - 1);
        coordinates[cursor++] = last.getDouble(0);
        coordinates[cursor++] = last.getDouble(1);
        if (cursor != coordinates.length) {
            double[] trimmed = new double[cursor];
            System.arraycopy(coordinates, 0, trimmed, 0, cursor);
            coordinates = trimmed;
        }
        output.add(new GeoRing(coordinates));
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

        GeoRing(double[] coordinates) {
            this.coordinates = coordinates;
            double minimum = 90d;
            double maximum = -90d;
            for (int i = 1; i < coordinates.length; i += 2) {
                minimum = Math.min(minimum, coordinates[i]);
                maximum = Math.max(maximum, coordinates[i]);
            }
            minLatitude = minimum;
            maxLatitude = maximum;
        }
    }

    private static final class Projector {
        final int width;
        final int height;
        final double centerLatitude;
        final double centerLongitude;
        final double longitudeScale;
        final double scale;
        final double minLatitude;
        final double maxLatitude;
        final double minLongitude;
        final double maxLongitude;

        Projector(List<DeviceLibrary.WidgetPoint> points, double[] fixedBounds, float zoomScale,
                int width, int height, int padding) {
            this.width = width;
            this.height = height;
            double south = 90d, north = -90d, west, east;
            if (fixedBounds != null && fixedBounds.length == 4) {
                south = fixedBounds[0];
                north = fixedBounds[2];
                double fixedWest = normalize360(fixedBounds[1]);
                double fixedEast = normalize360(fixedBounds[3]);
                if (fixedBounds[3] - fixedBounds[1] >= 359d) {
                    west = 0d;
                    east = 360d;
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
            centerLatitude = (south + north) / 2d;
            centerLongitude = (west + east) / 2d;
            longitudeScale = Math.max(.2d, Math.cos(Math.toRadians(centerLatitude)));
            double zoom = Math.max(0.5d, Math.min(3.0d, zoomScale));
            double latitudeSpan = Math.max(.10d, (north - south) * 1.22d) / zoom;
            double longitudeSpan = Math.max(.10d, (east - west) * 1.22d) / zoom;
            double availableWidth = Math.max(1d, width - padding * 2d);
            double availableHeight = Math.max(1d, height - padding * 2d);
            scale = Math.min(availableWidth / (longitudeSpan * longitudeScale),
                    availableHeight / latitudeSpan);
            double halfLat = height / (2d * scale);
            double halfLng = width / (2d * scale * longitudeScale);
            minLatitude = centerLatitude - halfLat;
            maxLatitude = centerLatitude + halfLat;
            minLongitude = centerLongitude - halfLng;
            maxLongitude = centerLongitude + halfLng;
        }

        float[] point(double latitude, double longitude) {
            double unwrapped = normalize360(longitude);
            unwrapped += 360d * Math.round((centerLongitude - unwrapped) / 360d);
            return new float[] {
                    (float) (width / 2d + (unwrapped - centerLongitude) * longitudeScale * scale),
                    (float) (height / 2d - (latitude - centerLatitude) * scale)
            };
        }

        boolean intersects(GeoRing ring) {
            if (ring.maxLatitude < minLatitude || ring.minLatitude > maxLatitude) return false;
            double west = Double.POSITIVE_INFINITY;
            double east = Double.NEGATIVE_INFINITY;
            for (int i = 0; i < ring.coordinates.length; i += 2) {
                double longitude = normalize360(ring.coordinates[i]);
                longitude += 360d * Math.round((centerLongitude - longitude) / 360d);
                west = Math.min(west, longitude);
                east = Math.max(east, longitude);
            }
            return east >= minLongitude && west <= maxLongitude;
        }

        private static double normalize360(double longitude) {
            double normalized = longitude % 360d;
            return normalized < 0d ? normalized + 360d : normalized;
        }
    }

    private static PendingIntent openAppIntent(Context context, int id) {
        Intent intent = new Intent(context, MainActivity.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        intent.setData(Uri.parse("shiguang://widget/open/" + id));
        return PendingIntent.getActivity(context, id * 10 + 1, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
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

    private static String widgetTitle(WidgetConfig config) {
        return widgetTitle(config, true);
    }

    private static String widgetTitle(WidgetConfig config, boolean includePrivateSelection) {
        List<String> parts = new ArrayList<String>(4);
        if (PERIOD_YEAR.equals(config.period)) parts.add("本年");
        else if (PERIOD_RECENT_30.equals(config.period)) parts.add("近30天");
        else if (PERIOD_ALL.equals(config.period)) parts.add("全部");
        else if (config.period.startsWith("year:")) parts.add(config.period.substring(5) + "年");
        else parts.add("本月");
        if (includePrivateSelection && !config.placeName.isEmpty()) parts.add(config.placeName);
        else if (includePrivateSelection && !config.albumId.isEmpty()
                && !"all".equals(config.albumId) && !config.albumName.isEmpty()) {
            parts.add(config.albumName);
        }
        parts.add(MODE_ROUTE.equals(config.mode) ? "足迹" : MODE_BOTH.equals(config.mode) ? "热力·足迹" : "热力");
        StringBuilder builder = new StringBuilder();
        for (int i = 0; i < parts.size(); i++) {
            if (i > 0) builder.append(" · ");
            builder.append(parts.get(i));
        }
        return builder.toString();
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
