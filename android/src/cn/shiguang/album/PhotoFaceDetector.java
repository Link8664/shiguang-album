package cn.shiguang.album;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.media.FaceDetector;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.ConcurrentHashMap;

/**
 * Offline, on-device face detector with persistent SQLite caching and per-photo manual overrides.
 *
 * Cache semantics per photo_id:
 * - detectedFace: -1 (not yet scanned), 0 (no face detected), 1 (face detected)
 * - manualOverride: -1 (follow automatic detection), 0 (force show / no mask), 1 (force mask)
 * Effective bubble privacy mask = manualOverride >= 0 ? (manualOverride == 1) : (detectedFace == 1)
 */
final class PhotoFaceDetector {
    private static final String DB_NAME = "photo-face-cache.db";
    /**
     * Bumped to v2 when detector upgraded from 128px cropped thumbnails to 640px full-frame
     * multi-pass (upright + upper-center crop + +/-18 deg tilt + backlit contrast boost) scanning.
     * Upgrading resets stale v1 auto-detections while preserving all user manual overrides.
     */
    private static final int DB_VERSION = 2;
    private static final String TABLE = "photo_faces";

    private static final int PASS1_MAX_EDGE = 640;
    private static final int PASS2_CROP_EDGE = 480;
    private static final int PASS3_TILT_EDGE = 480;
    private static final int PASS4_BRIGHT_EDGE = 480;
    private static final int MAX_FACES = 6;
    private static final float CONFIDENCE_UPRIGHT = 0.30f;
    private static final float CONFIDENCE_CROP = 0.34f;
    private static final float CONFIDENCE_TILT = 0.36f;
    private static final float CONFIDENCE_BRIGHT = 0.35f;
    private static final float MIN_EYE_RATIO = 0.022f;

    static final int UNSET = -1;
    static final int NO = 0;
    static final int YES = 1;

    static final class Record {
        final int detected; // -1, 0, 1
        final int manual;   // -1 (auto), 0 (force show), 1 (force mask)
        final long updatedAt;

        Record(int detected, int manual, long updatedAt) {
            this.detected = detected;
            this.manual = manual;
            this.updatedAt = updatedAt;
        }

        boolean hasEffectiveDecision() {
            return manual != UNSET || detected != UNSET;
        }

        boolean shouldMask() {
            return manual != UNSET ? manual == YES : detected == YES;
        }

        String source() {
            if (manual == YES) return "manual-mask";
            if (manual == NO) return "manual-show";
            if (detected == YES) return "auto-face";
            if (detected == NO) return "auto-clear";
            return "unknown";
        }
    }

    static final class Stats {
        final int totalCached;
        final int autoFaceCount;
        final int autoClearCount;
        final int manualMaskCount;
        final int manualShowCount;

        Stats(int totalCached, int autoFaceCount, int autoClearCount, int manualMaskCount, int manualShowCount) {
            this.totalCached = totalCached;
            this.autoFaceCount = autoFaceCount;
            this.autoClearCount = autoClearCount;
            this.manualMaskCount = manualMaskCount;
            this.manualShowCount = manualShowCount;
        }

        JSONObject toJson() {
            JSONObject json = new JSONObject();
            try {
                json.put("totalCached", totalCached);
                json.put("autoFaceCount", autoFaceCount);
                json.put("autoClearCount", autoClearCount);
                json.put("manualMaskCount", manualMaskCount);
                json.put("manualShowCount", manualShowCount);
                json.put("manualCount", manualMaskCount + manualShowCount);
            } catch (JSONException ignored) { }
            return json;
        }
    }

    private final Database helper;
    private final ConcurrentHashMap<String, Record> memory = new ConcurrentHashMap<>();
    private final Object dbLock = new Object();

    PhotoFaceDetector(Context context) {
        this.helper = new Database(context.getApplicationContext());
    }

    /** Looks up cached record (memory -> SQLite) without triggering detection. */
    Record peek(String photoId) {
        if (photoId == null || photoId.isEmpty()) return null;
        Record cached = memory.get(photoId);
        if (cached != null) return cached;
        synchronized (dbLock) {
            cached = memory.get(photoId);
            if (cached != null) return cached;
            try (Cursor cursor = helper.getReadableDatabase().query(
                    TABLE,
                    new String[]{"detected", "manual", "updated_at"},
                    "photo_id = ?",
                    new String[]{photoId},
                    null, null, null)) {
                if (cursor.moveToFirst()) {
                    Record loaded = new Record(cursor.getInt(0), cursor.getInt(1), cursor.getLong(2));
                    memory.put(photoId, loaded);
                    return loaded;
                }
            } catch (RuntimeException ignored) { }
        }
        return null;
    }

    /**
     * Resolves whether the photo bubble should be masked.
     * Uses cached manual override or cached auto-detection immediately; only runs FaceDetector
     * on the supplied bitmap if neither manual override nor auto-detection exists yet.
     */
    boolean shouldMask(String photoId, Bitmap bitmap) {
        Record existing = peek(photoId);
        if (existing != null && existing.hasEffectiveDecision()) {
            return existing.shouldMask();
        }
        if (bitmap == null || bitmap.isRecycled()) {
            return existing != null && existing.shouldMask();
        }
        boolean foundFace = detectFaceInBitmap(bitmap);
        int manual = existing != null ? existing.manual : UNSET;
        Record updated = new Record(foundFace ? YES : NO, manual, System.currentTimeMillis());
        saveRecord(photoId, updated);
        return updated.shouldMask();
    }

    /**
     * Ensures the photo has a resolved record (scanning the bitmap if needed) and returns it.
     */
    Record inspect(String photoId, Bitmap bitmap) {
        Record existing = peek(photoId);
        if (existing != null && existing.detected != UNSET) {
            return existing;
        }
        if (bitmap == null || bitmap.isRecycled()) {
            return existing != null ? existing : new Record(UNSET, UNSET, 0L);
        }
        boolean foundFace = detectFaceInBitmap(bitmap);
        int manual = existing != null ? existing.manual : UNSET;
        Record updated = new Record(foundFace ? YES : NO, manual, System.currentTimeMillis());
        saveRecord(photoId, updated);
        return updated;
    }

    /**
     * Sets a per-photo manual privacy override:
     * mode = "mask" (force mask), "show" (force show / unmask), "auto" (clear override, follow detector).
     */
    Record setManualOverride(String photoId, String mode) {
        if (photoId == null || photoId.isEmpty()) return new Record(UNSET, UNSET, 0L);
        int manual;
        if ("mask".equals(mode)) manual = YES;
        else if ("show".equals(mode)) manual = NO;
        else manual = UNSET;

        Record existing = peek(photoId);
        int detected = existing != null ? existing.detected : UNSET;
        if (detected == UNSET && manual == UNSET) {
            deleteRecord(photoId);
            return new Record(UNSET, UNSET, 0L);
        }
        Record updated = new Record(detected, manual, System.currentTimeMillis());
        saveRecord(photoId, updated);
        return updated;
    }

    /** Clears auto-detection cache; if keepManual is true, preserves user's per-photo manual overrides. */
    Stats clearCache(boolean keepManual) {
        synchronized (dbLock) {
            try {
                SQLiteDatabase db = helper.getWritableDatabase();
                if (keepManual) {
                    db.delete(TABLE, "manual = ?", new String[]{Integer.toString(UNSET)});
                    ContentValues reset = new ContentValues();
                    reset.put("detected", UNSET);
                    reset.put("updated_at", System.currentTimeMillis());
                    db.update(TABLE, reset, "manual != ?", new String[]{Integer.toString(UNSET)});
                } else {
                    db.delete(TABLE, null, null);
                }
            } catch (RuntimeException ignored) { }
            memory.clear();
        }
        return stats();
    }

    Stats stats() {
        int total = 0;
        int autoFace = 0;
        int autoClear = 0;
        int manualMask = 0;
        int manualShow = 0;
        synchronized (dbLock) {
            try (Cursor cursor = helper.getReadableDatabase().rawQuery(
                    "SELECT COUNT(*), "
                            + "SUM(CASE WHEN detected = 1 THEN 1 ELSE 0 END), "
                            + "SUM(CASE WHEN detected = 0 THEN 1 ELSE 0 END), "
                            + "SUM(CASE WHEN manual = 1 THEN 1 ELSE 0 END), "
                            + "SUM(CASE WHEN manual = 0 THEN 1 ELSE 0 END) "
                            + "FROM " + TABLE,
                    null)) {
                if (cursor.moveToFirst()) {
                    total = cursor.getInt(0);
                    autoFace = cursor.getInt(1);
                    autoClear = cursor.getInt(2);
                    manualMask = cursor.getInt(3);
                    manualShow = cursor.getInt(4);
                }
            } catch (RuntimeException ignored) { }
        }
        return new Stats(total, autoFace, autoClear, manualMask, manualShow);
    }

    JSONObject recordToJson(String photoId, Record record) {
        Record r = record != null ? record : new Record(UNSET, UNSET, 0L);
        JSONObject json = new JSONObject();
        try {
            json.put("id", photoId);
            json.put("masked", r.shouldMask());
            json.put("detected", r.detected == YES ? true : r.detected == NO ? false : JSONObject.NULL);
            json.put("manual", r.manual == YES ? "mask" : r.manual == NO ? "show" : "auto");
            json.put("source", r.source());
        } catch (JSONException ignored) { }
        return json;
    }

    void close() {
        synchronized (dbLock) {
            memory.clear();
            try { helper.close(); } catch (RuntimeException ignored) { }
        }
    }

    private void saveRecord(String photoId, Record record) {
        if (photoId == null || photoId.isEmpty()) return;
        memory.put(photoId, record);
        synchronized (dbLock) {
            try {
                ContentValues values = new ContentValues();
                values.put("photo_id", photoId);
                values.put("detected", record.detected);
                values.put("manual", record.manual);
                values.put("updated_at", record.updatedAt);
                helper.getWritableDatabase().insertWithOnConflict(
                        TABLE, null, values, SQLiteDatabase.CONFLICT_REPLACE);
            } catch (RuntimeException ignored) { }
        }
    }

    private void deleteRecord(String photoId) {
        memory.remove(photoId);
        synchronized (dbLock) {
            try {
                helper.getWritableDatabase().delete(TABLE, "photo_id = ?", new String[]{photoId});
            } catch (RuntimeException ignored) { }
        }
    }

    /**
     * Multi-pass high-recall detection on full-aspect upright bitmaps (short-circuits on first match):
     * 1. Full frame upright (up to 640px)
     * 2. Upper-center 68% zoom crop (catches distant/full-body portraits)
     * 3. +/-18 degree head-tilt scans (catches tilted selfies & candid shots)
     * 4. Brightened / contrast-boosted upright scan (catches backlit & low-light portraits)
     */
    static boolean detectFaceInBitmap(Bitmap source) {
        if (source == null || source.isRecycled()) return false;
        int srcW = source.getWidth();
        int srcH = source.getHeight();
        if (srcW < 32 || srcH < 32) return false;

        try {
            // Pass 1: Full frame upright at up to 640px
            Bitmap full = renderRgb565(source, new Rect(0, 0, srcW, srcH), PASS1_MAX_EDGE, null);
            if (full != null) {
                try {
                    if (findFace(full, CONFIDENCE_UPRIGHT)) return true;
                } finally {
                    full.recycle();
                }
            }

            // Pass 2: Upper-center crop zoomed to 480px for full-body / travel shots
            if (Math.max(srcW, srcH) >= 240) {
                int cropW = Math.round(srcW * 0.72f);
                int cropH = Math.round(srcH * 0.68f);
                int left = Math.max(0, (srcW - cropW) / 2);
                int top = Math.max(0, Math.round(srcH * 0.04f));
                Rect cropRect = new Rect(left, top, Math.min(srcW, left + cropW), Math.min(srcH, top + cropH));
                Bitmap cropped = renderRgb565(source, cropRect, PASS2_CROP_EDGE, null);
                if (cropped != null) {
                    try {
                        if (findFace(cropped, CONFIDENCE_CROP)) return true;
                    } finally {
                        cropped.recycle();
                    }
                }
            }

            // Pass 3: Slight head roll (+18 deg and -18 deg) for tilted selfies & candid angles
            for (float angle : new float[]{18f, -18f}) {
                Bitmap tilted = renderRotatedRgb565(source, PASS3_TILT_EDGE, angle);
                if (tilted != null) {
                    try {
                        if (findFace(tilted, CONFIDENCE_TILT)) return true;
                    } finally {
                        tilted.recycle();
                    }
                }
            }

            // Pass 4: Backlit / low-light contrast & lift boost
            ColorMatrix boost = new ColorMatrix(new float[]{
                    1.22f, 0f,    0f,    0f, 18f,
                    0f,    1.22f, 0f,    0f, 18f,
                    0f,    0f,    1.22f, 0f, 18f,
                    0f,    0f,    0f,    1f, 0f,
            });
            Paint boostPaint = new Paint(Paint.FILTER_BITMAP_FLAG);
            boostPaint.setColorFilter(new ColorMatrixColorFilter(boost));
            Bitmap bright = renderRgb565(source, new Rect(0, 0, srcW, srcH), PASS4_BRIGHT_EDGE, boostPaint);
            if (bright != null) {
                try {
                    if (findFace(bright, CONFIDENCE_BRIGHT)) return true;
                } finally {
                    bright.recycle();
                }
            }
            return false;
        } catch (RuntimeException | OutOfMemoryError ignored) {
            return false;
        }
    }

    private static Bitmap renderRgb565(Bitmap source, Rect srcRect, int maxEdge, Paint customPaint) {
        int rectW = srcRect.width();
        int rectH = srcRect.height();
        if (rectW < 24 || rectH < 24) return null;
        float scale = Math.min(1f, (float) maxEdge / Math.max(rectW, rectH));
        // If cropping a smaller region, gently upscale up to 1.35x so distant eyes exceed FaceDetector's 20px floor.
        if (srcRect.width() < source.getWidth() && Math.max(rectW, rectH) < maxEdge) {
            scale = Math.min(1.35f, (float) maxEdge / Math.max(rectW, rectH));
        }
        int dstW = Math.max(24, Math.round(rectW * scale) & ~1);
        int dstH = Math.max(24, Math.round(rectH * scale));
        Bitmap rgb565 = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.RGB_565);
        Canvas canvas = new Canvas(rgb565);
        Paint paint = customPaint != null ? customPaint : new Paint(Paint.FILTER_BITMAP_FLAG);
        canvas.drawBitmap(source, srcRect, new Rect(0, 0, dstW, dstH), paint);
        return rgb565;
    }

    private static Bitmap renderRotatedRgb565(Bitmap source, int maxEdge, float degrees) {
        int srcW = source.getWidth();
        int srcH = source.getHeight();
        float scale = Math.min(1f, (float) maxEdge / Math.max(srcW, srcH));
        int dstW = Math.max(24, Math.round(srcW * scale) & ~1);
        int dstH = Math.max(24, Math.round(srcH * scale));
        Bitmap rgb565 = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.RGB_565);
        Canvas canvas = new Canvas(rgb565);
        canvas.drawColor(0xff404040);
        Matrix matrix = new Matrix();
        matrix.postTranslate(-srcW * 0.5f, -srcH * 0.5f);
        matrix.postScale(scale, scale);
        matrix.postRotate(degrees);
        matrix.postTranslate(dstW * 0.5f, dstH * 0.5f);
        Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
        canvas.drawBitmap(source, matrix, paint);
        return rgb565;
    }

    private static boolean findFace(Bitmap rgb565, float minConfidence) {
        int w = rgb565.getWidth();
        int h = rgb565.getHeight();
        if (w < 24 || h < 24 || (w & 1) != 0) return false;
        FaceDetector detector = new FaceDetector(w, h, MAX_FACES);
        FaceDetector.Face[] faces = new FaceDetector.Face[MAX_FACES];
        int count = detector.findFaces(rgb565, faces);
        float minEyeDist = Math.max(8f, Math.min(w, h) * MIN_EYE_RATIO);
        for (int i = 0; i < count; i++) {
            FaceDetector.Face face = faces[i];
            if (face != null
                    && face.confidence() >= minConfidence
                    && face.eyesDistance() >= minEyeDist) {
                return true;
            }
        }
        return false;
    }

    private static final class Database extends SQLiteOpenHelper {
        Database(Context context) {
            super(context, DB_NAME, null, DB_VERSION);
        }

        @Override public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE IF NOT EXISTS " + TABLE + " ("
                    + "photo_id TEXT PRIMARY KEY, "
                    + "detected INTEGER NOT NULL DEFAULT -1, "
                    + "manual INTEGER NOT NULL DEFAULT -1, "
                    + "updated_at INTEGER NOT NULL DEFAULT 0)");
        }

        @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            onCreate(db);
            if (oldVersion < 2) {
                // Re-scan old 128px auto-detections at 640px multi-pass while preserving manual overrides.
                db.delete(TABLE, "manual = ?", new String[]{Integer.toString(UNSET)});
                ContentValues reset = new ContentValues();
                reset.put("detected", UNSET);
                db.update(TABLE, reset, "manual != ?", new String[]{Integer.toString(UNSET)});
            }
        }
    }
}
