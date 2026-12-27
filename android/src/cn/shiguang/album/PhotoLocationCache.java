package cn.shiguang.album;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;

/** Best-effort private persistence for locations that were read from an original image. */
final class PhotoLocationCache extends SQLiteOpenHelper {
    private static final String DATABASE = "photo-locations.db";
    private static final int VERSION = 2;
    private static final int QUERY_CHUNK = 800;
    private final File databaseFile;
    private final Object lifecycleLock = new Object();
    private boolean closing;
    private int activeReads;
    private volatile long writeEpoch;

    private final ExecutorService executor = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "photo-location-cache-worker");
            thread.setDaemon(true);
            return thread;
        }
    });

    PhotoLocationCache(Context context) {
        super(context, DATABASE, null, VERSION);
        databaseFile = context.getDatabasePath(DATABASE);
        try {
            setWriteAheadLoggingEnabled(true);
        } catch (RuntimeException ignored) {
            // The cache remains usable in the default journal mode.
        }
    }

    @Override public void onCreate(SQLiteDatabase database) {
        database.execSQL("CREATE TABLE locations ("
                + "volume TEXT NOT NULL, media_id INTEGER NOT NULL, media_version TEXT NOT NULL, "
                + "change_token TEXT NOT NULL, has_gps INTEGER NOT NULL, latitude REAL, longitude REAL, "
                + "PRIMARY KEY(volume, media_id, media_version, change_token))");
    }

    @Override public void onUpgrade(SQLiteDatabase database, int oldVersion, int newVersion) {
        database.execSQL("DROP TABLE IF EXISTS locations");
        onCreate(database);
    }

    Map<String, Location> read(List<Identity> identities) {
        if (identities.isEmpty()) return Collections.emptyMap();
        if (!beginRead()) return Collections.emptyMap();
        Map<String, Identity> expected = new HashMap<String, Identity>();
        Map<String, List<Identity>> byVolume = new HashMap<String, List<Identity>>();
        for (Identity identity : identities) {
            expected.put(identity.key(), identity);
            List<Identity> volume = byVolume.get(identity.volume);
            if (volume == null) {
                volume = new ArrayList<Identity>();
                byVolume.put(identity.volume, volume);
            }
            volume.add(identity);
        }
        Map<String, Location> result = new HashMap<String, Location>(Math.min(identities.size(), 16384));
        try {
            SQLiteDatabase database = getReadableDatabase();
            if (identities.size() >= 1000) {
                Cursor cursor = database.query("locations", new String[] {
                    "volume", "media_id", "media_version", "change_token",
                    "has_gps", "latitude", "longitude"
                }, null, null, null, null, null);
                try {
                    while (cursor.moveToNext()) {
                        String volume = cursor.getString(0);
                        long mediaId = cursor.getLong(1);
                        Identity identity = expected.get(Identity.key(volume, mediaId));
                        if (identity == null
                                || !identity.mediaVersion.equals(cursor.getString(2))
                                || !identity.changeToken.equals(cursor.getString(3))) continue;
                        int gpsValue = cursor.getInt(4);
                        if (gpsValue != 0 && gpsValue != 1) continue;
                        boolean hasGps = gpsValue == 1;
                        if (hasGps && (cursor.isNull(5) || cursor.isNull(6))) continue;
                        double latitude = hasGps ? cursor.getDouble(5) : 0.0d;
                        double longitude = hasGps ? cursor.getDouble(6) : 0.0d;
                        if (hasGps && !validCoordinates(latitude, longitude)) continue;
                        result.put(identity.key(), new Location(hasGps, latitude, longitude));
                    }
                } finally {
                    cursor.close();
                }
                return result;
            }
            for (Map.Entry<String, List<Identity>> volumeEntry : byVolume.entrySet()) {
                List<Identity> volumeIdentities = volumeEntry.getValue();
                for (int start = 0; start < volumeIdentities.size(); start += QUERY_CHUNK) {
                    int end = Math.min(start + QUERY_CHUNK, volumeIdentities.size());
                    StringBuilder selection = new StringBuilder("volume=? AND media_id IN (");
                    String[] arguments = new String[end - start + 1];
                    arguments[0] = volumeEntry.getKey();
                    for (int index = start; index < end; index++) {
                        if (index > start) selection.append(',');
                        selection.append('?');
                        arguments[index - start + 1] = Long.toString(volumeIdentities.get(index).mediaId);
                    }
                    selection.append(')');
                    Cursor cursor = database.query("locations", new String[] {
                        "volume", "media_id", "media_version", "change_token",
                        "has_gps", "latitude", "longitude"
                    }, selection.toString(), arguments, null, null, null);
                    try {
                        while (cursor.moveToNext()) {
                            String volume = cursor.getString(0);
                            long mediaId = cursor.getLong(1);
                            Identity identity = expected.get(Identity.key(volume, mediaId));
                            if (identity == null
                                    || !identity.mediaVersion.equals(cursor.getString(2))
                                    || !identity.changeToken.equals(cursor.getString(3))) continue;
                            int gpsValue = cursor.getInt(4);
                            if (gpsValue != 0 && gpsValue != 1) continue;
                            boolean hasGps = gpsValue == 1;
                            if (hasGps && (cursor.isNull(5) || cursor.isNull(6))) continue;
                            double latitude = hasGps ? cursor.getDouble(5) : 0.0d;
                            double longitude = hasGps ? cursor.getDouble(6) : 0.0d;
                            if (hasGps && !validCoordinates(latitude, longitude)) continue;
                            result.put(identity.key(), new Location(hasGps, latitude, longitude));
                        }
                    } finally {
                        cursor.close();
                    }
                }
            }
        } catch (RuntimeException ignored) {
            // A corrupt, locked, or unavailable cache must never block original-image reads.
            return Collections.emptyMap();
        } finally {
            endRead();
        }
        return result;
    }

    void writeAsync(final Identity identity, final Location location, final Guard guard) {
        writeBatchAsync(Collections.singletonList(new Entry(identity, location)), guard);
    }

    void writeBatchAsync(final List<Entry> entries, final Guard guard) {
        if (entries.isEmpty()) return;
        final List<Entry> safeEntries = new ArrayList<Entry>(entries);
        final long expectedEpoch = writeEpoch;
        try {
            executor.execute(new Runnable() {
                @Override public void run() {
                    if (guard.active() && expectedEpoch == writeEpoch) {
                        writeBatch(safeEntries, guard, expectedEpoch);
                    }
                }
            });
        } catch (RuntimeException ignored) {
            // The owning library was cleared while this result was being completed.
        }
    }

    void writeBackfillBatch(List<Entry> entries, Guard guard) {
        if (entries.isEmpty() || !beginRead()) return;
        try { writeBatch(entries, guard, writeEpoch); }
        finally { endRead(); }
    }

    private void writeBatch(List<Entry> entries, Guard guard, long expectedEpoch) {
        SQLiteDatabase database = null;
        try {
            database = getWritableDatabase();
            database.beginTransaction();
            for (Entry entry : entries) {
                if (!guard.active() || expectedEpoch != writeEpoch) return;
                ContentValues values = new ContentValues();
                values.put("volume", entry.identity.volume);
                values.put("media_id", entry.identity.mediaId);
                values.put("media_version", entry.identity.mediaVersion);
                values.put("change_token", entry.identity.changeToken);
                values.put("has_gps", entry.location.hasGps ? 1 : 0);
                if (entry.location.hasGps) {
                    values.put("latitude", entry.location.latitude);
                    values.put("longitude", entry.location.longitude);
                } else {
                    values.putNull("latitude");
                    values.putNull("longitude");
                }
                database.insertWithOnConflict(
                        "locations", null, values, SQLiteDatabase.CONFLICT_REPLACE);
            }
            if (guard.active() && expectedEpoch == writeEpoch) database.setTransactionSuccessful();
        } catch (RuntimeException ignored) {
            // Persistence is an optimization; the current request still has its EXIF result.
        } finally {
            if (database != null && database.inTransaction()) database.endTransaction();
        }
    }

    void cleanupAsync(final List<Identity> snapshot, final Set<String> mountedVolumes,
            final Guard guard) {
        final List<Identity> safeSnapshot = new ArrayList<Identity>(snapshot);
        final Set<String> safeVolumes = new HashSet<String>(mountedVolumes);
        final long expectedEpoch = writeEpoch;
        Thread delayThread = new Thread(new Runnable() {
            @Override public void run() {
                try {
                    Thread.sleep(12_000L);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return;
                }
                if (!guard.active() || expectedEpoch != writeEpoch) return;
                try {
                    executor.execute(new Runnable() {
                        @Override public void run() {
                            if (!guard.active() || expectedEpoch != writeEpoch) return;
                            Map<String, Identity> current = new HashMap<String, Identity>();
                            for (Identity identity : safeSnapshot) current.put(identity.key(), identity);
                            SQLiteDatabase database = null;
                            try {
                                database = getWritableDatabase();
                                database.beginTransaction();
                                List<Identity> stale = new ArrayList<Identity>();
                                Cursor cursor = database.query("locations", new String[] {
                                        "volume", "media_id", "media_version", "change_token"
                                }, null, null, null, null, null);
                                try {
                                    while (cursor.moveToNext()) {
                                        if (!guard.active() || expectedEpoch != writeEpoch) return;
                                        String volume = cursor.getString(0);
                                        if (!safeVolumes.contains(volume)) continue;
                                        long mediaId = cursor.getLong(1);
                                        Identity identity = current.get(Identity.key(volume, mediaId));
                                        if (identity == null
                                                || !identity.mediaVersion.equals(cursor.getString(2))
                                                || !identity.changeToken.equals(cursor.getString(3))) {
                                            stale.add(new Identity(volume, mediaId,
                                                    cursor.getString(2), cursor.getString(3)));
                                        }
                                    }
                                } finally {
                                    cursor.close();
                                }
                                for (Identity identity : stale) {
                                    if (!guard.active() || expectedEpoch != writeEpoch) return;
                                    database.delete("locations", "volume=? AND media_id=? "
                                                    + "AND media_version=? AND change_token=?",
                                            new String[] { identity.volume, Long.toString(identity.mediaId),
                                                    identity.mediaVersion, identity.changeToken });
                                }
                                if (guard.active() && expectedEpoch == writeEpoch) database.setTransactionSuccessful();
                            } catch (RuntimeException ignored) {
                                // Cleanup is opportunistic and must not affect the visible library.
                            } finally {
                                if (database != null && database.inTransaction()) database.endTransaction();
                            }
                        }
                    });
                } catch (RuntimeException ignored) {
                    // The owning library was cleared before cleanup could start.
                }
            }
        }, "photo-location-cleanup-delay");
        delayThread.setDaemon(true);
        delayThread.start();
    }

    Status status() {
        if (!beginRead()) throw new IllegalStateException("Location cache closed");
        try {
            SQLiteDatabase database = getReadableDatabase();
            try (Cursor cursor = database.rawQuery(
                    "SELECT COUNT(*), COALESCE(SUM(CASE WHEN has_gps=1 THEN 1 ELSE 0 END),0) FROM locations",
                    null)) {
                if (cursor.moveToFirst()) {
                    return new Status(cursor.getLong(0), cursor.getLong(1), databaseBytes());
                }
            }
        } finally {
            endRead();
        }
        throw new IllegalStateException("Location cache count unavailable");
    }

    void clearAsync(final Completion completion) {
        final long clearEpoch;
        synchronized (lifecycleLock) {
            if (closing) {
                completion.complete(false);
                return;
            }
            clearEpoch = ++writeEpoch;
        }
        try {
            executor.execute(new Runnable() {
                @Override public void run() {
                    boolean cleared = false;
                    try {
                        SQLiteDatabase database = getWritableDatabase();
                        database.beginTransaction();
                        try {
                            if (clearEpoch != writeEpoch) return;
                            database.delete("locations", null, null);
                            if (clearEpoch == writeEpoch) {
                                database.setTransactionSuccessful();
                                cleared = true;
                            }
                        } finally {
                            database.endTransaction();
                        }
                    } catch (RuntimeException ignored) {
                        // The caller reports failure and keeps the current session invalidated.
                    } finally {
                        completion.complete(cleared);
                    }
                }
            });
        } catch (RuntimeException rejected) {
            completion.complete(false);
        }
    }

    private long databaseBytes() {
        long bytes = databaseFile.isFile() ? databaseFile.length() : 0L;
        File wal = new File(databaseFile.getPath() + "-wal");
        if (wal.isFile()) bytes += wal.length();
        return bytes;
    }

    void shutdown() {
        synchronized (lifecycleLock) {
            if (closing) return;
            closing = true;
        }
        try {
            executor.execute(new Runnable() {
                @Override public void run() {
                    synchronized (lifecycleLock) {
                        while (activeReads > 0) {
                            try {
                                lifecycleLock.wait();
                            } catch (InterruptedException interrupted) {
                                Thread.currentThread().interrupt();
                                return;
                            }
                        }
                        PhotoLocationCache.this.close();
                    }
                }
            });
        } catch (RuntimeException ignored) {
            // Already shutting down.
        }
        executor.shutdown();
    }

    private boolean beginRead() {
        synchronized (lifecycleLock) {
            if (closing) return false;
            activeReads++;
            return true;
        }
    }

    private void endRead() {
        synchronized (lifecycleLock) {
            activeReads--;
            if (activeReads == 0) lifecycleLock.notifyAll();
        }
    }

    private static boolean validCoordinates(double latitude, double longitude) {
        return !Double.isNaN(latitude) && !Double.isInfinite(latitude)
                && !Double.isNaN(longitude) && !Double.isInfinite(longitude)
                && latitude >= -90.0d && latitude <= 90.0d
                && longitude >= -180.0d && longitude <= 180.0d;
    }

    interface Guard { boolean active(); }
    interface Completion { void complete(boolean success); }

    static final class Status {
        final long locations;
        final long located;
        final long bytes;

        Status(long locations, long located, long bytes) {
            this.locations = locations;
            this.located = located;
            this.bytes = bytes;
        }
    }

    static final class Entry {
        final Identity identity;
        final Location location;

        Entry(Identity identity, Location location) {
            this.identity = identity;
            this.location = location;
        }
    }

    static final class Identity {
        final String volume;
        final long mediaId;
        final String mediaVersion;
        final String changeToken;

        Identity(String volume, long mediaId, String mediaVersion, String changeToken) {
            this.volume = volume;
            this.mediaId = mediaId;
            this.mediaVersion = mediaVersion;
            this.changeToken = changeToken;
        }

        String key() { return key(volume, mediaId); }
        static String key(String volume, long mediaId) { return volume + '\u0000' + mediaId; }
    }

    static final class Location {
        final boolean hasGps;
        final double latitude;
        final double longitude;

        Location(boolean hasGps, double latitude, double longitude) {
            this.hasGps = hasGps;
            this.latitude = latitude;
            this.longitude = longitude;
        }
    }
}
