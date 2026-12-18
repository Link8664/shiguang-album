package cn.shiguang.album;

import android.Manifest;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONObject;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Scans authorized originals off the UI thread, then queues one request per area and local day. */
public final class PhotoBackfillJobService extends JobService {
    private static final int SCAN = 491701, AREAS = 491702;
    private static final String PREFS = "photo-backfill";
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<Integer, JobParameters> active = new ConcurrentHashMap<>();

    static boolean schedule(Context context) {
        if (!authorized(context)) return false;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return false;
        if (scheduler.getPendingJob(SCAN) != null) return true;
        return schedule(context, SCAN);
    }

    private static boolean schedule(Context context, int job) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return false;
        JobInfo.Builder request = new JobInfo.Builder(job, new ComponentName(context, PhotoBackfillJobService.class))
                .setRequiresBatteryNotLow(true);
        if (job == AREAS) request.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        if (scheduler.schedule(request.build()) != JobScheduler.RESULT_SUCCESS) return false;
        if (job == SCAN) status(context, "queued", 0, 0, 0);
        return true;
    }

    static void cancel(Context context, boolean areasOnly) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null) return;
        scheduler.cancel(AREAS);
        if (areasOnly) finishAddressStatus(context);
        else { scheduler.cancel(SCAN); status(context, "idle", 0, 0, 0); }
    }

    private static void finishAddressStatus(Context context) {
        SharedPreferences state = preferences(context);
        String stage = state.getString("state", "idle");
        if ("address-queued".equals(stage) || "addresses".equals(stage)) state.edit().putString("state", "done").apply();
    }

    static JSONObject status(Context context) throws Exception {
        SharedPreferences state = preferences(context);
        return new JSONObject().put("state", state.getString("state", "idle"))
                .put("done", state.getInt("done", 0)).put("total", state.getInt("total", 0))
                .put("weatherGroups", state.getInt("weatherGroups", 0));
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private static void status(Context context, String state, int done, int total, int groups) {
        preferences(context).edit().putString("state", state).putInt("done", done).putInt("total", total)
                .putInt("weatherGroups", groups).apply();
    }

    private static boolean authorized(Context app) {
        if (!permitted(app, Manifest.permission.ACCESS_MEDIA_LOCATION)) return false;
        if (Build.VERSION.SDK_INT < 33) return permitted(app, Manifest.permission.READ_EXTERNAL_STORAGE);
        return permitted(app, Manifest.permission.READ_MEDIA_IMAGES) || Build.VERSION.SDK_INT >= 34
                && permitted(app, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
    }

    private static boolean permitted(Context app, String permission) {
        return app.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean allowed(JobParameters parameters) {
        return active.get(parameters.getJobId()) == parameters && authorized(this)
                && (parameters.getJobId() != AREAS || addressAllowed(this));
    }

    private static boolean addressAllowed(Context context) {
        return MainActivity.hasAddressConsent(context) && PhotoAddressLookup.available();
    }

    @Override public boolean onStartJob(JobParameters parameters) {
        if (!authorized(this)) { status(this, "error", 0, 0, 0); return false; }
        if (parameters.getJobId() == AREAS && !addressAllowed(this)) { finishAddressStatus(this); return false; }
        active.put(parameters.getJobId(), parameters);
        worker.execute(() -> run(parameters));
        return true;
    }

    private void run(JobParameters parameters) {
        boolean areasOnly = parameters.getJobId() == AREAS;
        boolean more = false;
        PhotoLocationCache cache = new PhotoLocationCache(getApplicationContext());
        DeviceLibrary library = new DeviceLibrary(getApplicationContext(), cache);
        try {
            if (!allowed(parameters)) return;
            if (areasOnly) more = fillAreas(parameters, library);
            else fillLocationsAndWeather(parameters, library);
        } catch (Exception failure) {
            if (allowed(parameters)) status(this, "error", 0, 0, 0);
        } finally {
            library.retire();
            cache.shutdown();
            if (active.remove(parameters.getJobId(), parameters)) jobFinished(parameters, more);
        }
    }

    private void fillLocationsAndWeather(JobParameters parameters, DeviceLibrary library) throws Exception {
        PhotoWeatherStore weather = PhotoWeatherStore.get(this);
        PhotoTimeZones zones = weather.enabled() ? new PhotoTimeZones(this) : null;
        Map<String, PhotoWeatherStore.Request> requests = new LinkedHashMap<>();
        final int[] scanned = new int[2];
        library.backfillPositions(() -> allowed(parameters), new DeviceLibrary.BackfillVisitor() {
            @Override public void photo(double lat, double lng, long time, String uri, String changeToken) {
                if (zones == null || time <= 0) return;
                ZoneId zone = zones.at(lat, lng);
                if (zone == null) return;
                LocalDate date = Instant.ofEpochMilli(time).atZone(zone).toLocalDate();
                if (date.getYear() < 1940 || date.isAfter(LocalDate.now(zone))) return;
                PhotoWeatherStore.Request target = new PhotoWeatherStore.Request((int) Math.round(lat * 10),
                        (int) Math.round(lng * 10), zone.getId(), date.toString(), uri, time, changeToken);
                requests.putIfAbsent(target.key(), target);
            }

            @Override public void progress(int done, int total) {
                scanned[0] = done;
                scanned[1] = total;
                if (allowed(parameters)) status(PhotoBackfillJobService.this, "scanning", done, total, requests.size());
            }
        });
        int queued = 0;
        ArrayList<PhotoWeatherStore.Request> batch = new ArrayList<>(64);
        for (PhotoWeatherStore.Request request : requests.values()) {
            if (!allowed(parameters) || !weather.enabled()) break;
            batch.add(request);
            if (batch.size() == 64) {
                weather.request(batch, false, false);
                queued += batch.size();
                batch.clear();
            }
        }
        if (!batch.isEmpty() && allowed(parameters) && weather.enabled()) {
            weather.request(batch, false, false);
            queued += batch.size();
        }
        if (allowed(parameters)) {
            boolean scheduled = addressAllowed(this) && schedule(this, AREAS);
            status(this, scheduled ? "address-queued" : "done", scanned[0], scanned[1], queued);
        }
    }

    private boolean fillAreas(JobParameters parameters, DeviceLibrary library) throws Exception {
        Map<String, double[]> groups = new LinkedHashMap<>();
        library.backfillPositions(() -> allowed(parameters), new DeviceLibrary.BackfillVisitor() {
            @Override public void photo(double lat, double lng, long time, String uri, String changeToken) {
                double centerLat = Math.round(lat * 1000) / 1000d;
                double centerLng = Math.round(lng * 1000) / 1000d;
                groups.putIfAbsent(PhotoAddressLookup.areaKey(centerLat, centerLng), new double[]{centerLat, centerLng});
            }

            @Override public void progress(int done, int total) { }
        });
        int weatherGroups = preferences(this).getInt("weatherGroups", 0);
        int confirmed = 0;
        long deadline = SystemClock.elapsedRealtime() + 180_000L;
        PhotoAddressLookup lookup = new PhotoAddressLookup(getApplicationContext());
        try {
            for (double[] point : groups.values()) {
                if (!allowed(parameters)) return false;
                if (!lookup.areaProcessed(point[0], point[1])) {
                    if (SystemClock.elapsedRealtime() >= deadline) return true;
                    CountDownLatch resolved = new CountDownLatch(1);
                    ui.post(() -> lookup.lookupArea(point[0], point[1], () -> allowed(parameters), (label, error) -> resolved.countDown()));
                    if (!resolved.await(12, TimeUnit.SECONDS)) return true;
                }
                if (++confirmed % 8 == 0 && allowed(parameters)) status(this, "addresses", confirmed, groups.size(), weatherGroups);
            }
            if (allowed(parameters)) status(this, "done", confirmed, groups.size(), weatherGroups);
            return false;
        } finally { ui.post(lookup::close); }
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        return active.remove(parameters.getJobId(), parameters);
    }

    @Override public void onDestroy() {
        active.clear();
        worker.shutdownNow();
        super.onDestroy();
    }
}
