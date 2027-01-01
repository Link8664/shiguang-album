package cn.shiguang.album;

import android.Manifest;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.MediaStore;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import javax.net.ssl.SSLException;

/** Private, opt-in historical weather cache. No photo identity is sent to the provider. */
final class PhotoWeatherStore extends SQLiteOpenHelper {
    static final int JOB_ID = 0x53475731;

    private static final String DATABASE = "photo-weather.db";
    private static final int VERSION = 3;
    private static final String PREFS = "photo-weather";
    private static final String PREF_ENABLED = "enabled";
    private static final String PREF_BACKFILL_PAUSED = "backfill-paused";
    private static final String PREF_PROVIDER_RETRY = "provider-retry-at";
    private static final String ARCHIVE = "https://archive-api.open-meteo.com/v1/archive";
    private static final String FORECAST = "https://api.open-meteo.com/v1/forecast";
    private static final long FORECAST_TTL_MS = 6L * 60L * 60L * 1000L;
    private static final long RETRY_BASE_MS = 60_000L;
    private static final long RETRY_MAX_MS = 6L * 60L * 60L * 1000L;
    private static final int MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
    private static final long BACKGROUND_WORK_MS = 120_000L;
    private static final int LOG_LIMIT = 80;
    private static final DateTimeFormatter LOG_TIME = DateTimeFormatter.ofPattern("MM-dd HH:mm:ss", Locale.ROOT);

    private static volatile PhotoWeatherStore instance;

    private final Context context;
    private final SharedPreferences preferences;
    private final File databaseFile;
    private final Object databaseLock = new Object();
    private final Object lifecycleLock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable foregroundWake = new Runnable() {
        @Override public void run() { triggerWorker(); }
    };
    private final ExecutorService worker;
    private volatile long generation;
    private volatile HttpURLConnection activeConnection;
    private volatile WeatherAttempt activeRequest;
    private boolean workerScheduled;
    private long scheduledForEpochMs;
    private long activeDrainToken;
    private boolean activeDrainForeground;
    private boolean foregroundVisible;
    private long nextDrainToken;
    private long nextJobRunToken;
    private long backgroundRescheduleDrainToken;
    private final List<JobRun> jobRuns = new ArrayList<JobRun>();

    static PhotoWeatherStore get(Context context) {
        PhotoWeatherStore current = instance;
        if (current != null) return current;
        synchronized (PhotoWeatherStore.class) {
            current = instance;
            if (current == null) {
                Context app = context.getApplicationContext();
                current = new PhotoWeatherStore(app == null ? context : app);
                instance = current;
            }
        }
        return current;
    }

    private PhotoWeatherStore(Context context) {
        super(context, DATABASE, null, VERSION);
        this.context = context;
        preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        databaseFile = context.getDatabasePath(DATABASE);
        worker = Executors.newSingleThreadExecutor(new ThreadFactory() {
            @Override public Thread newThread(Runnable runnable) {
                Thread thread = new Thread(runnable, "photo-weather-worker");
                thread.setDaemon(true);
                return thread;
            }
        });
        try {
            setWriteAheadLoggingEnabled(true);
        } catch (RuntimeException ignored) {
            // The cache remains usable with the platform's default journal mode.
        }
    }

    @Override public void onCreate(SQLiteDatabase database) {
        database.execSQL("CREATE TABLE weather ("
                + "cache_key TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL, "
                + "fetched_at INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL DEFAULT 0, "
                + "retry_at INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0)");
        database.execSQL("CREATE TABLE queue ("
                + "cache_key TEXT PRIMARY KEY, lat_cell INTEGER NOT NULL, lng_cell INTEGER NOT NULL, "
                + "zone TEXT NOT NULL, local_date TEXT NOT NULL, photo_uri TEXT NOT NULL, "
                + "captured_at INTEGER NOT NULL, change_token TEXT NOT NULL, urgent INTEGER NOT NULL, "
                + "created_at INTEGER NOT NULL)");
        database.execSQL("CREATE INDEX queue_ready ON queue(urgent DESC, created_at)");
        createBackfillTable(database);
        createLogTable(database);
    }

    @Override public void onUpgrade(SQLiteDatabase database, int oldVersion, int newVersion) {
        if (oldVersion < 2) createBackfillTable(database);
        if (oldVersion < 3) createLogTable(database);
    }

    private static void createBackfillTable(SQLiteDatabase database) {
        database.execSQL("CREATE TABLE weather_backfill (cache_key TEXT PRIMARY KEY,"
                + "photo_count INTEGER NOT NULL, new_request INTEGER NOT NULL)");
    }

    private static void createLogTable(SQLiteDatabase database) {
        database.execSQL("CREATE TABLE weather_log (id INTEGER PRIMARY KEY,"
                + "time INTEGER NOT NULL, message TEXT NOT NULL)");
    }

    boolean enabled() {
        return preferences.getBoolean(PREF_ENABLED, false);
    }

    void setEnabled(boolean enabled) {
        if (!enabled) {
            preferences.edit().putBoolean(PREF_ENABLED, false).apply();
            mainHandler.removeCallbacks(foregroundWake);
            invalidateNetwork();
            cancelJob();
            synchronized (databaseLock) {
                getWritableDatabase().delete("queue", null, null);
            }
        } else {
            preferences.edit()
                    .putBoolean(PREF_ENABLED, true)
                    .remove(PREF_BACKFILL_PAUSED)
                    .remove(PREF_PROVIDER_RETRY)
                    .apply();
            resume();
        }
    }

    void retryAllFailed() {
        preferences.edit()
                .remove(PREF_BACKFILL_PAUSED)
                .remove(PREF_PROVIDER_RETRY)
                .apply();
        synchronized (databaseLock) {
            SQLiteDatabase database = getWritableDatabase();
            ContentValues reset = new ContentValues();
            reset.put("retry_at", 0L);
            reset.put("attempts", 0);
            database.update("weather", reset, "state!='ready'", null);
        }
        resume();
    }

    void permissionsChanged() {
        mainHandler.removeCallbacks(foregroundWake);
        invalidateNetwork();
        cancelJob();
        synchronized (databaseLock) {
            SQLiteDatabase database = getWritableDatabase();
            database.delete("queue", null, null);
            database.delete("weather_backfill", null, null);
        }
    }

    void foregroundStarted() {
        synchronized (lifecycleLock) { foregroundVisible = true; }
        resume();
    }

    void foregroundStopped() {
        mainHandler.removeCallbacks(foregroundWake);
        synchronized (lifecycleLock) {
            foregroundVisible = false;
            if (!activeDrainForeground || activeDrainToken == 0L) return;
            long drainToken = activeDrainToken;
            activeDrainForeground = false;
            activeDrainToken = 0L;
            backgroundRescheduleDrainToken = drainToken;
            generation++;
            HttpURLConnection connection = activeConnection;
            if (connection != null) connection.disconnect();
            activeConnection = null;
        }
    }

    void resume() {
        if (!enabled()) return;
        scheduleEarliestDue();
    }

    void clear() {
        preferences.edit()
                .remove(PREF_BACKFILL_PAUSED)
                .remove(PREF_PROVIDER_RETRY)
                .apply();
        mainHandler.removeCallbacks(foregroundWake);
        invalidateNetwork();
        cancelJob();
        synchronized (databaseLock) {
            SQLiteDatabase database = getWritableDatabase();
            database.beginTransaction();
            try {
                database.delete("queue", null, null);
                database.delete("weather", null, null);
                database.delete("weather_backfill", null, null);
                database.delete("weather_log", null, null);
                database.setTransactionSuccessful();
            } finally {
                database.endTransaction();
            }
        }
    }

    void trackBackfill(Map<String, Integer> weights) {
        synchronized (databaseLock) {
            SQLiteDatabase database = getWritableDatabase();
            database.beginTransaction();
            try {
                database.delete("weather_backfill", null, null);
                try (android.database.sqlite.SQLiteStatement insert = database.compileStatement(
                        "INSERT INTO weather_backfill(cache_key,photo_count,new_request)"
                                + " VALUES(?,?,CASE WHEN EXISTS(SELECT 1 FROM queue WHERE cache_key=?) THEN 0 ELSE 1 END)")) {
                    for (Map.Entry<String, Integer> entry : weights.entrySet()) {
                        insert.bindString(1, entry.getKey());
                        insert.bindLong(2, entry.getValue());
                        insert.bindString(3, entry.getKey());
                        insert.executeInsert();
                    }
                }
                database.setTransactionSuccessful();
            } finally {
                database.endTransaction();
            }
        }
        recordDiagnostic("补全计划 · " + weights.size() + " 个地点／日期分组");
    }

    void cancelBackfill() {
        preferences.edit().remove(PREF_BACKFILL_PAUSED).apply();
        synchronized (databaseLock) {
            SQLiteDatabase database = getWritableDatabase();
            database.delete("queue", "urgent=0 AND cache_key IN (SELECT cache_key FROM weather_backfill WHERE new_request=1)", null);
        }
    }

    void setBackfillPaused(boolean paused) {
        boolean changed = paused != preferences.getBoolean(PREF_BACKFILL_PAUSED, false);
        preferences.edit().putBoolean(PREF_BACKFILL_PAUSED, paused).apply();
        if (changed) recordDiagnostic(paused ? "已暂停天气补全" : "已继续天气补全");
        if (!paused) resume();
    }

    JSONObject backfillProgress() {
        JSONObject result = new JSONObject();
        long total = 0, ready = 0, failed = 0, firstRetry = 0;
        synchronized (databaseLock) {
            try (Cursor cursor = getReadableDatabase().rawQuery(
                    "SELECT COALESCE(SUM(t.photo_count),0),"
                    + " COALESCE(SUM(CASE WHEN w.state='ready' THEN t.photo_count ELSE 0 END),0),"
                    + " COALESCE(SUM(CASE WHEN COALESCE(w.state,'')!='ready' AND q.cache_key IS NULL THEN t.photo_count ELSE 0 END),0),"
                    + " COALESCE(MIN(CASE WHEN COALESCE(w.state,'')!='ready' AND q.cache_key IS NOT NULL THEN COALESCE(w.retry_at,0) END),0)"
                    + " FROM weather_backfill t LEFT JOIN weather w ON t.cache_key=w.cache_key"
                    + " LEFT JOIN queue q ON t.cache_key=q.cache_key", null)) {
                if (cursor.moveToFirst()) {
                    total = cursor.getLong(0); ready = cursor.getLong(1); failed = cursor.getLong(2); firstRetry = cursor.getLong(3);
                }
            }
        }
        put(result, "total", total);
        put(result, "done", ready);
        put(result, "skipped", failed);
        long remaining = total - ready - failed;
        put(result, "remaining", remaining);
        long now = System.currentTimeMillis();
        long providerRetry = providerRetryAt();
        long retry = Math.max(firstRetry, providerRetry);
        String state;
        if (remaining == 0) state = "done";
        else if (preferences.getBoolean(PREF_BACKFILL_PAUSED, false)) state = "paused";
        else if (!networkAvailable()) state = "network";
        else if (retry > now) {
            state = providerRetry > now ? "rate_limit" : "retry";
            put(result, "retryAt", retry);
        } else {
            boolean running;
            synchronized (lifecycleLock) { running = activeDrainToken != 0L; }
            state = running ? "running" : scheduledState();
        }
        put(result, "state", state);
        return result;
    }

    private String scheduledState() {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler == null || scheduler.getPendingJob(JOB_ID) == null) return "interrupted";
        if (Build.VERSION.SDK_INT >= 36) {
            for (int reason : scheduler.getPendingJobReasons(JOB_ID)) {
                if (reason == JobScheduler.PENDING_JOB_REASON_CONSTRAINT_BATTERY_NOT_LOW) return "battery";
                if (reason == JobScheduler.PENDING_JOB_REASON_QUOTA
                        || reason == JobScheduler.PENDING_JOB_REASON_APP_STANDBY
                        || reason == JobScheduler.PENDING_JOB_REASON_BACKGROUND_RESTRICTION) return "system_wait";
            }
        }
        return "queued";
    }

    JSONObject diagnostics() {
        JSONArray entries = new JSONArray();
        synchronized (databaseLock) {
            try (Cursor cursor = getReadableDatabase().rawQuery(
                    "SELECT time,message FROM weather_log ORDER BY id DESC LIMIT " + LOG_LIMIT, null)) {
                while (cursor.moveToNext()) entries.put(new JSONArray()
                        .put(cursor.getLong(0)).put(cursor.getString(1)));
            }
        }
        JSONObject result = new JSONObject();
        put(result, "entries", entries);
        WeatherAttempt request = activeRequest;
        if (request != null) put(result, "requestMs", request.elapsedMs());
        return result;
    }

    private void recordDiagnostic(String message) {
        synchronized (databaseLock) {
            if (!enabled()) return;
            try {
                SQLiteDatabase database = getWritableDatabase();
                ContentValues values = new ContentValues();
                values.put("time", System.currentTimeMillis());
                values.put("message", message);
                database.beginTransactionNonExclusive();
                try {
                    long id = database.insertOrThrow("weather_log", null, values);
                    if (id > LOG_LIMIT) database.execSQL("DELETE FROM weather_log WHERE id<=?",
                            new Object[] {id - LOG_LIMIT});
                    database.setTransactionSuccessful();
                } finally {
                    database.endTransaction();
                }
            } catch (RuntimeException ignored) {
                // Diagnostics must not prevent the weather queue from running.
            }
        }
    }

    JSONObject status() {
        long ready = 0L;
        long pending = 0L;
        long failed = 0L;
        synchronized (databaseLock) {
            SQLiteDatabase database = getReadableDatabase();
            try (Cursor cursor = database.rawQuery(
                    "SELECT "
                            + "COALESCE(SUM(CASE WHEN state='ready' THEN 1 ELSE 0 END),0),"
                            + "COALESCE(SUM(CASE WHEN state='error' OR state='unavailable' THEN 1 ELSE 0 END),0) "
                            + "FROM weather", null)) {
                if (cursor.moveToFirst()) {
                    ready = cursor.getLong(0);
                    failed = cursor.getLong(1);
                }
            }
            try (Cursor cursor = database.rawQuery(
                    "SELECT COUNT(*) FROM queue q LEFT JOIN weather w ON w.cache_key=q.cache_key "
                            + "WHERE COALESCE(w.state,'pending')!='ready'", null)) {
                if (cursor.moveToFirst()) pending = cursor.getLong(0);
            }
        }
        JSONObject result = new JSONObject();
        put(result, "ready", ready);
        put(result, "pending", pending);
        put(result, "failed", failed);
        put(result, "bytes", databaseBytes());
        return result;
    }

    JSONArray request(List<Request> requests, boolean urgent, boolean cacheOnly) {
        JSONArray result = new JSONArray();
        if (requests == null) return result;
        long minimumDelay = Long.MAX_VALUE;
        for (Request request : requests) {
            if (!validRequest(request)) continue;
            JSONObject item;
            synchronized (databaseLock) {
                item = readResultLocked(request.key());
                String state = item.optString("status");
                boolean stale = item.optBoolean("stale", false);
                JSONObject weather = item.optJSONObject("weather");
                boolean provisional = weather != null && weather.optBoolean("provisional", false);
                boolean missingRepresentative = "ready".equals(state) && provisional
                        && !queueContainsLocked(request.key());
                boolean permanentlyUnavailable = item.optLong("retryAt", 0L) == Long.MAX_VALUE;
                if (!cacheOnly && enabled() && (!"ready".equals(state) || stale || missingRepresentative)
                        && !permanentlyUnavailable) {
                    enqueueLocked(request, urgent);
                    long retryAt = item.optLong("retryAt", 0L);
                    long delay = retryAt <= 0L ? 0L
                            : Math.max(0L, retryAt - System.currentTimeMillis());
                    minimumDelay = Math.min(minimumDelay, delay);
                    if (!"ready".equals(state) && !"error".equals(state)) {
                        item = stateItem(request.key(), "pending");
                    }
                } else if (!enabled() && "pending".equals(state)) {
                    item = stateItem(request.key(), "unavailable");
                }
            }
            result.put(item);
        }
        if (minimumDelay != Long.MAX_VALUE) {
            long delay = minimumDelay == 0L && !urgent ? 2_000L : minimumDelay;
            scheduleJob(delay);
        }
        return result;
    }

    JobRun runJob(final Runnable completion) {
        synchronized (lifecycleLock) {
            scheduledForEpochMs = 0L;
            if (!enabled()) return null;
            JobRun run = new JobRun(++nextJobRunToken, completion);
            if (workerScheduled && activeDrainToken != 0L) {
                run.drainToken = activeDrainToken;
                jobRuns.add(run);
                return run;
            }
            workerScheduled = true;
            activeDrainToken = ++nextDrainToken;
            activeDrainForeground = foregroundVisible;
            run.drainToken = activeDrainToken;
            run.owner = true;
            jobRuns.add(run);
            executeDrain(activeDrainToken);
            return run;
        }
    }

    void stopJob(JobRun run, int reason) {
        if (run == null) return;
        synchronized (lifecycleLock) {
            jobRuns.remove(run);
            if (run.owner && activeDrainToken == run.drainToken && !activeDrainForeground) {
                activeDrainToken = 0L;
                generation++;
                HttpURLConnection connection = activeConnection;
                if (connection != null) connection.disconnect();
                activeConnection = null;
            }
        }
        recordDiagnostic("安卓暂停后台天气任务 · " + jobStopReason(reason));
    }

    private static String jobStopReason(int reason) {
        switch (reason) {
            case JobParameters.STOP_REASON_CONSTRAINT_BATTERY_NOT_LOW: return "电量过低";
            case JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY: return "网络不可用";
            case JobParameters.STOP_REASON_APP_STANDBY:
            case JobParameters.STOP_REASON_QUOTA:
            case JobParameters.STOP_REASON_BACKGROUND_RESTRICTION: return "系统后台额度或限制";
            case JobParameters.STOP_REASON_TIMEOUT: return "达到系统运行时限";
            default: return reason >= 0 ? "系统原因 " + reason : "系统调度";
        }
    }

    private boolean triggerWorker() {
        if (!networkAvailable()) return false;
        synchronized (lifecycleLock) {
            if (!foregroundVisible || !enabled() || providerRetryAt() > System.currentTimeMillis()) return false;
            if (workerScheduled && activeDrainToken != 0L) {
                activeDrainForeground = true;
                return true;
            }
            workerScheduled = true;
            activeDrainToken = ++nextDrainToken;
            activeDrainForeground = true;
            executeDrain(activeDrainToken);
            return true;
        }
    }

    private void executeDrain(final long drainToken) {
        try {
            worker.execute(new Runnable() {
                @Override public void run() {
                    long retryDelay = 0L;
                    try {
                        drain(drainToken);
                    } catch (RuntimeException failure) {
                        retryDelay = RETRY_BASE_MS;
                        recordDiagnostic("天气队列执行异常 · 将重新调度");
                    } finally {
                        List<Runnable> completions = new ArrayList<Runnable>();
                        boolean scheduleNext = false;
                        synchronized (lifecycleLock) {
                            for (int index = jobRuns.size() - 1; index >= 0; index--) {
                                JobRun run = jobRuns.get(index);
                                if (run.drainToken == drainToken) {
                                    completions.add(run.completion);
                                    jobRuns.remove(index);
                                }
                            }
                            if (backgroundRescheduleDrainToken == drainToken) {
                                backgroundRescheduleDrainToken = 0L;
                                scheduleNext = activeDrainToken == 0L;
                            }
                            if (activeDrainToken == drainToken) {
                                scheduleNext = true;
                                activeDrainToken = 0L;
                                activeDrainForeground = false;
                                workerScheduled = false;
                            } else if (activeDrainToken == 0L) {
                                workerScheduled = false;
                            }
                        }
                        for (Runnable completion : completions) completion.run();
                        if (scheduleNext) scheduleEarliestDue(retryDelay);
                    }
                }
            });
        } catch (RuntimeException rejected) {
            recordDiagnostic("天气任务无法启动");
            List<Runnable> completions = new ArrayList<Runnable>();
            boolean rescheduleInBackground = false;
            synchronized (lifecycleLock) {
                for (int index = jobRuns.size() - 1; index >= 0; index--) {
                    JobRun run = jobRuns.get(index);
                    if (run.drainToken == drainToken) {
                        completions.add(run.completion);
                        jobRuns.remove(index);
                    }
                }
                if (backgroundRescheduleDrainToken == drainToken) {
                    backgroundRescheduleDrainToken = 0L;
                    rescheduleInBackground = activeDrainToken == 0L;
                }
                if (activeDrainToken == drainToken) {
                    activeDrainToken = 0L;
                    activeDrainForeground = false;
                    workerScheduled = false;
                } else if (activeDrainToken == 0L) {
                    workerScheduled = false;
                }
            }
            for (Runnable completion : completions) completion.run();
            if (rescheduleInBackground) scheduleEarliestDue();
        }
    }

    private void drain(long drainToken) {
        long deadline = SystemClock.elapsedRealtime() + BACKGROUND_WORK_MS;
        boolean foreground;
        synchronized (lifecycleLock) { foreground = activeDrainForeground; }
        recordDiagnostic(foreground ? "应用内天气队列启动" : "安卓后台天气队列启动");
        while (enabled() && networkAvailable() && providerRetryAt() <= System.currentTimeMillis()) {
            final long expectedGeneration = generation;
            if (!drainActive(drainToken, deadline)) break;
            QueueEntry entry = nextQueueEntry();
            if (entry == null) break;
            Verification verification = verifyRepresentative(entry);
            if (!enabled() || generation != expectedGeneration) continue;
            if (verification == Verification.DROP) {
                markUnavailable(entry, expectedGeneration);
                recordDiagnostic("照片不可读取或已变更 · 跳过此项");
                continue;
            }
            if (!representativeCurrent(entry, expectedGeneration)) continue;
            WeatherAttempt attempt = new WeatherAttempt();
            try {
                Weather weather = fetch(entry, expectedGeneration, attempt);
                String outcome = storeSuccess(entry, weather, expectedGeneration);
                if (outcome != null) recordDiagnostic(attempt.describe(outcome));
            } catch (PermanentWeatherException failure) {
                markPermanent(entry, expectedGeneration);
                recordDiagnostic(attempt.describe("服务不受理此项 · 已跳过"));
            } catch (RepresentativeUnavailableException failure) {
                markUnavailable(entry, expectedGeneration);
                recordDiagnostic(attempt.describe("照片不可读取或已变更 · 请求结束"));
            } catch (WeatherRateLimit failure) {
                long retryAt = Math.max(providerRetryAt(), failure.until);
                preferences.edit().putLong(PREF_PROVIDER_RETRY, retryAt).apply();
                recordDiagnostic(attempt.describe("服务限流 · " + retryNotice(retryAt)));
                break;
            } catch (IOException | JSONException | RuntimeException failure) {
                long retryAt = storeFailure(entry, expectedGeneration);
                if (retryAt > 0L) {
                    recordDiagnostic(attempt.describe(failureReason(failure, attempt.httpStatus) + " · " + retryNotice(retryAt)));
                }
            } finally {
                activeRequest = null;
                HttpURLConnection connection = activeConnection;
                if (connection != null) connection.disconnect();
                activeConnection = null;
            }
        }
    }

    private boolean drainActive(long drainToken, long deadline) {
        synchronized (lifecycleLock) {
            return activeDrainToken == drainToken && (activeDrainForeground || SystemClock.elapsedRealtime() < deadline);
        }
    }

    private static String failureReason(Exception failure, int httpStatus) {
        if (failure instanceof SocketTimeoutException) return "请求超时";
        if (failure instanceof UnknownHostException) return "域名解析失败";
        if (failure instanceof SSLException) return "安全连接失败";
        if (failure instanceof JSONException) return "天气数据不完整或无法解析";
        if (httpStatus >= 500) return "天气服务异常";
        if (httpStatus != 0 && httpStatus != HttpURLConnection.HTTP_OK) return "天气服务拒绝请求";
        if (failure instanceof IOException) return "网络或响应读取异常";
        return "天气处理异常";
    }

    private static String retryNotice(long retryAt) {
        return "重试时间 " + LOG_TIME.format(Instant.ofEpochMilli(retryAt).atZone(ZoneId.systemDefault()));
    }

    private QueueEntry nextQueueEntry() {
        long now = System.currentTimeMillis();
        synchronized (databaseLock) {
            SQLiteDatabase database = getReadableDatabase();
            // rawQuery binds strings, and COALESCE does not inherit the column's integer affinity.
            String sql = "SELECT q.cache_key,q.lat_cell,q.lng_cell,q.zone,q.local_date,"
                    + "q.photo_uri,q.captured_at,q.change_token "
                    + "FROM queue q LEFT JOIN weather w ON w.cache_key=q.cache_key "
                    + "WHERE COALESCE(w.retry_at,0)<=CAST(? AS INTEGER)"
                    + workFilter() + " ORDER BY q.urgent DESC,q.created_at LIMIT 1";
            try (Cursor cursor = database.rawQuery(sql, new String[] {Long.toString(now)})) {
                if (!cursor.moveToFirst()) return null;
                return new QueueEntry(cursor.getString(0), cursor.getInt(1), cursor.getInt(2),
                        cursor.getString(3), cursor.getString(4), cursor.getString(5),
                        cursor.getLong(6), cursor.getString(7));
            }
        }
    }

    private Verification verifyRepresentative(QueueEntry entry) {
        boolean isVideo = entry.changeToken != null
                && (entry.changeToken.startsWith("vg:") || entry.changeToken.startsWith("vm:"));
        boolean hasMedia = isVideo ? (hasVideoPermission() || hasImagePermission()) : hasImagePermission();
        if (!hasMedia || context.checkSelfPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return Verification.DROP;
        Uri uri;
        try {
            uri = Uri.parse(entry.photoUri);
            if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) return Verification.DROP;
        } catch (RuntimeException invalid) {
            return Verification.DROP;
        }
        String[] projection = new String[] { MediaStore.MediaColumns._ID };
        try (Cursor cursor = context.getContentResolver().query(uri, projection, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst()) return Verification.DROP;
            try (ParcelFileDescriptor descriptor = context.getContentResolver()
                    .openFileDescriptor(uri, "r")) {
                return descriptor == null ? Verification.DROP : Verification.OK;
            } catch (SecurityException denied) {
                return Verification.DROP;
            } catch (IOException missing) {
                return Verification.DROP;
            }
        } catch (SecurityException denied) {
            return Verification.DROP;
        } catch (RuntimeException missing) {
            return Verification.DROP;
        }
    }

    private Weather fetch(QueueEntry entry, long expectedGeneration, WeatherAttempt attempt) throws IOException, JSONException {
        ZoneId zone = ZoneId.of(entry.zone);
        LocalDate localDate = LocalDate.parse(entry.date);
        ZonedDateTime localStart = localDate.atStartOfDay(zone);
        Instant start = localStart.toInstant();
        Instant end = localDate.plusDays(1).atStartOfDay(zone).toInstant();
        LocalDate utcStart = start.atZone(ZoneOffset.UTC).toLocalDate();
        LocalDate utcEnd = end.minusMillis(1L).atZone(ZoneOffset.UTC).toLocalDate();
        LocalDate today = LocalDate.now(zone);
        // Open-Meteo archive-api routinely lags 5-10 days behind real time, while forecast supports up to 92 past days.
        boolean provisional = !localDate.isBefore(today.minusDays(14L));
        boolean canFallbackToForecast = !provisional && !localDate.isBefore(today.minusDays(90L));
        try {
            return fetchFromEndpoint(entry, provisional ? FORECAST : ARCHIVE, provisional,
                    start, end, utcStart, utcEnd, expectedGeneration, attempt,
                    localDate.getYear() < 1940 || localDate.isAfter(today));
        } catch (PermanentWeatherException | JSONException archiveFailure) {
            if (!canFallbackToForecast) throw archiveFailure;
            return fetchFromEndpoint(entry, FORECAST, true,
                    start, end, utcStart, utcEnd, expectedGeneration, attempt, false);
        }
    }

    private Weather fetchFromEndpoint(QueueEntry entry, String endpoint, boolean provisional,
            Instant start, Instant end, LocalDate utcStart, LocalDate utcEnd,
            long expectedGeneration, WeatherAttempt attempt, boolean outOfRangeDate) throws IOException, JSONException {
        attempt.forecast = provisional;
        String query = "?latitude=" + (entry.latCell / 10.0d)
                + "&longitude=" + (entry.lngCell / 10.0d)
                + "&start_date=" + utcStart + "&end_date=" + utcEnd
                + "&hourly=weather_code%2Ctemperature_2m&timezone=GMT&timeformat=unixtime";
        HttpURLConnection connection = (HttpURLConnection) new URL(endpoint + query).openConnection();
        activeConnection = connection;
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(20_000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestMethod("GET");
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("User-Agent", "Shiguang-PhotoWeather/1");
        if (!representativeUsable(entry, expectedGeneration)) {
            throw new RepresentativeUnavailableException();
        }
        activeRequest = attempt;
        int status = connection.getResponseCode();
        attempt.httpStatus = status;
        if (status == 429) throw new WeatherRateLimit(retryAfter(connection.getHeaderField("Retry-After"), System.currentTimeMillis()));
        if (status == HttpURLConnection.HTTP_BAD_REQUEST
                || status == HttpURLConnection.HTTP_NOT_FOUND) {
            if (outOfRangeDate) throw new PermanentWeatherException(status);
            throw new IOException("Weather HTTP " + status);
        }
        if (status != HttpURLConnection.HTTP_OK) throw new IOException("Weather HTTP " + status);
        byte[] body = readLimited(connection);
        if (!enabled() || generation != expectedGeneration) throw new IOException("Weather disabled");
        JSONObject root = new JSONObject(new String(body, StandardCharsets.UTF_8));
        JSONObject hourly = root.getJSONObject("hourly");
        JSONArray times = hourly.getJSONArray("time");
        JSONArray temperatures = hourly.getJSONArray("temperature_2m");
        JSONArray codes = hourly.getJSONArray("weather_code");
        if (times.length() != temperatures.length() || times.length() != codes.length()) {
            throw new JSONException("Mismatched hourly weather arrays");
        }
        JSONArray hours = new JSONArray();
        Double minimum = null;
        Double maximum = null;
        Map<Integer, Integer> codeCounts = new HashMap<Integer, Integer>();
        for (int index = 0; index < times.length(); index++) {
            if (times.isNull(index)) continue;
            long epochMillis = times.getLong(index) * 1000L;
            Instant instant = Instant.ofEpochMilli(epochMillis);
            if (instant.isBefore(start) || !instant.isBefore(end)) continue;
            Double temperature = finiteNumber(temperatures, index);
            Integer code = integerNumber(codes, index);
            if (temperature == null && code == null) continue;
            JSONObject hour = new JSONObject();
            hour.put("time", epochMillis);
            hour.put("temp", temperature == null ? JSONObject.NULL : temperature);
            hour.put("code", code == null ? JSONObject.NULL : code);
            hours.put(hour);
            if (temperature != null) {
                minimum = minimum == null ? temperature : Math.min(minimum, temperature);
                maximum = maximum == null ? temperature : Math.max(maximum, temperature);
            }
            if (code != null) codeCounts.put(code, codeCounts.containsKey(code) ? codeCounts.get(code) + 1 : 1);
        }
        Integer dailyCode = modeCode(codeCounts);
        if (hours.length() == 0 || (minimum == null && dailyCode == null)) {
            throw new JSONException("Weather day contains no usable values");
        }
        JSONObject weather = new JSONObject();
        weather.put("code", dailyCode == null ? JSONObject.NULL : dailyCode);
        weather.put("min", minimum == null ? JSONObject.NULL : minimum);
        weather.put("max", maximum == null ? JSONObject.NULL : maximum);
        weather.put("hours", hours);
        weather.put("provisional", provisional);
        weather.put("fetchedAt", System.currentTimeMillis());
        return new Weather(weather, provisional);
    }

    private static byte[] readLimited(HttpURLConnection connection) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        try (BufferedInputStream input = new BufferedInputStream(connection.getInputStream())) {
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_RESPONSE_BYTES) throw new IOException("Weather response too large");
                output.write(buffer, 0, count);
            }
        }
        return output.toByteArray();
    }

    private String storeSuccess(QueueEntry entry, Weather weather, long expectedGeneration) {
        if (!representativeUsable(entry, expectedGeneration)) {
            markUnavailable(entry, expectedGeneration);
            return null;
        }
        synchronized (databaseLock) {
            if (!enabled() || generation != expectedGeneration
                    || !representativeCurrentLocked(entry)) return null;
            ContentValues values = new ContentValues();
            values.put("cache_key", entry.key);
            values.put("payload", weather.payload.toString());
            values.put("state", "ready");
            long now = System.currentTimeMillis();
            long refreshAt = weather.provisional ? now + FORECAST_TTL_MS : 0L;
            values.put("fetched_at", now);
            values.put("expires_at", refreshAt);
            values.put("retry_at", refreshAt);
            values.put("attempts", 0);
            SQLiteDatabase database = getWritableDatabase();
            database.beginTransaction();
            try {
                String outcome = cacheWriteOutcome(database, entry.key);
                if (database.insertWithOnConflict("weather", null, values, SQLiteDatabase.CONFLICT_REPLACE) < 0L) {
                    throw new IllegalStateException("Unable to store photo weather");
                }
                if (weather.provisional) {
                    ContentValues queueValues = new ContentValues();
                    queueValues.put("urgent", 0);
                    database.update("queue", queueValues, representativeSelection(),
                            representativeArguments(entry));
                } else {
                    database.delete("queue", representativeSelection(),
                            representativeArguments(entry));
                }
                database.setTransactionSuccessful();
                return outcome;
            } finally {
                database.endTransaction();
            }
        }
    }

    private static String cacheWriteOutcome(SQLiteDatabase database, String key) {
        try (Cursor cursor = database.rawQuery(
                "SELECT w.state, COALESCE(t.photo_count,0) FROM queue q"
                        + " LEFT JOIN weather w ON w.cache_key=q.cache_key"
                        + " LEFT JOIN weather_backfill t ON t.cache_key=q.cache_key WHERE q.cache_key=?",
                new String[] {key})) {
            if (cursor.moveToFirst()) {
                if ("ready".equals(cursor.getString(0))) return "已更新天气缓存";
                int photos = cursor.getInt(1);
                if (photos > 0) return "已补全 " + photos + " 张照片";
            }
        }
        return "已写入缓存";
    }

    private long storeFailure(QueueEntry entry, long expectedGeneration) {
        synchronized (databaseLock) {
            if (!enabled() || generation != expectedGeneration
                    || !representativeCurrentLocked(entry)) return 0L;
            SQLiteDatabase database = getWritableDatabase();
            int attempts = 0;
            boolean retainReady = false;
            try (Cursor cursor = database.query("weather", new String[] {"attempts", "state", "payload"},
                    "cache_key=?", new String[] {entry.key}, null, null, null, "1")) {
                if (cursor.moveToFirst()) {
                    attempts = cursor.getInt(0);
                    retainReady = "ready".equals(cursor.getString(1)) && !cursor.isNull(2);
                }
            }
            attempts = Math.min(20, attempts + 1);
            long delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * (1L << Math.min(8, attempts - 1)));
            long retryAt = System.currentTimeMillis() + delay;
            ContentValues values = new ContentValues();
            values.put("retry_at", retryAt);
            values.put("attempts", attempts);
            if (retainReady) {
                database.update("weather", values, "cache_key=?", new String[] {entry.key});
            } else {
                values.put("cache_key", entry.key);
                values.put("state", "error");
                database.insertWithOnConflict("weather", null, values, SQLiteDatabase.CONFLICT_REPLACE);
            }
            return retryAt;
        }
    }

    private void markUnavailable(QueueEntry entry, long expectedGeneration) {
        synchronized (databaseLock) {
            if (!enabled() || generation != expectedGeneration) return;
            SQLiteDatabase database = getWritableDatabase();
            database.beginTransaction();
            try {
                int removed = database.delete("queue", representativeSelection(),
                        representativeArguments(entry));
                if (removed == 0) return;
                boolean retainReady = false;
                try (Cursor cursor = database.query("weather", new String[] {"state", "payload"},
                        "cache_key=?", new String[] {entry.key}, null, null, null, "1")) {
                    retainReady = cursor.moveToFirst() && "ready".equals(cursor.getString(0))
                            && !cursor.isNull(1);
                }
                if (!retainReady) {
                    ContentValues values = new ContentValues();
                    values.put("cache_key", entry.key);
                    values.put("state", "unavailable");
                    database.insertWithOnConflict(
                            "weather", null, values, SQLiteDatabase.CONFLICT_REPLACE);
                }
                database.setTransactionSuccessful();
            } finally {
                database.endTransaction();
            }
        }
    }

    private void markPermanent(QueueEntry entry, long expectedGeneration) {
        synchronized (databaseLock) {
            if (!enabled() || generation != expectedGeneration) return;
            SQLiteDatabase database = getWritableDatabase();
            database.beginTransaction();
            try {
                int removed = database.delete("queue", representativeSelection(),
                        representativeArguments(entry));
                if (removed == 0) return;
                boolean retainReady = false;
                try (Cursor cursor = database.query("weather", new String[] {"state", "payload"},
                        "cache_key=?", new String[] {entry.key}, null, null, null, "1")) {
                    retainReady = cursor.moveToFirst() && "ready".equals(cursor.getString(0))
                            && !cursor.isNull(1);
                }
                ContentValues values = new ContentValues();
                values.put("retry_at", Long.MAX_VALUE);
                if (retainReady) {
                    database.update("weather", values, "cache_key=?", new String[] {entry.key});
                } else {
                    values.put("cache_key", entry.key);
                    values.put("state", "unavailable");
                    database.insertWithOnConflict(
                            "weather", null, values, SQLiteDatabase.CONFLICT_REPLACE);
                }
                database.setTransactionSuccessful();
            } finally {
                database.endTransaction();
            }
        }
    }

    private JSONObject readResultLocked(String key) {
        SQLiteDatabase database = getReadableDatabase();
        try (Cursor cursor = database.query("weather",
                new String[] {"payload", "state", "expires_at", "retry_at"},
                "cache_key=?", new String[] {key}, null, null, null, "1")) {
            if (!cursor.moveToFirst()) return stateItem(key, "pending");
            String state = cursor.getString(1);
            if ("ready".equals(state) && !cursor.isNull(0)) {
                try {
                    JSONObject item = stateItem(key, "ready");
                    item.put("weather", new JSONObject(cursor.getString(0)));
                    long expires = cursor.getLong(2);
                    long retryAt = cursor.getLong(3);
                    if (expires > 0L && retryAt > 0L) item.put("retryAt", retryAt);
                    if (enabled() && expires > 0L && expires <= System.currentTimeMillis()) {
                        item.put("stale", true);
                    }
                    return item;
                } catch (JSONException corrupt) {
                    return stateItem(key, "error");
                }
            }
            JSONObject item = stateItem(key, "unavailable".equals(state) ? "unavailable" : "error");
            long retryAt = cursor.getLong(3);
            if (retryAt > 0L) put(item, "retryAt", retryAt);
            return item;
        }
    }

    private void enqueueLocked(Request request, boolean urgent) {
        SQLiteDatabase database = getWritableDatabase();
        boolean hasQueue = false;
        try (Cursor cursor = database.query("queue", new String[] {"urgent"}, "cache_key=?",
                new String[] {request.key()}, null, null, null, "1")) {
            if (cursor.moveToFirst()) {
                hasQueue = true;
                urgent = urgent || cursor.getInt(0) != 0;
            }
        }
        ContentValues values = new ContentValues();
        values.put("cache_key", request.key());
        values.put("lat_cell", request.latCell);
        values.put("lng_cell", request.lngCell);
        values.put("zone", request.zone);
        values.put("local_date", request.date);
        values.put("photo_uri", request.photoUri);
        values.put("captured_at", request.capturedAt);
        values.put("change_token", request.changeToken);
        values.put("urgent", urgent ? 1 : 0);
        values.put("created_at", hasQueue ? existingCreatedAt(database, request.key()) : System.currentTimeMillis());
        database.insertWithOnConflict("queue", null, values, SQLiteDatabase.CONFLICT_REPLACE);
    }

    private boolean queueContainsLocked(String key) {
        try (Cursor cursor = getReadableDatabase().query("queue", new String[] {"cache_key"},
                "cache_key=?", new String[] {key}, null, null, null, "1")) {
            return cursor.moveToFirst();
        }
    }

    private static long existingCreatedAt(SQLiteDatabase database, String key) {
        try (Cursor cursor = database.query("queue", new String[] {"created_at"}, "cache_key=?",
                new String[] {key}, null, null, null, "1")) {
            return cursor.moveToFirst() ? cursor.getLong(0) : System.currentTimeMillis();
        }
    }

    private boolean representativeCurrent(QueueEntry entry, long expectedGeneration) {
        synchronized (databaseLock) {
            if (!enabled() || generation != expectedGeneration) return false;
            return representativeCurrentLocked(entry);
        }
    }

    private boolean representativeCurrentLocked(QueueEntry entry) {
        try (Cursor cursor = getReadableDatabase().query("queue", new String[] {"cache_key"},
                representativeSelection(), representativeArguments(entry),
                null, null, null, "1")) {
            return cursor.moveToFirst();
        }
    }

    private boolean representativeUsable(QueueEntry entry, long expectedGeneration) {
        return enabled() && generation == expectedGeneration
                && representativeCurrent(entry, expectedGeneration)
                && verifyRepresentative(entry) == Verification.OK
                && enabled() && generation == expectedGeneration;
    }

    private static String representativeSelection() {
        return "cache_key=? AND photo_uri=? AND captured_at=? AND change_token=?";
    }

    private static String[] representativeArguments(QueueEntry entry) {
        return new String[] {entry.key, entry.photoUri, Long.toString(entry.capturedAt),
                entry.changeToken};
    }

    private long nextDelay() {
        synchronized (databaseLock) {
            String sql = "SELECT MIN(COALESCE(w.retry_at,0)) FROM queue q "
                    + "LEFT JOIN weather w ON w.cache_key=q.cache_key WHERE 1=1" + workFilter();
            try (Cursor cursor = getReadableDatabase().rawQuery(sql, null)) {
                if (!cursor.moveToFirst() || cursor.isNull(0)) return -1L;
                return Math.max(0L, cursor.getLong(0) - System.currentTimeMillis());
            }
        }
    }

    private String workFilter() {
        return preferences.getBoolean(PREF_BACKFILL_PAUSED, false)
                ? " AND (q.urgent=1 OR NOT EXISTS(SELECT 1 FROM weather_backfill t WHERE t.cache_key=q.cache_key AND t.new_request=1))" : "";
    }

    private long providerRetryAt() { return preferences.getLong(PREF_PROVIDER_RETRY, 0L); }

    static long retryAfter(String value, long now) {
        if (value != null) {
            String header = value.trim();
            try {
                long seconds = Long.parseLong(header);
                if (seconds > 0) return Math.addExact(now, Math.multiplyExact(seconds, 1000L));
            } catch (ArithmeticException | NumberFormatException invalid) { }
            try {
                long time = ZonedDateTime.parse(header, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli();
                if (time > now) return time;
            } catch (java.time.DateTimeException invalid) { }
        }
        return now + 5 * RETRY_BASE_MS;
    }

    private void scheduleEarliestDue() {
        scheduleEarliestDue(0L);
    }

    private void scheduleEarliestDue(long minimumDelay) {
        if (!enabled()) return;
        long delay = nextDelay();
        if (delay >= 0L) scheduleJob(Math.max(minimumDelay, delay));
    }

    private void scheduleJob(long delay) {
        if (!enabled()) return;
        delay = Math.max(delay, providerRetryAt() - System.currentTimeMillis());
        if (delay <= 0L && triggerWorker()) return;
        if (delay > 0L && delay <= 10L * 60_000L) {
            boolean inForeground;
            synchronized (lifecycleLock) { inForeground = foregroundVisible; }
            if (inForeground) {
                mainHandler.removeCallbacks(foregroundWake);
                mainHandler.postDelayed(foregroundWake, delay);
            }
        }
        long target = System.currentTimeMillis() + Math.max(0L, delay);
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            synchronized (lifecycleLock) {
                if (activeDrainToken != 0L) return;
                if (scheduledForEpochMs > 0L && scheduledForEpochMs <= target + 1_000L
                        && scheduler.getPendingJob(JOB_ID) != null) return;
            }
            JobInfo.Builder builder = new JobInfo.Builder(JOB_ID,
                    new ComponentName(context, PhotoWeatherJobService.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_LINEAR)
                    .setPersisted(false)
                    .setMinimumLatency(Math.max(0L, delay));
            if (scheduler.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS) {
                synchronized (lifecycleLock) {
                    scheduledForEpochMs = target;
                }
            } else {
                recordDiagnostic("安卓拒绝排入后台天气任务");
            }
        } catch (RuntimeException ignored) {
            recordDiagnostic("无法排入安卓后台天气任务");
        }
    }

    private void cancelJob() {
        synchronized (lifecycleLock) {
            scheduledForEpochMs = 0L;
        }
        try {
            JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler != null) scheduler.cancel(JOB_ID);
        } catch (RuntimeException ignored) {
            // No scheduled work remains useful after disable/clear.
        }
    }

    private void invalidateNetwork() {
        synchronized (lifecycleLock) {
            generation++;
            activeDrainToken = 0L;
            activeDrainForeground = false;
            HttpURLConnection connection = activeConnection;
            if (connection != null) connection.disconnect();
            activeConnection = null;
        }
    }

    private boolean hasImagePermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES)
                    == PackageManager.PERMISSION_GRANTED) return true;
            return Build.VERSION.SDK_INT >= 34
                    && context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
                    == PackageManager.PERMISSION_GRANTED;
        }
        return context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasVideoPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (context.checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO)
                    == PackageManager.PERMISSION_GRANTED) return true;
            return Build.VERSION.SDK_INT >= 34
                    && context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
                    == PackageManager.PERMISSION_GRANTED;
        }
        return context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    boolean networkAvailable() {
        try {
            ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (manager == null) return false;
            Network network = manager.getActiveNetwork();
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            return capabilities != null
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private long databaseBytes() {
        long bytes = databaseFile.exists() ? databaseFile.length() : 0L;
        File wal = new File(databaseFile.getPath() + "-wal");
        File shm = new File(databaseFile.getPath() + "-shm");
        if (wal.exists()) bytes += wal.length();
        if (shm.exists()) bytes += shm.length();
        return bytes;
    }

    private static boolean validRequest(Request request) {
        if (request == null || request.photoUri == null || request.changeToken == null
                || request.zone == null || request.date == null || request.capturedAt <= 0L
                || request.latCell < -900 || request.latCell > 900
                || request.lngCell < -1800 || request.lngCell > 1800) return false;
        try {
            ZoneId.of(request.zone);
            LocalDate.parse(request.date);
            Uri uri = Uri.parse(request.photoUri);
            return ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())
                    && (request.changeToken.startsWith("g:")
                            || request.changeToken.startsWith("m:")
                            || request.changeToken.startsWith("vg:")
                            || request.changeToken.startsWith("vm:"));
        } catch (RuntimeException invalid) {
            return false;
        }
    }

    private static Double finiteNumber(JSONArray values, int index) throws JSONException {
        if (values.isNull(index)) return null;
        double value = values.getDouble(index);
        return Double.isFinite(value) ? value : null;
    }

    private static Integer integerNumber(JSONArray values, int index) throws JSONException {
        if (values.isNull(index)) return null;
        double value = values.getDouble(index);
        if (!Double.isFinite(value) || value != Math.rint(value)) return null;
        return (int) value;
    }

    private static Integer modeCode(Map<Integer, Integer> counts) {
        Integer selected = null;
        int selectedCount = -1;
        for (Map.Entry<Integer, Integer> entry : counts.entrySet()) {
            if (entry.getValue() > selectedCount
                    || (entry.getValue() == selectedCount && (selected == null || entry.getKey() > selected))) {
                selected = entry.getKey();
                selectedCount = entry.getValue();
            }
        }
        return selected;
    }

    private static JSONObject stateItem(String key, String state) {
        JSONObject item = new JSONObject();
        put(item, "key", key);
        put(item, "status", state);
        return item;
    }

    private static void put(JSONObject target, String key, Object value) {
        try {
            target.put(key, value);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static final class Request {
        final int latCell;
        final int lngCell;
        final String zone;
        final String date;
        final String photoUri;
        final long capturedAt;
        final String changeToken;

        Request(int latCell, int lngCell, String zone, String date, String photoUri,
                long capturedAt, String changeToken) {
            this.latCell = latCell;
            this.lngCell = lngCell;
            this.zone = zone;
            this.date = date;
            this.photoUri = photoUri;
            this.capturedAt = capturedAt;
            this.changeToken = changeToken;
        }

        String key() {
            return latCell + ":" + lngCell + ":" + zone + ":" + date;
        }
    }

    static final class JobRun {
        final long token;
        final Runnable completion;
        long drainToken;
        boolean owner;

        JobRun(long token, Runnable completion) {
            this.token = token;
            this.completion = completion;
        }
    }

    private enum Verification { OK, DROP }

    private static final class QueueEntry {
        final String key;
        final int latCell;
        final int lngCell;
        final String zone;
        final String date;
        final String photoUri;
        final long capturedAt;
        final String changeToken;

        QueueEntry(String key, int latCell, int lngCell, String zone, String date,
                String photoUri, long capturedAt, String changeToken) {
            this.key = key;
            this.latCell = latCell;
            this.lngCell = lngCell;
            this.zone = zone;
            this.date = date;
            this.photoUri = photoUri;
            this.capturedAt = capturedAt;
            this.changeToken = changeToken;
        }
    }

    private static final class Weather {
        final JSONObject payload;
        final boolean provisional;

        Weather(JSONObject payload, boolean provisional) {
            this.payload = payload;
            this.provisional = provisional;
        }
    }

    // Build logs from allowlisted fields. Exceptions, request URLs and photo metadata stay out of the log.
    private static final class WeatherAttempt {
        final long started = SystemClock.elapsedRealtime();
        boolean forecast;
        int httpStatus;

        long elapsedMs() { return SystemClock.elapsedRealtime() - started; }

        String describe(String outcome) {
            return (forecast ? "近期天气" : "历史天气")
                    + (httpStatus == 0 ? "" : " · HTTP " + httpStatus)
                    + " · " + elapsedMs() + " ms · " + outcome;
        }
    }

    private static final class PermanentWeatherException extends IOException {
        private static final long serialVersionUID = 1L;

        PermanentWeatherException(int status) {
            super("Permanent weather HTTP " + status);
        }
    }

    private static final class WeatherRateLimit extends IOException {
        private static final long serialVersionUID = 1L;
        final long until;
        WeatherRateLimit(long until) { this.until = until; }
    }

    private static final class RepresentativeUnavailableException extends IOException {
        private static final long serialVersionUID = 1L;

        RepresentativeUnavailableException() {
            super("Weather representative is no longer authorized");
        }
    }
}
