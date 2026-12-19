package cn.shiguang.album;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Shares a position scan across independently scheduled weather, address and walking work. */
public final class PhotoBackfillJobService extends JobService {
    private static final int SCAN = 491701, AREAS = 491702, ROUTES = 491703;
    private static final String PREFS = "photo-backfill-progress";
    private static final Object LOCK = new Object();
    private static final long WORK_WINDOW_MS = 180_000L;
    private static AreaPlan queuedAreas;
    private static RoutePlan queuedRoutes;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newFixedThreadPool(2);
    private final Map<Integer, JobParameters> active = new ConcurrentHashMap<>();

    static boolean schedule(Context context) {
        if (!PhotoWidgetProvider.hasRequiredPermissions(context)) return false;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return false;
        synchronized (LOCK) {
            for (int job : new int[]{SCAN, AREAS, ROUTES}) if (scheduler.getPendingJob(job) != null) return true;
            SharedPreferences state = preferences(context);
            long batch = Math.max(System.currentTimeMillis(), state.getLong("batch", 0) + 1);
            state.edit().putLong("batch", batch).remove("missingTiles").apply();
            queuedAreas = null;
            queuedRoutes = null;
            write(context, "scan", "queued", 0, 0, 0);
            write(context, "weather", PhotoWeatherStore.get(context).enabled() ? "preparing" : "disabled", 0, 0, 0);
            write(context, "address", addressAllowed(context) ? "preparing" : "disabled", 0, 0, 0);
            write(context, "route", "preparing", 0, 0, 0);
            if (schedule(context, scheduler, SCAN, batch)) return true;
            finishScanError(context);
            return false;
        }
    }

    static boolean scheduleRoutes(Context context) {
        if (!PhotoWidgetProvider.hasRequiredPermissions(context)) return false;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return false;
        synchronized (LOCK) {
            if (scheduler.getPendingJob(SCAN) != null || scheduler.getPendingJob(ROUTES) != null) return true;
            SharedPreferences state = preferences(context);
            long batch = state.getLong("batch", 0);
            if (batch == 0) batch = System.currentTimeMillis();
            state.edit().putLong("batch", batch).remove("missingTiles").apply();
            queuedRoutes = null;
            write(context, "route", "queued", 0, 0, 0);
            if (schedule(context, scheduler, ROUTES, batch)) return true;
            stage(context, "route", "error");
            return false;
        }
    }

    private static boolean schedule(Context context, JobScheduler scheduler, int job, long batch) {
        if (scheduler == null) return false;
        PersistableBundle extras = new PersistableBundle();
        extras.putLong("batch", batch);
        JobInfo.Builder request = new JobInfo.Builder(job, new ComponentName(context, PhotoBackfillJobService.class))
                .setExtras(extras).setRequiresBatteryNotLow(true);
        if (job == AREAS) request.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        return scheduler.schedule(request.build()) == JobScheduler.RESULT_SUCCESS;
    }

    static void cancel(Context context, boolean areasOnly) {
        synchronized (LOCK) {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            queuedAreas = null;
            scheduler.cancel(AREAS);
            stage(context, "address", "paused");
            if (areasOnly) return;
            SharedPreferences state = preferences(context);
            state.edit().putLong("batch", state.getLong("batch", 0) + 1).apply();
            queuedRoutes = null;
            scheduler.cancel(SCAN);
            scheduler.cancel(ROUTES);
            PhotoWeatherStore.get(context).cancelBackfill();
            stage(context, "scan", "idle");
            stage(context, "weather", "paused");
            stage(context, "route", "paused");
        }
    }

    static JSONObject status(Context context) throws Exception {
        PhotoWeatherStore weather = PhotoWeatherStore.get(context);
        JSONObject scan = row(context, "scan"), weatherRow = row(context, "weather");
        if (!weather.enabled()) weatherRow.put("state", "disabled");
        else if ("running".equals(weatherRow.optString("state"))) {
            weatherRow = weather.backfillProgress();
            weatherRow.put("state", weatherRow.getLong("remaining") == 0 ? "done" : "running");
        }
        JSONObject addresses = row(context, "address");
        if (!addressAllowed(context)) addresses.put("state", "disabled");
        JSONObject routes = row(context, "route");
        String tiles = preferences(context).getString("missingTiles", "[]");
        return new JSONObject().put("scan", scan).put("weather", weatherRow).put("address", addresses)
                .put("route", routes.put("missingTiles", new JSONArray(tiles)));
    }

    private static JSONObject row(Context app, String key) throws Exception {
        SharedPreferences state = preferences(app);
        int total = state.getInt(key + "Total", 0), done = state.getInt(key + "Done", 0);
        int skipped = state.getInt(key + "Skipped", 0);
        return new JSONObject().put("state", state.getString(key, "idle")).put("done", done).put("total", total)
                .put("skipped", skipped).put("remaining", Math.max(0, total - done - skipped));
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private static void write(Context context, String key, String state, int done, int total, int skipped) {
        preferences(context).edit().putString(key, state).putInt(key + "Done", done)
                .putInt(key + "Total", total).putInt(key + "Skipped", skipped).apply();
    }

    private static void stage(Context context, String key, String state) {
        preferences(context).edit().putString(key, state).apply();
    }

    private static void finishScanError(Context context) {
        for (String key : new String[]{"scan", "weather", "address", "route"}) stage(context, key, "error");
    }

    private static boolean addressAllowed(Context context) {
        return MainActivity.hasAddressConsent(context) && PhotoAddressLookup.available();
    }

    private boolean allowed(JobParameters parameters) {
        return active.get(parameters.getJobId()) == parameters
                && batch(parameters) == preferences(this).getLong("batch", 0)
                && PhotoWidgetProvider.hasRequiredPermissions(this)
                && (parameters.getJobId() != AREAS || addressAllowed(this));
    }

    private static long batch(JobParameters parameters) { return parameters.getExtras().getLong("batch"); }

    @Override public boolean onStartJob(JobParameters parameters) {
        if (batch(parameters) == 0 || batch(parameters) != preferences(this).getLong("batch", 0)) return false;
        active.put(parameters.getJobId(), parameters);
        if (!allowed(parameters)) {
            active.remove(parameters.getJobId(), parameters);
            fail(parameters);
            return false;
        }
        worker.execute(() -> run(parameters));
        return true;
    }

    private void run(JobParameters parameters) {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
        boolean more = false;
        try {
            if (!allowed(parameters)) return;
            if (parameters.getJobId() == SCAN) prepare(parameters);
            else if (parameters.getJobId() == AREAS) more = fillAreas(parameters);
            else more = fillRoutes(parameters);
        } catch (Exception unavailable) {
            if (allowed(parameters)) fail(parameters);
        } finally {
            if (active.remove(parameters.getJobId(), parameters)) jobFinished(parameters, more);
        }
    }

    private void fail(JobParameters parameters) {
        synchronized (LOCK) {
            if (batch(parameters) != preferences(this).getLong("batch", 0)) return;
            if (parameters.getJobId() == SCAN) finishScanError(this);
            else stage(this, parameters.getJobId() == AREAS ? "address" : "route", "error");
        }
    }

    private void report(JobParameters parameters, String key, String state, int done, int total, int skipped) {
        synchronized (LOCK) {
            if (allowed(parameters)) write(this, key, state, done, total, skipped);
        }
    }

    private void prepare(JobParameters parameters) throws Exception {
        PhotoWeatherStore weather = PhotoWeatherStore.get(this);
        Scan plan = scan(parameters, weather.enabled(), addressAllowed(this), true);
        if (!allowed(parameters)) return;
        JobScheduler scheduler = getSystemService(JobScheduler.class);
        synchronized (LOCK) {
            if (!allowed(parameters)) return;
            stage(this, "scan", "done");
            if (addressAllowed(this)) {
                queuedAreas = plan.areas;
                write(this, "address", plan.areas.total == 0 ? "done" : "queued", 0, plan.areas.total, 0);
                if (plan.areas.total > 0 && !schedule(this, scheduler, AREAS, batch(parameters))) stage(this, "address", "error");
            }
            queuedRoutes = plan.routes;
            write(this, "route", plan.routes.total == 0 ? "done" : "queued", 0, plan.routes.total, 0);
            if (plan.routes.total > 0 && !schedule(this, scheduler, ROUTES, batch(parameters))) stage(this, "route", "error");
        }
        if (!weather.enabled()) return;
        synchronized (LOCK) {
            if (!allowed(parameters)) return;
            weather.trackBackfill(plan.weatherCounts);
        }
        ArrayList<PhotoWeatherStore.Request> batch = new ArrayList<>(64);
        for (PhotoWeatherStore.Request request : plan.weather.values()) {
            if (!allowed(parameters) || !weather.enabled()) return;
            batch.add(request);
            if (batch.size() == 64) {
                queueWeather(parameters, weather, batch);
                batch.clear();
            }
        }
        if (!batch.isEmpty()) queueWeather(parameters, weather, batch);
        report(parameters, "weather", "running", 0, plan.weatherPhotos, 0);
    }

    private void queueWeather(JobParameters job, PhotoWeatherStore weather, ArrayList<PhotoWeatherStore.Request> requests) {
        synchronized (LOCK) {
            if (allowed(job) && weather.enabled()) weather.request(requests, false, false);
        }
    }

    private Scan scan(JobParameters job, boolean wantWeather, boolean wantAddresses, boolean wantRoutes) throws Exception {
        PhotoLocationCache cache = new PhotoLocationCache(getApplicationContext());
        DeviceLibrary library = new DeviceLibrary(getApplicationContext(), cache);
        Scan scan = new Scan();
        PhotoTimeZones zones = wantWeather ? new PhotoTimeZones(this) : null;
        try {
            library.backfillPositions(() -> allowed(job), new DeviceLibrary.BackfillVisitor() {
                @Override public void photo(double lat, double lng, long time, boolean captured, String uri, String token) {
                    if (wantAddresses) scan.areas.add(lat, lng);
                    if (wantRoutes && time > 0) scan.positioned.add(new RoutePoint(lat, lng, time));
                    if (zones == null || !captured || time <= 0) return;
                    ZoneId zone = zones.at(lat, lng);
                    if (zone == null) return;
                    LocalDate date = Instant.ofEpochMilli(time).atZone(zone).toLocalDate();
                    if (date.getYear() < 1940 || date.isAfter(LocalDate.now(zone))) return;
                    PhotoWeatherStore.Request target = new PhotoWeatherStore.Request((int) Math.round(lat * 10),
                            (int) Math.round(lng * 10), zone.getId(), date.toString(), uri, time, token);
                    scan.weather.putIfAbsent(target.key(), target);
                    scan.weatherCounts.merge(target.key(), 1, Integer::sum);
                    scan.weatherPhotos++;
                }

                @Override public void progress(int done, int total) {
                    if (job.getJobId() == SCAN) report(job, "scan", "running", done, total, 0);
                }
            });
            if (wantRoutes && allowed(job)) scan.makeRoutes();
            return scan;
        } finally {
            library.retire();
            cache.shutdown();
        }
    }

    private boolean fillAreas(JobParameters job) throws Exception {
        AreaPlan plan;
        synchronized (LOCK) { plan = queuedAreas; }
        if (plan == null) plan = scan(job, false, true, false).areas;
        report(job, "address", "running", plan.matched, plan.total, plan.skipped);
        long deadline = SystemClock.elapsedRealtime() + WORK_WINDOW_MS;
        PhotoAddressLookup lookup = new PhotoAddressLookup(getApplicationContext());
        try {
            for (Area item : plan.groups.values()) {
                if (!allowed(job)) return false;
                if (item.finished) continue;
                if (SystemClock.elapsedRealtime() >= deadline) return saveAreas(job, plan);
                String label = lookup.cachedArea(item.lat, item.lng);
                if (label == null && !lookup.areaProcessed(item.lat, item.lng)) {
                    CountDownLatch resolved = new CountDownLatch(1);
                    String[] result = new String[1];
                    ui.post(() -> lookup.lookupArea(item.lat, item.lng, () -> allowed(job), (value, error) -> {
                        result[0] = value;
                        resolved.countDown();
                    }));
                    if (!resolved.await(12, TimeUnit.SECONDS)) return saveAreas(job, plan);
                    label = result[0];
                }
                if (!allowed(job)) return false;
                item.finished = true;
                if (label == null || label.isEmpty()) plan.skipped += item.photos;
                else plan.matched += item.photos;
                if (plan.shouldReport()) report(job, "address", "running", plan.matched, plan.total, plan.skipped);
            }
            report(job, "address", "done", plan.matched, plan.total, plan.skipped);
            synchronized (LOCK) { if (allowed(job)) queuedAreas = null; }
            return false;
        } finally { ui.post(lookup::close); }
    }

    private boolean saveAreas(JobParameters job, AreaPlan plan) {
        synchronized (LOCK) {
            if (!allowed(job)) return false;
            queuedAreas = plan;
            write(this, "address", "queued", plan.matched, plan.total, plan.skipped);
            return true;
        }
    }

    private boolean fillRoutes(JobParameters job) throws Exception {
        RoutePlan plan;
        synchronized (LOCK) { plan = queuedRoutes; }
        if (plan == null) plan = scan(job, false, false, true).routes;
        long deadline = SystemClock.elapsedRealtime() + WORK_WINDOW_MS;
        try (OfflineRoadNetwork roads = new OfflineRoadNetwork(this)) {
            OfflineRoadNetwork.WalkingBackfill matcher = roads.new WalkingBackfill();
            if (!matcher.revision.equals(plan.revision)) plan.reset(matcher.revision);
            report(job, "route", "running", plan.matched, plan.total, plan.skipped);
            for (RoutePair pair : plan.pairs.values()) {
                if (!allowed(job)) return false;
                if (pair.finished) continue;
                if (SystemClock.elapsedRealtime() >= deadline) return saveRoutes(job, plan, true);
                String status = matcher.match(pair.from, pair.to, plan.missingTiles, () -> allowed(job));
                if ("interrupted".equals(status)) return saveRoutes(job, plan, true);
                pair.finished = true;
                if ("ready".equals(status)) plan.matched += pair.photos;
                else if (!"missing".equals(status)) plan.skipped += pair.photos;
                if (plan.shouldReport()) report(job, "route", "running", plan.matched, plan.total, plan.skipped);
            }
            return saveRoutes(job, plan, false);
        }
    }

    private boolean saveRoutes(JobParameters job, RoutePlan plan, boolean willResume) {
        synchronized (LOCK) {
            if (!allowed(job)) return false;
            queuedRoutes = willResume ? plan : null;
            String state = willResume ? "queued" : plan.missingTiles.isEmpty() ? "done" : "missing";
            write(this, "route", state, plan.matched, plan.total, plan.skipped);
            preferences(this).edit().putString("missingTiles", new JSONArray(plan.missingTiles).toString()).apply();
            return willResume;
        }
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        return active.remove(parameters.getJobId(), parameters);
    }

    @Override public void onDestroy() {
        active.clear();
        worker.shutdownNow();
        super.onDestroy();
    }

    private static class Progress {
        int total, matched, skipped;
        long lastUpdate;
        boolean shouldReport() {
            long now = SystemClock.elapsedRealtime();
            if (now - lastUpdate < 700L) return false;
            lastUpdate = now;
            return true;
        }
    }

    private static final class Area {
        final double lat, lng;
        int photos;
        boolean finished;
        Area(double lat, double lng) { this.lat = lat; this.lng = lng; }
    }

    private static final class AreaPlan extends Progress {
        final Map<String, Area> groups = new LinkedHashMap<>();
        void add(double lat, double lng) {
            double y = Math.round(lat * 1000) / 1000d, x = Math.round(lng * 1000) / 1000d;
            groups.computeIfAbsent(PhotoAddressLookup.areaKey(y, x), key -> new Area(y, x)).photos++;
            total++;
        }
    }

    private static final class RoutePoint {
        final double lat, lng;
        final long time;
        RoutePoint(double lat, double lng, long time) { this.lat = lat; this.lng = lng; this.time = time; }
    }

    private static final class RoutePair {
        final double[] from, to;
        int photos;
        boolean finished;
        RoutePair(double[] from, double[] to) { this.from = from; this.to = to; }
    }

    private static final class RoutePlan extends Progress {
        final Map<String, RoutePair> pairs = new LinkedHashMap<>();
        final Set<String> missingTiles = new LinkedHashSet<>();
        String revision;
        void reset(String current) {
            revision = current;
            matched = 0;
            skipped = 0;
            missingTiles.clear();
            for (RoutePair pair : pairs.values()) pair.finished = false;
        }
    }

    private static final class Scan {
        final Map<String, PhotoWeatherStore.Request> weather = new LinkedHashMap<>();
        final Map<String, Integer> weatherCounts = new LinkedHashMap<>();
        final ArrayList<RoutePoint> positioned = new ArrayList<>();
        final AreaPlan areas = new AreaPlan();
        final RoutePlan routes = new RoutePlan();
        int weatherPhotos;

        void makeRoutes() {
            positioned.sort(Comparator.comparingLong(point -> point.time));
            for (int i = 1; i < positioned.size(); i++) {
                RoutePoint before = positioned.get(i - 1), after = positioned.get(i);
                double km = distanceKm(before, after);
                // Same local-edge limits as the share composer. Repeated rounded pairs reuse one match.
                if (km < .05d || km > 50d || (km > 15d && after.time - before.time > 43_200_000L)) continue;
                double[] from = {before.lat, before.lng}, to = {after.lat, after.lng};
                routes.pairs.computeIfAbsent(OfflineRoadNetwork.walkingKey(from, to), key -> new RoutePair(from, to)).photos++;
                routes.total++;
            }
        }

        private static double distanceKm(RoutePoint first, RoutePoint second) {
            double lat = Math.sin(Math.toRadians(second.lat - first.lat) / 2d);
            double lng = Math.sin(Math.toRadians(second.lng - first.lng) / 2d);
            double sum = lat * lat + Math.cos(Math.toRadians(first.lat)) * Math.cos(Math.toRadians(second.lat)) * lng * lng;
            return 12_742.0176d * Math.asin(Math.min(1d, Math.sqrt(sum)));
        }
    }
}
