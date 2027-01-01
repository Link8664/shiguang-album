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
import android.os.Build;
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
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Shares a position scan across independently scheduled weather, address and walking work. */
public final class PhotoBackfillJobService extends JobService {
    private static final int SCAN = 491701, AREAS = 491702, ROUTES = 491703, AREAS_NEXT = 491705, ROUTES_NEXT = 491706;
    private static final int[] JOBS = {SCAN, AREAS, ROUTES, AREAS_NEXT, ROUTES_NEXT};
    private static final String PREFS = "photo-backfill-progress";
    private static final Object LOCK = new Object();
    private static final long WORK_WINDOW_MS = 180_000L;
    private static final java.util.concurrent.atomic.AtomicBoolean DIRECT_WEATHER_SCANNING =
            new java.util.concurrent.atomic.AtomicBoolean(false);
    private static final ExecutorService DIRECT_WEATHER_EXECUTOR = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "photo-weather-backfill-scan");
        thread.setDaemon(true);
        return thread;
    });
    private static AreaPlan queuedAreas;
    private static RoutePlan queuedRoutes;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newFixedThreadPool(2);
    private final Map<Integer, JobParameters> active = new ConcurrentHashMap<>();

    static boolean scheduleImmediate(Context context, boolean forceWeatherRescan) {
        if (!PhotoWidgetProvider.hasRequiredPermissions(context)) return false;
        Context app = context.getApplicationContext();
        PhotoWeatherStore weather = PhotoWeatherStore.get(app);
        if (weather.enabled()) {
            weather.retryAllFailed();
            if (forceWeatherRescan) {
                startDirectWeatherScan(app);
            }
        }
        return schedule(app);
    }

    static void resetWeatherStage(Context context) {
        synchronized (LOCK) {
            preferences(context).edit()
                    .putString("weather", "disabled")
                    .remove("preparedLibrary")
                    .apply();
        }
    }

    private static void startDirectWeatherScan(Context app) {
        if (!DIRECT_WEATHER_SCANNING.compareAndSet(false, true)) return;
        DIRECT_WEATHER_EXECUTOR.execute(() -> {
            PhotoLocationCache cache = null;
            DeviceLibrary library = null;
            try {
                PhotoWeatherStore weather = PhotoWeatherStore.get(app);
                if (!weather.enabled() || !PhotoWidgetProvider.hasRequiredPermissions(app)) return;
                synchronized (LOCK) {
                    write(app, "weather", "preparing", 0, 0, 0);
                }
                cache = new PhotoLocationCache(app);
                library = new DeviceLibrary(app, cache);
                PhotoTimeZones zones = new PhotoTimeZones(app);
                LinkedHashMap<String, PhotoWeatherStore.Request> targets = new LinkedHashMap<>();
                LinkedHashMap<String, Integer> counts = new LinkedHashMap<>();
                int[] photoTotal = new int[1];
                library.backfillPositions(
                        () -> weather.enabled() && PhotoWidgetProvider.hasRequiredPermissions(app),
                        new DeviceLibrary.BackfillVisitor() {
                            @Override public void photo(double lat, double lng, long time, boolean captured, String uri, String token) {
                                if (!captured || time <= 0) return;
                                ZoneId zone = zones.at(lat, lng);
                                if (zone == null) return;
                                LocalDate date = Instant.ofEpochMilli(time).atZone(zone).toLocalDate();
                                if (date.getYear() < 1940 || date.isAfter(LocalDate.now(zone))) return;
                                PhotoWeatherStore.Request req = new PhotoWeatherStore.Request(
                                        (int) Math.round(lat * 10), (int) Math.round(lng * 10),
                                        zone.getId(), date.toString(), uri, time, token);
                                PhotoWeatherStore.Request existing = targets.get(req.key());
                                boolean newIsImage = token != null && (token.startsWith("g:") || token.startsWith("m:"));
                                boolean existingIsVideo = existing != null && existing.changeToken != null
                                        && (existing.changeToken.startsWith("vg:") || existing.changeToken.startsWith("vm:"));
                                if (existing == null || (existingIsVideo && newIsImage)) {
                                    targets.put(req.key(), req);
                                }
                                counts.merge(req.key(), 1, Integer::sum);
                                photoTotal[0]++;
                            }

                            @Override public void progress(int done, int total) { }
                        });
                if (!weather.enabled() || !PhotoWidgetProvider.hasRequiredPermissions(app)) return;
                weather.trackBackfill(counts);
                weather.setBackfillPaused(false);
                ArrayList<PhotoWeatherStore.Request> batch = new ArrayList<>(64);
                for (PhotoWeatherStore.Request req : targets.values()) {
                    if (!weather.enabled()) return;
                    batch.add(req);
                    if (batch.size() == 64) {
                        weather.request(batch, false, false);
                        batch.clear();
                    }
                }
                if (!batch.isEmpty()) weather.request(batch, false, false);
                synchronized (LOCK) {
                    write(app, "weather", "running", 0, photoTotal[0], 0);
                }
                weather.resume();
            } catch (Exception ignored) {
            } finally {
                if (library != null) library.retire();
                if (cache != null) cache.shutdown();
                DIRECT_WEATHER_SCANNING.set(false);
            }
        });
    }

    static boolean schedule(Context context) {
        if (!PhotoWidgetProvider.hasRequiredPermissions(context)) return false;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return false;
        synchronized (LOCK) {
            for (int job : JOBS) if (scheduler.getPendingJob(job) != null) return true;
            SharedPreferences state = preferences(context);
            long batch = Math.max(System.currentTimeMillis(), state.getLong("batch", 0) + 1);
            String revision = PhotoBackfillCheckpoint.libraryRevision(context);
            boolean address = addressAllowed(context);
            PhotoWeatherStore weather = PhotoWeatherStore.get(context);
            boolean sameLibrary = revision != null && revision.equals(state.getString("preparedLibrary", ""));
            boolean weatherPending = sameLibrary && weather.enabled() && pendingWork(state.getString("weather", ""))
                    && weather.backfillProgress().optLong("remaining") > 0L;
            if (sameLibrary
                    && (state.getBoolean("paused", false) || weatherPending
                    || pendingWork(state.getString("route", "")) || pendingWork(state.getString("address", "")))
                    && (!address || !"disabled".equals(state.getString("address", "")))
                    && (!weather.enabled() || !"disabled".equals(state.getString("weather", "")))) {
                state.edit().putLong("batch", batch).putBoolean("paused", false).apply();
                if (weather.enabled()) {
                    stage(context, "weather", "running");
                    weather.setBackfillPaused(false);
                }
                if (address) resumeJob(context, scheduler, AREAS, batch, "address");
                resumeJob(context, scheduler, ROUTES, batch, "route");
                stage(context, "scan", "done");
                return true;
            }
            state.edit().putLong("batch", batch).putBoolean("paused", false).remove("preparedLibrary").remove("missingTiles").apply();
            queuedAreas = null;
            queuedRoutes = null;
            write(context, "scan", "queued", 0, 0, 0);
            write(context, "weather", weather.enabled() ? "preparing" : "disabled", 0, 0, 0);
            write(context, "address", address ? "preparing" : "disabled", 0, 0, 0);
            write(context, "route", "preparing", 0, 0, 0);
            if (schedule(context, scheduler, SCAN, batch)) return true;
            finishScanError(context);
            return false;
        }
    }

    private static boolean pendingWork(String state) {
        return "queued".equals(state) || "running".equals(state) || "network".equals(state)
                || "battery".equals(state) || "paused".equals(state) || "error".equals(state);
    }

    private static void resumeJob(Context context, JobScheduler scheduler, int id, long batch, String task) {
        if (!pendingWork(preferences(context).getString(task, ""))) return;
        stage(context, task, "queued");
        if (!schedule(context, scheduler, id, batch)) stage(context, task, "error");
    }

    static boolean scheduleRoutes(Context context) {
        if (!PhotoWidgetProvider.hasRequiredPermissions(context)) return false;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return false;
        synchronized (LOCK) {
            if (scheduler.getPendingJob(SCAN) != null || scheduler.getPendingJob(ROUTES) != null
                    || scheduler.getPendingJob(ROUTES_NEXT) != null) return true;
            SharedPreferences state = preferences(context);
            long batch = state.getLong("batch", 0);
            if (batch == 0) batch = System.currentTimeMillis();
            state.edit().putLong("batch", batch).apply();
            String revision = PhotoBackfillCheckpoint.libraryRevision(context);
            if (revision != null && PhotoBackfillCheckpoint.exists(context, "route")
                    && pendingWork(state.getString("route", ""))) stage(context, "route", "queued");
            else {
                queuedRoutes = null;
                state.edit().remove("missingTiles").apply();
                PhotoBackfillCheckpoint.clear(context, "route");
                write(context, "route", "queued", 0, 0, 0);
            }
            if (schedule(context, scheduler, ROUTES, batch)) return true;
            stage(context, "route", "error");
            return false;
        }
    }

    private static boolean schedule(Context context, JobScheduler scheduler, int job, long batch) {
        if (scheduler == null) return false;
        PersistableBundle extras = new PersistableBundle();
        extras.putLong("batch", batch);
        if (isAddress(job)) extras.putLong("addressEpoch", preferences(context).getLong("addressEpoch", 0));
        JobInfo.Builder request = new JobInfo.Builder(job, new ComponentName(context, PhotoBackfillJobService.class))
                .setExtras(extras)
                .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_LINEAR);
        if (isAddress(job)) request.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        return scheduler.schedule(request.build()) == JobScheduler.RESULT_SUCCESS;
    }

    static void pause(Context context) {
        synchronized (LOCK) {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            SharedPreferences state = preferences(context);
            state.edit().putBoolean("paused", true).putLong("batch", state.getLong("batch", 0) + 1).apply();
            for (int job : JOBS) scheduler.cancel(job);
            for (String key : new String[]{"scan", "weather", "address", "route"}) {
                String phase = state.getString(key, "idle");
                if (pendingWork(phase) || "preparing".equals(phase)) stage(context, key, "paused");
            }
            PhotoWeatherStore.get(context).setBackfillPaused(true);
        }
    }

    static void cancel(Context context, boolean areasOnly) {
        synchronized (LOCK) {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            queuedAreas = null;
            SharedPreferences state = preferences(context);
            state.edit().putLong("addressEpoch", state.getLong("addressEpoch", 0) + 1).apply();
            scheduler.cancel(AREAS);
            scheduler.cancel(AREAS_NEXT);
            PhotoBackfillCheckpoint.clear(context, "address");
            stage(context, "address", "idle");
            if (areasOnly) return;
            state.edit().putLong("batch", state.getLong("batch", 0) + 1)
                    .remove("paused").remove("preparedLibrary").apply();
            queuedRoutes = null;
            PhotoBackfillCheckpoint.clear(context, "route");
            scheduler.cancel(SCAN);
            scheduler.cancel(ROUTES);
            scheduler.cancel(ROUTES_NEXT);
            PhotoWeatherStore.get(context).cancelBackfill();
            stage(context, "scan", "idle");
            stage(context, "weather", "idle");
            stage(context, "route", "idle");
        }
    }

    static JSONObject status(Context context) throws Exception {
        PhotoWeatherStore weather = PhotoWeatherStore.get(context);
        JSONObject scan = row(context, "scan"), weatherRow = row(context, "weather");
        if (!weather.enabled()) weatherRow.put("state", "disabled");
        else if ("running".equals(weatherRow.optString("state")) || "paused".equals(weatherRow.optString("state")))
            weatherRow = weather.backfillProgress();
        JSONObject addresses = row(context, "address");
        if (!addressAllowed(context)) addresses.put("state", "disabled");
        JSONObject routes = row(context, "route");
        String tiles = preferences(context).getString("missingTiles", "[]");
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        boolean hasScan = scheduler != null && scheduler.getPendingJob(SCAN) != null;
        boolean hasAddress = scheduled(scheduler, AREAS, AREAS_NEXT);
        boolean hasRoute = scheduled(scheduler, ROUTES, ROUTES_NEXT);
        boolean interrupted = markInterrupted(scan, hasScan) | markInterrupted(addresses, hasScan || hasAddress)
                | markInterrupted(routes, hasScan || hasRoute);
        interrupted = interrupted || "interrupted".equals(weatherRow.optString("state"));
        if ("queued".equals(addresses.optString("state")) && !weather.networkAvailable()) addresses.put("state", "network");
        return new JSONObject().put("scan", scan).put("weather", weatherRow).put("address", addresses)
                .put("canResume", preferences(context).getBoolean("paused", false) || interrupted)
                .put("route", routes.put("missingTiles", new JSONArray(tiles)));
    }

    private static boolean scheduled(JobScheduler scheduler, int current, int next) {
        return scheduler != null && (scheduler.getPendingJob(current) != null || scheduler.getPendingJob(next) != null);
    }

    private static boolean markInterrupted(JSONObject row, boolean scheduled) throws Exception {
        String state = row.optString("state");
        if (!scheduled && ("preparing".equals(state) || "queued".equals(state) || "running".equals(state)
                || "network".equals(state) || "battery".equals(state))) {
            row.put("state", "interrupted");
            return true;
        }
        return false;
    }

    private static boolean isAddress(int id) { return id == AREAS || id == AREAS_NEXT; }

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
                && (!isAddress(parameters.getJobId()) || addressAllowed(this) && parameters.getExtras().getLong("addressEpoch")
                        == preferences(this).getLong("addressEpoch", 0));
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
            else if (isAddress(parameters.getJobId())) more = fillAreas(parameters);
            else more = fillRoutes(parameters);
        } catch (Exception unavailable) {
            if (allowed(parameters)) fail(parameters);
        } finally {
            boolean continueWork = more;
            ui.post(() -> finish(parameters, continueWork));
        }
    }

    private void finish(JobParameters parameters, boolean continueWork) {
        synchronized (LOCK) {
            int id = parameters.getJobId();
            boolean stillAllowed = allowed(parameters);
            if (!active.remove(id, parameters)) return;
            jobFinished(parameters, false);
            if (!continueWork || !stillAllowed) return;
            // Voluntary work windows are successful. Use a fresh job rather than failure retry/backoff.
            int next = id == AREAS ? AREAS_NEXT : id == AREAS_NEXT ? AREAS : id == ROUTES ? ROUTES_NEXT : ROUTES;
            if (!schedule(this, getSystemService(JobScheduler.class), next, batch(parameters))) {
                stage(this, isAddress(id) ? "address" : "route", "error");
            }
        }
    }

    private void fail(JobParameters parameters) {
        synchronized (LOCK) {
            if (batch(parameters) != preferences(this).getLong("batch", 0)) return;
            if (parameters.getJobId() == SCAN) finishScanError(this);
            else stage(this, isAddress(parameters.getJobId()) ? "address" : "route", "error");
        }
    }

    private void report(JobParameters parameters, String key, String state, int done, int total, int skipped) {
        synchronized (LOCK) {
            if (allowed(parameters)) write(this, key, state, done, total, skipped);
        }
    }

    private void prepare(JobParameters parameters) throws Exception {
        PhotoWeatherStore weather = PhotoWeatherStore.get(this);
        String revision = PhotoBackfillCheckpoint.libraryRevision(this);
        Scan plan = scan(parameters, weather.enabled(), addressAllowed(this), true);
        if (!Objects.equals(revision, PhotoBackfillCheckpoint.libraryRevision(this))) revision = null;
        if (!allowed(parameters)) return;
        JobScheduler scheduler = getSystemService(JobScheduler.class);
        synchronized (LOCK) {
            if (!allowed(parameters)) return;
            stage(this, "scan", "done");
            if (addressAllowed(this)) {
                queuedAreas = plan.areas;
                saveAreaInputs(plan.areas, revision);
                saveProgress("address", plan.areas.total == 0 ? "done" : "queued", plan.areas, null);
                if (plan.areas.total > 0 && !schedule(this, scheduler, AREAS, batch(parameters))) stage(this, "address", "error");
            }
            queuedRoutes = plan.routes;
            saveRouteInputs(plan.routes, revision);
            saveProgress("route", plan.routes.total == 0 ? "done" : "queued", plan.routes, plan.routes);
            if (plan.routes.total > 0 && !schedule(this, scheduler, ROUTES, batch(parameters))) stage(this, "route", "error");
        }
        if (!weather.enabled()) {
            prepared(parameters, revision);
            return;
        }
        synchronized (LOCK) {
            if (!allowed(parameters)) return;
            weather.trackBackfill(plan.weatherCounts);
            weather.setBackfillPaused(false);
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
        weather.resume();
        prepared(parameters, revision);
    }

    private void prepared(JobParameters parameters, String revision) {
        synchronized (LOCK) {
            if (allowed(parameters) && revision != null) preferences(this).edit().putString("preparedLibrary", revision).apply();
        }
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
                    PhotoWeatherStore.Request existing = scan.weather.get(target.key());
                    boolean newIsImage = token != null && (token.startsWith("g:") || token.startsWith("m:"));
                    boolean existingIsVideo = existing != null && existing.changeToken != null
                            && (existing.changeToken.startsWith("vg:") || existing.changeToken.startsWith("vm:"));
                    if (existing == null || (existingIsVideo && newIsImage)) {
                        scan.weather.put(target.key(), target);
                    }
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
        String revision = PhotoBackfillCheckpoint.libraryRevision(this);
        if (plan == null) plan = loadAreas(revision);
        if (plan == null) {
            plan = scan(job, false, true, false).areas;
            synchronized (LOCK) {
                if (!allowed(job)) return false;
                saveAreaInputs(plan, Objects.equals(revision, PhotoBackfillCheckpoint.libraryRevision(this)) ? revision : null);
            }
        }
        synchronized (LOCK) { if (allowed(job)) queuedAreas = plan; }
        ArrayList<Area> work = new ArrayList<>(plan.groups.values());
        reportProgress(job, "address", "running", plan, null);
        long deadline = SystemClock.elapsedRealtime() + WORK_WINDOW_MS;
        PhotoAddressLookup lookup = new PhotoAddressLookup(getApplicationContext());
        try {
            while (plan.cursor < work.size()) {
                if (!allowed(job)) return false;
                if (SystemClock.elapsedRealtime() >= deadline) return saveAreas(job, plan);
                Area item = work.get(plan.cursor);
                String label = lookup.areaResult(item.lat, item.lng);
                boolean timedOut = false;
                if (label == null) {
                    CountDownLatch resolved = new CountDownLatch(1);
                    String[] result = new String[1];
                    ui.post(() -> lookup.lookupArea(item.lat, item.lng, () -> allowed(job), (value, error) -> {
                        result[0] = value;
                        resolved.countDown();
                    }));
                    timedOut = !resolved.await(12, TimeUnit.SECONDS);
                    label = result[0];
                }
                if (!allowed(job)) return false;
                plan.cursor++;
                if (label == null || label.isEmpty()) plan.skipped += item.photos;
                else plan.matched += item.photos;
                if (timedOut) return saveAreas(job, plan);
                if (plan.shouldReport()) reportProgress(job, "address", "running", plan, null);
            }
            reportProgress(job, "address", "done", plan, null);
            synchronized (LOCK) { if (allowed(job)) queuedAreas = null; }
            return false;
        } finally { ui.post(lookup::close); }
    }

    private boolean saveAreas(JobParameters job, AreaPlan plan) {
        synchronized (LOCK) {
            if (!allowed(job)) return false;
            queuedAreas = plan;
            saveProgress("address", "queued", plan, null);
            return true;
        }
    }

    private boolean fillRoutes(JobParameters job) throws Exception {
        RoutePlan plan;
        synchronized (LOCK) { plan = queuedRoutes; }
        String revision = PhotoBackfillCheckpoint.libraryRevision(this);
        if (plan == null) plan = loadRoutes(revision);
        if (plan == null) {
            plan = scan(job, false, false, true).routes;
            synchronized (LOCK) {
                if (!allowed(job)) return false;
                saveRouteInputs(plan, Objects.equals(revision, PhotoBackfillCheckpoint.libraryRevision(this)) ? revision : null);
            }
        }
        synchronized (LOCK) { if (allowed(job)) queuedRoutes = plan; }
        ArrayList<RoutePair> work = new ArrayList<>(plan.pairs.values());
        long deadline = SystemClock.elapsedRealtime() + WORK_WINDOW_MS;
        try (OfflineRoadNetwork roads = new OfflineRoadNetwork(this)) {
            OfflineRoadNetwork.WalkingBackfill matcher = roads.new WalkingBackfill();
            if (!matcher.revision.equals(plan.revision)) plan.reset(matcher.revision);
            reportProgress(job, "route", "running", plan, plan);
            while (plan.cursor < work.size()) {
                if (!allowed(job)) return false;
                if (SystemClock.elapsedRealtime() >= deadline) return saveRoutes(job, plan, true);
                RoutePair pair = work.get(plan.cursor);
                String status = matcher.match(pair.from, pair.to, plan.missingTiles, () -> allowed(job));
                if ("interrupted".equals(status)) return saveRoutes(job, plan, true);
                plan.cursor++;
                if ("ready".equals(status)) plan.matched += pair.photos;
                else if (!"missing".equals(status)) plan.skipped += pair.photos;
                if (plan.shouldReport()) reportProgress(job, "route", "running", plan, plan);
            }
            return saveRoutes(job, plan, false);
        }
    }

    private boolean saveRoutes(JobParameters job, RoutePlan plan, boolean willResume) {
        synchronized (LOCK) {
            if (!allowed(job)) return false;
            queuedRoutes = willResume ? plan : null;
            String state = willResume ? "queued" : plan.missingTiles.isEmpty() ? "done" : "missing";
            saveProgress("route", state, plan, plan);
            return willResume;
        }
    }

    private void reportProgress(JobParameters job, String key, String state, Progress plan, RoutePlan routes) {
        synchronized (LOCK) {
            if (allowed(job)) saveProgress(key, state, plan, routes);
        }
    }

    private void saveProgress(String key, String state, Progress plan, RoutePlan routes) {
        SharedPreferences.Editor edit = preferences(this).edit().putString(key, state)
                .putString(key + "Plan", plan.token).putInt(key + "Cursor", plan.cursor)
                .putInt(key + "Total", plan.total).putInt(key + "Done", plan.matched).putInt(key + "Skipped", plan.skipped);
        if (routes != null) edit.putString("routeRevision", routes.revision)
                .putString("missingTiles", new JSONArray(routes.missingTiles).toString());
        edit.apply();
    }

    private void restoreProgress(String key, String token, int length, Progress plan) {
        plan.token = token;
        SharedPreferences values = preferences(this);
        if (!token.equals(values.getString(key + "Plan", ""))) return;
        plan.cursor = Math.max(0, Math.min(length, values.getInt(key + "Cursor", 0)));
        plan.matched = values.getInt(key + "Done", 0);
        plan.skipped = values.getInt(key + "Skipped", 0);
    }

    private void saveAreaInputs(AreaPlan plan, String revision) throws Exception {
        if (revision == null) { PhotoBackfillCheckpoint.clear(this, "address"); return; }
        JSONArray items = new JSONArray();
        for (Area group : plan.groups.values()) items.put(new JSONArray().put(group.lat).put(group.lng).put(group.photos));
        PhotoBackfillCheckpoint.write(this, "address", revision, plan.token, items);
    }

    private AreaPlan loadAreas(String revision) {
        JSONObject input = PhotoBackfillCheckpoint.read(this, "address", revision);
        if (input == null) return null;
        try {
            AreaPlan plan = new AreaPlan();
            JSONArray values = input.getJSONArray("items");
            for (int i = 0; i < values.length(); i++) {
                JSONArray value = values.getJSONArray(i);
                Area area = new Area(value.getDouble(0), value.getDouble(1));
                area.photos = value.getInt(2);
                plan.groups.put(PhotoAddressLookup.areaKey(area.lat, area.lng), area);
                plan.total += area.photos;
            }
            restoreProgress("address", input.getString("token"), plan.groups.size(), plan);
            return plan;
        } catch (Exception incomplete) { return null; }
    }

    private void saveRouteInputs(RoutePlan plan, String revision) throws Exception {
        if (revision == null) { PhotoBackfillCheckpoint.clear(this, "route"); return; }
        JSONArray items = new JSONArray();
        for (RoutePair pair : plan.pairs.values()) items.put(new JSONArray().put(pair.from[0]).put(pair.from[1])
                .put(pair.to[0]).put(pair.to[1]).put(pair.photos));
        PhotoBackfillCheckpoint.write(this, "route", revision, plan.token, items);
    }

    private RoutePlan loadRoutes(String revision) {
        JSONObject input = PhotoBackfillCheckpoint.read(this, "route", revision);
        if (input == null) return null;
        try {
            RoutePlan plan = new RoutePlan();
            JSONArray values = input.getJSONArray("items");
            for (int i = 0; i < values.length(); i++) {
                JSONArray value = values.getJSONArray(i);
                double[] from = {value.getDouble(0), value.getDouble(1)}, to = {value.getDouble(2), value.getDouble(3)};
                RoutePair pair = new RoutePair(from, to);
                pair.photos = value.getInt(4);
                plan.pairs.put(Integer.toString(i), pair);
                plan.total += pair.photos;
            }
            restoreProgress("route", input.getString("token"), plan.pairs.size(), plan);
            SharedPreferences valuesState = preferences(this);
            if (plan.token.equals(valuesState.getString("routePlan", ""))) {
                plan.revision = valuesState.getString("routeRevision", null);
                JSONArray missing = new JSONArray(valuesState.getString("missingTiles", "[]"));
                for (int i = 0; i < missing.length(); i++) plan.missingTiles.add(missing.getString(i));
            }
            return plan;
        } catch (Exception incomplete) { return null; }
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        synchronized (LOCK) {
            boolean canResume = allowed(parameters);
            if (!active.remove(parameters.getJobId(), parameters) || !canResume) return false;
            String state = "queued";
            if (Build.VERSION.SDK_INT >= 31) {
                int reason = parameters.getStopReason();
                if (reason == JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY) state = "network";
                else if (reason == JobParameters.STOP_REASON_CONSTRAINT_BATTERY_NOT_LOW) state = "battery";
            }
            int id = parameters.getJobId();
            stage(this, id == SCAN ? "scan" : isAddress(id) ? "address" : "route", state);
            return true;
        }
    }

    @Override public void onDestroy() {
        active.clear();
        worker.shutdownNow();
        super.onDestroy();
    }

    private static class Progress {
        int total, matched, skipped, cursor;
        String token = UUID.randomUUID().toString();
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
        RoutePair(double[] from, double[] to) { this.from = from; this.to = to; }
    }

    private static final class RoutePlan extends Progress {
        final Map<String, RoutePair> pairs = new LinkedHashMap<>();
        final Set<String> missingTiles = new LinkedHashSet<>();
        String revision;
        void reset(String current) {
            revision = current;
            cursor = 0;
            matched = 0;
            skipped = 0;
            missingTiles.clear();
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
