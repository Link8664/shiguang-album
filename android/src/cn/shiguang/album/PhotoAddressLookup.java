package cn.shiguang.album;

import android.Manifest;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.location.Address;
import android.location.Geocoder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.BooleanSupplier;

/** On-demand system geocoding with a small, private cache of display labels. */
final class PhotoAddressLookup extends SQLiteOpenHelper {
    interface Callback {
        void complete(String label, String error);
    }

    private static final long TTL_MS = 7L * 24 * 60 * 60 * 1000;
    private static final int MAX_ENTRIES = 1200;
    private static final long TIMEOUT_MS = 10_000;
    private static final long RETRY_DELAY_MS = 60_000;
    private final Context context;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Object databaseLock = new Object();
    private Pending pending;
    private volatile boolean closed;
    private String failedKey;
    private long failedAt;

    private static final class Pending {
        final String key;
        final BooleanSupplier active;
        final Callback callback;
        Runnable timeout;
        Future<?> task;

        Pending(String key, BooleanSupplier active, Callback callback) {
            this.key = key;
            this.active = active;
            this.callback = callback;
        }
    }

    PhotoAddressLookup(Context context) {
        super(context, "photo-addresses.db", null, 1);
        this.context = context.getApplicationContext();
    }

    @Override public void onCreate(SQLiteDatabase database) {
        database.execSQL("CREATE TABLE addresses (cache_key TEXT PRIMARY KEY, label TEXT NOT NULL, expires INTEGER NOT NULL)");
    }

    @Override public void onOpen(SQLiteDatabase database) {
        super.onOpen(database);
        if (!database.isReadOnly()) database.execSQL("CREATE INDEX IF NOT EXISTS addresses_expires ON addresses(expires)");
    }

    @Override public void onUpgrade(SQLiteDatabase database, int oldVersion, int newVersion) {
        database.execSQL("DROP TABLE IF EXISTS addresses");
        onCreate(database);
    }

    static boolean available() {
        return Geocoder.isPresent();
    }

    private boolean permitted() {
        return context.checkSelfPermission(Manifest.permission.ACCESS_MEDIA_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean valid(double latitude, double longitude) {
        return Double.isFinite(latitude) && Double.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
    }

    private static String key(double latitude, double longitude) {
        // A cell is around 11 metres at the equator. Reuse an address for nearby photos.
        return Math.round(latitude * 10_000) + ":" + Math.round(longitude * 10_000)
                + ":" + Locale.getDefault().toLanguageTag();
    }

    static String areaKey(double latitude, double longitude) {
        return "area:" + Math.round(latitude * 1000) + ":" + Math.round(longitude * 1000)
                + ":" + Locale.getDefault().toLanguageTag();
    }

    String cached(double latitude, double longitude) {
        if (!valid(latitude, longitude) || !permitted()) return null;
        return cachedKey(key(latitude, longitude));
    }

    String cachedArea(double latitude, double longitude) {
        if (!valid(latitude, longitude) || !permitted()) return null;
        String result = cachedKey(areaKey(latitude, longitude));
        return result == null || result.isEmpty() ? null : result;
    }

    boolean areaProcessed(double latitude, double longitude) {
        return cachedKey(areaKey(latitude, longitude)) != null;
    }

    private String cachedKey(String key) {
        synchronized (databaseLock) {
            if (closed) return null;
            try {
                SQLiteDatabase database = getWritableDatabase();
                long now = System.currentTimeMillis();
                database.delete("addresses", "expires<=?", new String[]{Long.toString(now)});
                try (Cursor cursor = database.query("addresses", new String[]{"label"},
                        "cache_key=?", new String[]{key}, null, null, null, "1")) {
                    if (cursor.moveToFirst() && permitted()) return cursor.getString(0);
                }
            } catch (RuntimeException ignored) {
                // Cache storage is optional. The selected photo's coordinates remain available.
            }
        }
        return null;
    }

    long count() {
        synchronized (databaseLock) {
            if (closed) throw new IllegalStateException("Address cache closed");
            SQLiteDatabase database = getReadableDatabase();
            try (Cursor cursor = database.rawQuery("SELECT COUNT(*) FROM addresses WHERE expires>?",
                    new String[]{Long.toString(System.currentTimeMillis())})) {
                if (cursor.moveToFirst()) return cursor.getLong(0);
            }
            throw new IllegalStateException("Address cache count unavailable");
        }
    }

    void lookup(double latitude, double longitude, BooleanSupplier active, Callback callback) {
        lookup(latitude, longitude, false, active, callback);
    }

    void lookupArea(double latitude, double longitude, BooleanSupplier active, Callback callback) {
        lookup(latitude, longitude, true, active, callback);
    }

    private void lookup(double latitude, double longitude, boolean area, BooleanSupplier active, Callback callback) {
        if (closed || !valid(latitude, longitude) || !permitted() || !active.getAsBoolean() || !available()) {
            callback.complete(null, "系统地址服务不可用");
            return;
        }
        String requestKey = area ? areaKey(latitude, longitude) : key(latitude, longitude);
        String cached = cachedKey(requestKey);
        if (cached != null) {
            callback.complete(cached.isEmpty() ? null : cached, null);
            return;
        }
        if (pending != null) {
            callback.complete(null, "正在查询另一张照片，请稍后再试");
            return;
        }
        Pending request = new Pending(requestKey, active, callback);
        if (request.key.equals(failedKey) && android.os.SystemClock.elapsedRealtime() - failedAt < RETRY_DELAY_MS) {
            callback.complete(null, "刚才未能解析地址，请稍后再试");
            return;
        }
        pending = request;
        request.timeout = () -> complete(request, null, "地址查询超时，请稍后再试");
        ui.postDelayed(request.timeout, TIMEOUT_MS);
        request.task = worker.submit(() -> {
            try {
                Geocoder geocoder = new Geocoder(context, Locale.getDefault());
                if (!permitted() || Thread.currentThread().isInterrupted()) {
                    ui.post(() -> complete(request, null, "照片位置权限已关闭"));
                    return;
                }
                if (Build.VERSION.SDK_INT >= 33) {
                    geocoder.getFromLocation(latitude, longitude, 1, new Geocoder.GeocodeListener() {
                        @Override public void onGeocode(List<Address> results) {
                            finishResult(request, results);
                        }

                        @Override public void onError(String message) {
                            ui.post(() -> complete(request, null, "系统暂时无法解析地址"));
                        }
                    });
                } else {
                    finishResult(request, geocoder.getFromLocation(latitude, longitude, 1));
                }
            } catch (Exception failure) {
                ui.post(() -> complete(request, null, "系统暂时无法解析地址"));
            }
        });
    }

    private void finishResult(Pending request, List<Address> results) {
        Address address = results == null || results.isEmpty() ? null : results.get(0);
        String label = request.key.startsWith("area:") ? formatArea(address) : formatAddress(address);
        if (label.length() > 320) label = label.substring(0, 320);
        String value = label;
        ui.post(() -> complete(request, value.isEmpty() ? null : value,
                value.isEmpty() ? "系统未返回地址" : null));
    }

    private static String formatArea(Address address) {
        if (address == null) return "";
        java.util.LinkedHashSet<String> names = new java.util.LinkedHashSet<>();
        for (String value : new String[]{address.getAdminArea(), address.getLocality(), address.getSubLocality()}) {
            if (value != null && !value.trim().isEmpty()) names.add(value.trim());
        }
        return android.text.TextUtils.join(" · ", names);
    }

    private static String formatAddress(Address address) {
        if (address == null) return "";
        String line = address.getAddressLine(0);
        if (line != null && !line.trim().isEmpty()) return line.trim();
        String[] parts = {
                address.getCountryName(),
                address.getAdminArea(),
                address.getLocality(),
                address.getSubLocality(),
                address.getThoroughfare(),
                address.getFeatureName()
        };
        StringBuilder builder = new StringBuilder();
        String previous = "";
        for (String part : parts) {
            if (part == null) continue;
            String trimmed = part.trim();
            if (trimmed.isEmpty() || trimmed.equals(previous)) continue;
            if (builder.length() > 0) builder.append(' ');
            builder.append(trimmed);
            previous = trimmed;
        }
        return builder.toString();
    }

    private void complete(Pending request, String label, String error) {
        if (pending != request) return;
        pending = null;
        ui.removeCallbacks(request.timeout);
        if (request.task != null && !request.task.isDone()) request.task.cancel(true);
        if (closed || !permitted() || !request.active.getAsBoolean()) {
            request.callback.complete(null, "照片位置已不可用");
            return;
        }
        if (label != null) store(request.key, label);
        else {
            failedKey = request.key;
            failedAt = android.os.SystemClock.elapsedRealtime();
            if (request.key.startsWith("area:")) store(request.key, "");
        }
        request.callback.complete(label, error);
    }

    private void store(String key, String label) {
        synchronized (databaseLock) {
            if (closed || !permitted()) return;
            try {
                SQLiteDatabase database = getWritableDatabase();
                ContentValues values = new ContentValues();
                values.put("cache_key", key);
                values.put("label", label);
                values.put("expires", System.currentTimeMillis() + (label.isEmpty() ? 6 * 60 * 60 * 1000L : TTL_MS));
                database.insertWithOnConflict("addresses", null, values, SQLiteDatabase.CONFLICT_REPLACE);
                if (!key.startsWith("area:")) database.execSQL("DELETE FROM addresses WHERE cache_key IN (SELECT cache_key FROM addresses "
                        + "WHERE cache_key NOT LIKE 'area:%' ORDER BY expires DESC LIMIT -1 OFFSET " + MAX_ENTRIES + ")");
            } catch (RuntimeException ignored) {
                // Return the address even if the cache cannot be written.
            }
        }
    }

    void cancel() {
        Pending request = pending;
        pending = null;
        if (request == null) return;
        ui.removeCallbacks(request.timeout);
        if (request.task != null) request.task.cancel(true);
    }

    void cancelPending(String error) {
        Pending request = pending;
        cancel();
        if (request != null && error != null) request.callback.complete(null, error);
    }

    void clear() {
        cancel();
        failedKey = null;
        synchronized (databaseLock) {
            if (closed) return;
            try {
                getWritableDatabase().delete("addresses", null, null);
            } catch (RuntimeException unavailable) {
                // Removing the private cache file also handles an unreadable database.
                super.close();
                context.deleteDatabase("photo-addresses.db");
            }
        }
    }

    @Override public void close() {
        cancel();
        worker.shutdownNow();
        synchronized (databaseLock) {
            closed = true;
            super.close();
        }
    }
}
