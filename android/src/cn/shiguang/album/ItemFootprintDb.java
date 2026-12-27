package cn.shiguang.album;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Isolated SQLite storage for the Item Footprint PoC (item-footprints.db).
 * Never touches Shiguang's original album, location cache, weather, or trail tables.
 */
final class ItemFootprintDb extends SQLiteOpenHelper {
    private static final String DATABASE_NAME = "item-footprints.db";
    private static final int DATABASE_VERSION = 2;
    private final File dbFile;

    ItemFootprintDb(Context context) {
        super(context.getApplicationContext(), DATABASE_NAME, null, DATABASE_VERSION);
        this.dbFile = context.getApplicationContext().getDatabasePath(DATABASE_NAME);
        try {
            setWriteAheadLoggingEnabled(true);
        } catch (RuntimeException ignored) {
            // WAL fallback to default journal mode is safe.
        }
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE photo_ref ("
                + "photo_id TEXT PRIMARY KEY,"
                + "source_uri TEXT NOT NULL,"
                + "source_kind TEXT NOT NULL,"
                + "revision TEXT NOT NULL,"
                + "taken_at INTEGER,"
                + "local_date TEXT,"
                + "time_source TEXT NOT NULL,"
                + "lat REAL,"
                + "lon REAL,"
                + "crs TEXT,"
                + "coord_source TEXT,"
                + "access_state TEXT NOT NULL,"
                + "width INTEGER NOT NULL DEFAULT 0,"
                + "height INTEGER NOT NULL DEFAULT 0,"
                + "display_name TEXT,"
                + "added_at INTEGER NOT NULL,"
                + "updated_at INTEGER NOT NULL)");

        db.execSQL("CREATE TABLE region ("
                + "region_id TEXT PRIMARY KEY,"
                + "photo_id TEXT NOT NULL,"
                + "box_left REAL NOT NULL,"
                + "box_top REAL NOT NULL,"
                + "box_right REAL NOT NULL,"
                + "box_bottom REAL NOT NULL,"
                + "source TEXT NOT NULL,"
                + "person_tag TEXT NOT NULL DEFAULT 'unknown',"
                + "category TEXT NOT NULL DEFAULT 'upper_garment',"
                + "mask_path TEXT,"
                + "quality TEXT NOT NULL DEFAULT 'ok',"
                + "note TEXT,"
                + "revision INTEGER NOT NULL DEFAULT 1,"
                + "created_at INTEGER NOT NULL,"
                + "updated_at INTEGER NOT NULL,"
                + "person_cluster_id TEXT,"
                + "face_id TEXT)");
        db.execSQL("CREATE INDEX idx_region_photo ON region(photo_id)");

        db.execSQL("CREATE TABLE feature ("
                + "region_id TEXT NOT NULL,"
                + "region_revision INTEGER NOT NULL,"
                + "pipeline_version TEXT NOT NULL,"
                + "dim INTEGER NOT NULL,"
                + "vector_blob BLOB NOT NULL,"
                + "histogram_blob BLOB NOT NULL,"
                + "created_at INTEGER NOT NULL,"
                + "PRIMARY KEY(region_id, region_revision, pipeline_version))");
        db.execSQL("CREATE INDEX idx_feature_pipeline ON feature(pipeline_version)");

        db.execSQL("CREATE TABLE item ("
                + "item_id TEXT PRIMARY KEY,"
                + "name TEXT NOT NULL,"
                + "cover_region_id TEXT,"
                + "created_at INTEGER NOT NULL,"
                + "updated_at INTEGER NOT NULL)");

        db.execSQL("CREATE TABLE item_region ("
                + "item_id TEXT NOT NULL,"
                + "region_id TEXT NOT NULL,"
                + "decision TEXT NOT NULL,"
                + "updated_at INTEGER NOT NULL,"
                + "PRIMARY KEY(item_id, region_id))");
        db.execSQL("CREATE INDEX idx_item_region_region ON item_region(region_id)");

        db.execSQL("CREATE TABLE scan_task ("
                + "photo_id TEXT NOT NULL,"
                + "source_revision TEXT NOT NULL,"
                + "pipeline_version TEXT NOT NULL,"
                + "state TEXT NOT NULL,"
                + "reason TEXT,"
                + "attempts INTEGER NOT NULL DEFAULT 0,"
                + "updated_at INTEGER NOT NULL,"
                + "PRIMARY KEY(photo_id, source_revision, pipeline_version))");
        db.execSQL("CREATE INDEX idx_scan_task_state ON scan_task(pipeline_version, state)");

        createPeopleWardrobeTables(db);
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) {
            ensureColumnExists(db, "region", "person_cluster_id", "TEXT");
            ensureColumnExists(db, "region", "face_id", "TEXT");
            createPeopleWardrobeTables(db);
        }
    }

    private static void createPeopleWardrobeTables(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS person_cluster ("
                + "cluster_id TEXT PRIMARY KEY,"
                + "name TEXT NOT NULL DEFAULT '',"
                + "is_me INTEGER NOT NULL DEFAULT 0,"
                + "is_ignored INTEGER NOT NULL DEFAULT 0,"
                + "is_pinned INTEGER NOT NULL DEFAULT 0,"
                + "cover_face_id TEXT,"
                + "centroid_blob BLOB,"
                + "face_count INTEGER NOT NULL DEFAULT 0,"
                + "created_at INTEGER NOT NULL,"
                + "updated_at INTEGER NOT NULL)");

        db.execSQL("CREATE TABLE IF NOT EXISTS face_detection ("
                + "face_id TEXT PRIMARY KEY,"
                + "photo_id TEXT NOT NULL,"
                + "photo_revision TEXT NOT NULL,"
                + "box_left REAL NOT NULL,"
                + "box_top REAL NOT NULL,"
                + "box_right REAL NOT NULL,"
                + "box_bottom REAL NOT NULL,"
                + "landmarks_json TEXT,"
                + "confidence REAL NOT NULL,"
                + "embedding_blob BLOB NOT NULL,"
                + "cluster_id TEXT,"
                + "assigned_by TEXT NOT NULL DEFAULT 'auto',"
                + "excluded INTEGER NOT NULL DEFAULT 0,"
                + "created_at INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_face_photo ON face_detection(photo_id)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_face_cluster ON face_detection(cluster_id, excluded)");

        db.execSQL("CREATE TABLE IF NOT EXISTS photo_face_scan ("
                + "photo_id TEXT NOT NULL,"
                + "photo_revision TEXT NOT NULL,"
                + "state TEXT NOT NULL,"
                + "face_count INTEGER NOT NULL DEFAULT 0,"
                + "scanned_at INTEGER NOT NULL,"
                + "PRIMARY KEY(photo_id, photo_revision))");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_face_scan_state ON photo_face_scan(state)");

        db.execSQL("CREATE TABLE IF NOT EXISTS person_wardrobe_scan ("
                + "cluster_id TEXT NOT NULL,"
                + "photo_id TEXT NOT NULL,"
                + "photo_revision TEXT NOT NULL,"
                + "state TEXT NOT NULL,"
                + "cutout_count INTEGER NOT NULL DEFAULT 0,"
                + "scanned_at INTEGER NOT NULL,"
                + "PRIMARY KEY(cluster_id, photo_id, photo_revision))");

        db.execSQL("CREATE TABLE IF NOT EXISTS tryon_outfit ("
                + "outfit_id TEXT PRIMARY KEY,"
                + "name TEXT NOT NULL,"
                + "base_photo_id TEXT,"
                + "mode TEXT NOT NULL,"
                + "layers_json TEXT NOT NULL,"
                + "preview_file TEXT NOT NULL,"
                + "created_at INTEGER NOT NULL)");

        db.execSQL("CREATE INDEX IF NOT EXISTS idx_region_cluster ON region(person_cluster_id)");
    }

    private static void ensureColumnExists(SQLiteDatabase db, String table, String column, String type) {
        Cursor c = db.rawQuery("PRAGMA table_info(" + table + ")", null);
        boolean found = false;
        try {
            while (c.moveToNext()) {
                if (column.equalsIgnoreCase(c.getString(1))) {
                    found = true;
                    break;
                }
            }
        } finally {
            c.close();
        }
        if (!found) {
            db.execSQL("ALTER TABLE " + table + " ADD COLUMN " + column + " " + type);
        }
    }

    static final class PhotoRow {
        final String photoId;
        final String sourceUri;
        final String sourceKind;
        final String revision;
        final Long takenAt;
        final String localDate;
        final String timeSource;
        final Double lat;
        final Double lon;
        final String crs;
        final String coordSource;
        final String accessState;
        final int width;
        final int height;
        final String displayName;
        final long addedAt;
        final long updatedAt;

        PhotoRow(String photoId, String sourceUri, String sourceKind, String revision,
                Long takenAt, String localDate, String timeSource, Double lat, Double lon,
                String crs, String coordSource, String accessState, int width, int height,
                String displayName, long addedAt, long updatedAt) {
            this.photoId = photoId;
            this.sourceUri = sourceUri;
            this.sourceKind = sourceKind;
            this.revision = revision;
            this.takenAt = takenAt;
            this.localDate = localDate;
            this.timeSource = timeSource;
            this.lat = lat;
            this.lon = lon;
            this.crs = crs;
            this.coordSource = coordSource;
            this.accessState = accessState;
            this.width = width;
            this.height = height;
            this.displayName = displayName;
            this.addedAt = addedAt;
            this.updatedAt = updatedAt;
        }
    }

    static final class RegionRow {
        final String regionId;
        final String photoId;
        final float left;
        final float top;
        final float right;
        final float bottom;
        final String source;
        final String personTag;
        final String category;
        final String maskPath;
        final String quality;
        final String note;
        final int revision;
        final long createdAt;
        final long updatedAt;

        RegionRow(String regionId, String photoId, float left, float top, float right, float bottom,
                String source, String personTag, String category, String maskPath, String quality,
                String note, int revision, long createdAt, long updatedAt) {
            this.regionId = regionId;
            this.photoId = photoId;
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
            this.source = source;
            this.personTag = personTag;
            this.category = category;
            this.maskPath = maskPath;
            this.quality = quality;
            this.note = note;
            this.revision = revision;
            this.createdAt = createdAt;
            this.updatedAt = updatedAt;
        }
    }

    static final class FeatureRow {
        final String regionId;
        final int regionRevision;
        final String pipelineVersion;
        final int dim;
        final float[] vector;
        final float[] histogram;

        FeatureRow(String regionId, int regionRevision, String pipelineVersion, int dim,
                float[] vector, float[] histogram) {
            this.regionId = regionId;
            this.regionRevision = regionRevision;
            this.pipelineVersion = pipelineVersion;
            this.dim = dim;
            this.vector = vector;
            this.histogram = histogram;
        }
    }

    static final class ItemRow {
        final String itemId;
        final String name;
        final String coverRegionId;
        final long createdAt;
        final long updatedAt;

        ItemRow(String itemId, String name, String coverRegionId, long createdAt, long updatedAt) {
            this.itemId = itemId;
            this.name = name;
            this.coverRegionId = coverRegionId;
            this.createdAt = createdAt;
            this.updatedAt = updatedAt;
        }
    }

    static final class ItemRegionRow {
        final String itemId;
        final String regionId;
        final String decision;
        final long updatedAt;

        ItemRegionRow(String itemId, String regionId, String decision, long updatedAt) {
            this.itemId = itemId;
            this.regionId = regionId;
            this.decision = decision;
            this.updatedAt = updatedAt;
        }
    }

    static final class ScanTaskRow {
        final String photoId;
        final String sourceRevision;
        final String pipelineVersion;
        final String state;
        final String reason;
        final int attempts;
        final long updatedAt;

        ScanTaskRow(String photoId, String sourceRevision, String pipelineVersion, String state,
                String reason, int attempts, long updatedAt) {
            this.photoId = photoId;
            this.sourceRevision = sourceRevision;
            this.pipelineVersion = pipelineVersion;
            this.state = state;
            this.reason = reason;
            this.attempts = attempts;
            this.updatedAt = updatedAt;
        }
    }

    static final class NewRegionWithFeature {
        final RegionRow region;
        final float[] vector;
        final float[] histogram;

        NewRegionWithFeature(RegionRow region, float[] vector, float[] histogram) {
            this.region = region;
            this.vector = vector;
            this.histogram = histogram;
        }
    }

    synchronized boolean upsertPhotoAndQueueTask(PhotoRow row, String pipelineVersion, boolean enqueueIfMissing) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            PhotoRow existing = getPhotoLocked(db, row.photoId);
            boolean isNew = existing == null;
            String effectiveAccess = row.accessState;
            if (existing != null && !existing.revision.equals(row.revision) && "ok".equals(effectiveAccess)) {
                // Source file changed: pause counting old confirmed links until re-verified.
                if (hasConfirmedLinkForPhotoLocked(db, row.photoId)) {
                    effectiveAccess = "changed";
                }
            }
            ContentValues cv = new ContentValues();
            cv.put("photo_id", row.photoId);
            cv.put("source_uri", row.sourceUri);
            cv.put("source_kind", row.sourceKind);
            cv.put("revision", row.revision);
            if (row.takenAt != null) cv.put("taken_at", row.takenAt); else cv.putNull("taken_at");
            if (row.localDate != null) cv.put("local_date", row.localDate); else cv.putNull("local_date");
            cv.put("time_source", row.timeSource);
            if (row.lat != null && row.lon != null) {
                cv.put("lat", row.lat);
                cv.put("lon", row.lon);
            } else {
                cv.putNull("lat");
                cv.putNull("lon");
            }
            if (row.crs != null) cv.put("crs", row.crs); else cv.putNull("crs");
            if (row.coordSource != null) cv.put("coord_source", row.coordSource); else cv.putNull("coord_source");
            cv.put("access_state", effectiveAccess);
            cv.put("width", row.width > 0 ? row.width : (existing != null ? existing.width : 0));
            cv.put("height", row.height > 0 ? row.height : (existing != null ? existing.height : 0));
            if (row.displayName != null) cv.put("display_name", row.displayName);
            else if (existing != null && existing.displayName != null) cv.put("display_name", existing.displayName);
            else cv.putNull("display_name");
            cv.put("added_at", existing != null ? existing.addedAt : (row.addedAt > 0L ? row.addedAt : now));
            cv.put("updated_at", now);
            db.insertWithOnConflict("photo_ref", null, cv, SQLiteDatabase.CONFLICT_REPLACE);

            if (enqueueIfMissing) {
                if (!"ok".equals(effectiveAccess) && !"changed".equals(effectiveAccess)) {
                    putScanTaskLocked(db, row.photoId, row.revision, pipelineVersion,
                            "skipped", accessStateReason(effectiveAccess), 0, now);
                } else {
                    ScanTaskRow task = getScanTaskLocked(db, row.photoId, row.revision, pipelineVersion);
                    if (task == null) {
                        putScanTaskLocked(db, row.photoId, row.revision, pipelineVersion,
                                "queued", null, 0, now);
                    }
                }
            }
            db.setTransactionSuccessful();
            return isNew;
        } finally {
            db.endTransaction();
        }
    }

    private static String accessStateReason(String state) {
        if ("local_unavailable".equals(state)) return "本地不可用（可能为未下载的云端照片）";
        if ("revoked".equals(state)) return "读取授权已失效，请重新选择或清除索引";
        if ("deleted".equals(state)) return "原照片已被删除或移动";
        if ("changed".equals(state)) return "原照片已修改，需重新核对";
        return "照片当前不可读";
    }

    synchronized void updatePhotoAccessState(String photoId, String accessState, String reason, String pipelineVersion) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            PhotoRow existing = getPhotoLocked(db, photoId);
            if (existing == null) {
                db.setTransactionSuccessful();
                return;
            }
            ContentValues cv = new ContentValues();
            cv.put("access_state", accessState);
            cv.put("updated_at", now);
            db.update("photo_ref", cv, "photo_id=?", new String[]{photoId});
            if (!"ok".equals(accessState) && pipelineVersion != null) {
                putScanTaskLocked(db, photoId, existing.revision, pipelineVersion,
                        "skipped", reason != null ? reason : accessStateReason(accessState), 1, now);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized void updatePhotoDimensionsAndMetadata(String photoId, int width, int height,
            Long takenAt, String localDate, String timeSource, Double lat, Double lon, String crs, String coordSource) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        if (width > 0) cv.put("width", width);
        if (height > 0) cv.put("height", height);
        if (takenAt != null) cv.put("taken_at", takenAt);
        if (localDate != null) cv.put("local_date", localDate);
        if (timeSource != null) cv.put("time_source", timeSource);
        if (lat != null && lon != null) {
            cv.put("lat", lat);
            cv.put("lon", lon);
            cv.put("crs", crs != null ? crs : "WGS84");
            if (coordSource != null) cv.put("coord_source", coordSource);
        }
        cv.put("updated_at", System.currentTimeMillis());
        db.update("photo_ref", cv, "photo_id=?", new String[]{photoId});
    }

    synchronized int recoverStaleRunningTasks(String pipelineVersion) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("state", "queued");
        cv.put("updated_at", System.currentTimeMillis());
        return db.update("scan_task", cv, "pipeline_version=? AND state='running'",
                new String[]{pipelineVersion});
    }

    synchronized int requeuePendingOrFailed(String pipelineVersion, boolean includeNeedsInput) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        int count = 0;
        db.beginTransaction();
        try {
            List<PhotoRow> photos = listPhotosLocked(db);
            for (PhotoRow p : photos) {
                if (!"ok".equals(p.accessState) && !"changed".equals(p.accessState)) continue;
                ScanTaskRow t = getScanTaskLocked(db, p.photoId, p.revision, pipelineVersion);
                if (t == null || "failed".equals(t.state) || (includeNeedsInput && "needs_input".equals(t.state))) {
                    putScanTaskLocked(db, p.photoId, p.revision, pipelineVersion,
                            "queued", null, t == null ? 0 : t.attempts, now);
                    count++;
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return count;
    }

    synchronized PhotoRow claimNextQueuedPhoto(String pipelineVersion) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            Cursor c = db.rawQuery(
                    "SELECT t.photo_id, t.source_revision, t.attempts FROM scan_task t "
                            + "JOIN photo_ref p ON p.photo_id = t.photo_id AND p.revision = t.source_revision "
                            + "WHERE t.pipeline_version=? AND t.state='queued' "
                            + "ORDER BY p.added_at ASC LIMIT 1",
                    new String[]{pipelineVersion});
            String photoId = null;
            String revision = null;
            int attempts = 0;
            try {
                if (c.moveToFirst()) {
                    photoId = c.getString(0);
                    revision = c.getString(1);
                    attempts = c.getInt(2);
                }
            } finally {
                c.close();
            }
            if (photoId == null) {
                db.setTransactionSuccessful();
                return null;
            }
            putScanTaskLocked(db, photoId, revision, pipelineVersion,
                    "running", null, attempts + 1, System.currentTimeMillis());
            PhotoRow row = getPhotoLocked(db, photoId);
            db.setTransactionSuccessful();
            return row;
        } finally {
            db.endTransaction();
        }
    }

    /**
     * Atomically writes auto-detected regions (without overwriting manual regions),
     * their features, and the photo's scan task completion state in a single transaction.
     */
    synchronized void commitAutoScanTransaction(
            String photoId,
            String sourceRevision,
            String pipelineVersion,
            int decodedWidth,
            int decodedHeight,
            List<NewRegionWithFeature> autoRegions,
            List<NewRegionWithFeature> manualFeaturesToWrite,
            String finalState,
            String reason) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            if (decodedWidth > 0 && decodedHeight > 0) {
                ContentValues pcv = new ContentValues();
                pcv.put("width", decodedWidth);
                pcv.put("height", decodedHeight);
                pcv.put("updated_at", now);
                db.update("photo_ref", pcv, "photo_id=?", new String[]{photoId});
            }

            // Write newly computed features for existing manual regions first.
            if (manualFeaturesToWrite != null) {
                for (NewRegionWithFeature item : manualFeaturesToWrite) {
                    writeFeatureLocked(db, item.region.regionId, item.region.revision,
                            pipelineVersion, item.vector, item.histogram, now);
                }
            }

            // Replace unconfirmed auto regions ONLY; never overwrite manual regions or confirmed auto regions.
            if (autoRegions != null) {
                List<String> staleAutoIds = new ArrayList<String>();
                Cursor c = db.rawQuery(
                        "SELECT r.region_id FROM region r "
                                + "WHERE r.photo_id=? AND r.source='auto_pose' "
                                + "AND NOT EXISTS (SELECT 1 FROM item_region ir WHERE ir.region_id = r.region_id)",
                        new String[]{photoId});
                try {
                    while (c.moveToNext()) staleAutoIds.add(c.getString(0));
                } finally {
                    c.close();
                }
                for (String oldId : staleAutoIds) {
                    db.delete("feature", "region_id=?", new String[]{oldId});
                    db.delete("region", "region_id=?", new String[]{oldId});
                }

                for (NewRegionWithFeature item : autoRegions) {
                    insertRegionLocked(db, item.region);
                    writeFeatureLocked(db, item.region.regionId, item.region.revision,
                            pipelineVersion, item.vector, item.histogram, now);
                }
            }

            ScanTaskRow cur = getScanTaskLocked(db, photoId, sourceRevision, pipelineVersion);
            int attempts = cur != null ? Math.max(1, cur.attempts) : 1;
            putScanTaskLocked(db, photoId, sourceRevision, pipelineVersion, finalState, reason, attempts, now);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    /**
     * Inserts or updates a manual region and its feature atomically, and marks the photo done
     * for the current pipeline so manual cropping immediately makes a photo searchable.
     */
    synchronized RegionRow saveManualRegionWithFeature(
            String photoId,
            String existingRegionId,
            ItemFootprintMath.Box box,
            String personTag,
            String category,
            String pipelineVersion,
            float[] vector,
            float[] histogram,
            int decodedWidth,
            int decodedHeight) {
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            PhotoRow photo = getPhotoLocked(db, photoId);
            if (photo == null) throw new IllegalArgumentException("Unknown photoId: " + photoId);
            if (decodedWidth > 0 && decodedHeight > 0) {
                ContentValues pcv = new ContentValues();
                pcv.put("width", decodedWidth);
                pcv.put("height", decodedHeight);
                pcv.put("updated_at", now);
                db.update("photo_ref", pcv, "photo_id=?", new String[]{photoId});
            }
            RegionRow existing = existingRegionId != null && !existingRegionId.isEmpty()
                    ? getRegionLocked(db, existingRegionId) : null;
            String regionId = existing != null ? existing.regionId : ("reg_" + UUID.randomUUID().toString().replace("-", ""));
            int revision = existing != null ? existing.revision + 1 : 1;
            String safePerson = normalizePersonTag(personTag != null ? personTag : (existing != null ? existing.personTag : "unknown"));
            String safeCategory = category != null && !category.isEmpty() ? category : "upper_garment";
            RegionRow saved = new RegionRow(
                    regionId, photoId, box.left, box.top, box.right, box.bottom,
                    "manual", safePerson, safeCategory,
                    existing != null ? existing.maskPath : null,
                    "ok", "手工框选", revision,
                    existing != null ? existing.createdAt : now, now);
            insertRegionLocked(db, saved);
            writeFeatureLocked(db, saved.regionId, saved.revision, pipelineVersion, vector, histogram, now);

            // If photo was awaiting input or changed and now has a verified manual region, mark task done & ok.
            if ("changed".equals(photo.accessState)) {
                ContentValues okCv = new ContentValues();
                okCv.put("access_state", "ok");
                okCv.put("updated_at", now);
                db.update("photo_ref", okCv, "photo_id=?", new String[]{photoId});
            }
            ScanTaskRow task = getScanTaskLocked(db, photoId, photo.revision, pipelineVersion);
            if (task == null || !"done".equals(task.state)) {
                putScanTaskLocked(db, photoId, photo.revision, pipelineVersion,
                        "done", null, task == null ? 1 : Math.max(1, task.attempts), now);
            }
            db.setTransactionSuccessful();
            return saved;
        } finally {
            db.endTransaction();
        }
    }

    synchronized boolean updateRegionPersonTag(String regionId, String personTag) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("person_tag", normalizePersonTag(personTag));
        cv.put("updated_at", System.currentTimeMillis());
        return db.update("region", cv, "region_id=?", new String[]{regionId}) > 0;
    }

    synchronized void deleteRegion(String regionId) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            List<String> affectedItems = new ArrayList<String>();
            Cursor c = db.query("item_region", new String[]{"item_id"}, "region_id=?",
                    new String[]{regionId}, null, null, null);
            try {
                while (c.moveToNext()) affectedItems.add(c.getString(0));
            } finally {
                c.close();
            }
            db.delete("item_region", "region_id=?", new String[]{regionId});
            db.delete("feature", "region_id=?", new String[]{regionId});
            db.delete("region", "region_id=?", new String[]{regionId});
            for (String itemId : affectedItems) {
                reconcileItemCoverLocked(db, itemId);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized ItemRow createItem(String name, String initialConfirmedRegionId) {
        String trimmed = name == null ? "" : name.trim();
        if (trimmed.isEmpty()) throw new IllegalArgumentException("物品名称不能为空");
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            if (initialConfirmedRegionId != null && !initialConfirmedRegionId.isEmpty()) {
                RegionRow reg = getRegionLocked(db, initialConfirmedRegionId);
                if (reg == null) throw new IllegalArgumentException("初始确认区域不存在");
            }
            String itemId = "item_" + UUID.randomUUID().toString().replace("-", "");
            ContentValues cv = new ContentValues();
            cv.put("item_id", itemId);
            cv.put("name", trimmed);
            if (initialConfirmedRegionId != null && !initialConfirmedRegionId.isEmpty()) {
                cv.put("cover_region_id", initialConfirmedRegionId);
            } else {
                cv.putNull("cover_region_id");
            }
            cv.put("created_at", now);
            cv.put("updated_at", now);
            db.insertOrThrow("item", null, cv);

            if (initialConfirmedRegionId != null && !initialConfirmedRegionId.isEmpty()) {
                ContentValues link = new ContentValues();
                link.put("item_id", itemId);
                link.put("region_id", initialConfirmedRegionId);
                link.put("decision", "confirmed");
                link.put("updated_at", now);
                db.insertWithOnConflict("item_region", null, link, SQLiteDatabase.CONFLICT_REPLACE);
            }
            db.setTransactionSuccessful();
            return new ItemRow(itemId, trimmed, initialConfirmedRegionId, now, now);
        } finally {
            db.endTransaction();
        }
    }

    synchronized boolean renameItem(String itemId, String name) {
        String trimmed = name == null ? "" : name.trim();
        if (trimmed.isEmpty()) throw new IllegalArgumentException("物品名称不能为空");
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("name", trimmed);
        cv.put("updated_at", System.currentTimeMillis());
        return db.update("item", cv, "item_id=?", new String[]{itemId}) > 0;
    }

    synchronized boolean setItemCover(String itemId, String regionId) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            // Cover MUST come from a confirmed region.
            Cursor c = db.query("item_region", new String[]{"decision"},
                    "item_id=? AND region_id=?", new String[]{itemId, regionId}, null, null, null);
            boolean confirmed = false;
            try {
                if (c.moveToFirst()) confirmed = "confirmed".equals(c.getString(0));
            } finally {
                c.close();
            }
            if (!confirmed) return false;
            ContentValues cv = new ContentValues();
            cv.put("cover_region_id", regionId);
            cv.put("updated_at", System.currentTimeMillis());
            db.update("item", cv, "item_id=?", new String[]{itemId});
            db.setTransactionSuccessful();
            return true;
        } finally {
            db.endTransaction();
        }
    }

    synchronized void setDecision(String itemId, String regionId, String decision) {
        if (!"confirmed".equals(decision) && !"rejected".equals(decision) && !"unsure".equals(decision)) {
            throw new IllegalArgumentException("Invalid decision: " + decision);
        }
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            ContentValues cv = new ContentValues();
            cv.put("item_id", itemId);
            cv.put("region_id", regionId);
            cv.put("decision", decision);
            cv.put("updated_at", now);
            db.insertWithOnConflict("item_region", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
            reconcileItemCoverLocked(db, itemId);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized void undoDecision(String itemId, String regionId) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("item_region", "item_id=? AND region_id=?", new String[]{itemId, regionId});
            reconcileItemCoverLocked(db, itemId);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized void deleteItem(String itemId) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("item_region", "item_id=?", new String[]{itemId});
            db.delete("item", "item_id=?", new String[]{itemId});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized List<PhotoRow> listPhotos() {
        return listPhotosLocked(getReadableDatabase());
    }

    synchronized PhotoRow getPhoto(String photoId) {
        return getPhotoLocked(getReadableDatabase(), photoId);
    }

    synchronized List<RegionRow> listRegionsForPhoto(String photoId) {
        SQLiteDatabase db = getReadableDatabase();
        List<RegionRow> out = new ArrayList<RegionRow>();
        Cursor c = db.query("region", null, "photo_id=?", new String[]{photoId},
                null, null, "CASE source WHEN 'manual' THEN 0 ELSE 1 END, created_at ASC");
        try {
            while (c.moveToNext()) out.add(readRegion(c));
        } finally {
            c.close();
        }
        return out;
    }

    synchronized RegionRow getRegion(String regionId) {
        return getRegionLocked(getReadableDatabase(), regionId);
    }

    synchronized Map<String, List<RegionRow>> listAllRegionsByPhoto() {
        SQLiteDatabase db = getReadableDatabase();
        Map<String, List<RegionRow>> map = new HashMap<String, List<RegionRow>>();
        Cursor c = db.query("region", null, null, null, null, null,
                "CASE source WHEN 'manual' THEN 0 ELSE 1 END, created_at ASC");
        try {
            while (c.moveToNext()) {
                RegionRow r = readRegion(c);
                List<RegionRow> list = map.get(r.photoId);
                if (list == null) {
                    list = new ArrayList<RegionRow>();
                    map.put(r.photoId, list);
                }
                list.add(r);
            }
        } finally {
            c.close();
        }
        return map;
    }

    synchronized List<FeatureRow> loadAllCurrentFeatures(String pipelineVersion) {
        SQLiteDatabase db = getReadableDatabase();
        List<FeatureRow> out = new ArrayList<FeatureRow>();
        Cursor c = db.rawQuery(
                "SELECT f.region_id, f.region_revision, f.pipeline_version, f.dim, f.vector_blob, f.histogram_blob "
                        + "FROM feature f "
                        + "JOIN region r ON r.region_id = f.region_id AND r.revision = f.region_revision "
                        + "JOIN photo_ref p ON p.photo_id = r.photo_id "
                        + "WHERE f.pipeline_version=? AND p.access_state='ok'",
                new String[]{pipelineVersion});
        try {
            while (c.moveToNext()) {
                out.add(new FeatureRow(
                        c.getString(0),
                        c.getInt(1),
                        c.getString(2),
                        c.getInt(3),
                        ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(4)),
                        ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(5))));
            }
        } finally {
            c.close();
        }
        return out;
    }

    synchronized FeatureRow getFeatureForRegion(String regionId, int regionRevision, String pipelineVersion) {
        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.query("feature",
                new String[]{"region_id", "region_revision", "pipeline_version", "dim", "vector_blob", "histogram_blob"},
                "region_id=? AND region_revision=? AND pipeline_version=?",
                new String[]{regionId, Integer.toString(regionRevision), pipelineVersion},
                null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            return new FeatureRow(
                    c.getString(0), c.getInt(1), c.getString(2), c.getInt(3),
                    ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(4)),
                    ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(5)));
        } finally {
            c.close();
        }
    }

    synchronized List<ItemRow> listItems() {
        SQLiteDatabase db = getReadableDatabase();
        List<ItemRow> out = new ArrayList<ItemRow>();
        Cursor c = db.query("item", null, null, null, null, null, "updated_at DESC");
        try {
            while (c.moveToNext()) {
                out.add(new ItemRow(c.getString(0), c.getString(1),
                        c.isNull(2) ? null : c.getString(2), c.getLong(3), c.getLong(4)));
            }
        } finally {
            c.close();
        }
        return out;
    }

    synchronized ItemRow getItem(String itemId) {
        SQLiteDatabase db = getReadableDatabase();
        Cursor c = db.query("item", null, "item_id=?", new String[]{itemId}, null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            return new ItemRow(c.getString(0), c.getString(1),
                    c.isNull(2) ? null : c.getString(2), c.getLong(3), c.getLong(4));
        } finally {
            c.close();
        }
    }

    synchronized List<ItemRegionRow> listItemRegions(String itemId) {
        SQLiteDatabase db = getReadableDatabase();
        List<ItemRegionRow> out = new ArrayList<ItemRegionRow>();
        Cursor c = db.query("item_region", null, "item_id=?", new String[]{itemId},
                null, null, "updated_at DESC");
        try {
            while (c.moveToNext()) {
                out.add(new ItemRegionRow(c.getString(0), c.getString(1), c.getString(2), c.getLong(3)));
            }
        } finally {
            c.close();
        }
        return out;
    }

    synchronized Map<String, ScanTaskRow> listScanTasksForPipeline(String pipelineVersion) {
        SQLiteDatabase db = getReadableDatabase();
        Map<String, ScanTaskRow> map = new LinkedHashMap<String, ScanTaskRow>();
        Cursor c = db.rawQuery(
                "SELECT t.photo_id, t.source_revision, t.pipeline_version, t.state, t.reason, t.attempts, t.updated_at "
                        + "FROM scan_task t JOIN photo_ref p ON p.photo_id = t.photo_id AND p.revision = t.source_revision "
                        + "WHERE t.pipeline_version=?",
                new String[]{pipelineVersion});
        try {
            while (c.moveToNext()) {
                ScanTaskRow row = new ScanTaskRow(
                        c.getString(0), c.getString(1), c.getString(2), c.getString(3),
                        c.isNull(4) ? null : c.getString(4), c.getInt(5), c.getLong(6));
                map.put(row.photoId, row);
            }
        } finally {
            c.close();
        }
        return map;
    }

    synchronized Set<String> clearAllAndReturnPickerUris() {
        Set<String> pickerUris = new HashSet<String>();
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            Cursor c = db.query("photo_ref", new String[]{"source_uri"},
                    "source_kind='picker'", null, null, null, null);
            try {
                while (c.moveToNext()) pickerUris.add(c.getString(0));
            } finally {
                c.close();
            }
            db.delete("tryon_outfit", null, null);
            db.delete("person_wardrobe_scan", null, null);
            db.delete("photo_face_scan", null, null);
            db.delete("face_detection", null, null);
            db.delete("person_cluster", null, null);
            db.delete("item_region", null, null);
            db.delete("item", null, null);
            db.delete("feature", null, null);
            db.delete("region", null, null);
            db.delete("scan_task", null, null);
            db.delete("photo_ref", null, null);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        try {
            db.execSQL("VACUUM");
        } catch (RuntimeException ignored) {
            // VACUUM may be skipped if WAL checkpoint is busy.
        }
        return pickerUris;
    }

    /** Fast single-transaction bulk insert/update for full-album selection (8000+ photos in ~150ms). */
    synchronized int[] upsertPhotosBulk(List<PhotoRow> rows) {
        int added = 0;
        int duplicate = 0;
        if (rows == null || rows.isEmpty()) return new int[]{0, 0};
        SQLiteDatabase db = getWritableDatabase();
        long now = System.currentTimeMillis();
        Set<String> existingIds = new HashSet<String>();
        Cursor ec = db.query("photo_ref", new String[]{"photo_id"}, null, null, null, null, null);
        try {
            while (ec.moveToNext()) existingIds.add(ec.getString(0));
        } finally {
            ec.close();
        }
        db.beginTransaction();
        try {
            for (PhotoRow row : rows) {
                boolean exists = existingIds.contains(row.photoId);
                if (exists) {
                    duplicate++;
                    continue;
                }
                ContentValues cv = new ContentValues();
                cv.put("photo_id", row.photoId);
                cv.put("source_uri", row.sourceUri);
                cv.put("source_kind", row.sourceKind);
                cv.put("revision", row.revision);
                if (row.takenAt != null) cv.put("taken_at", row.takenAt); else cv.putNull("taken_at");
                if (row.localDate != null) cv.put("local_date", row.localDate); else cv.putNull("local_date");
                cv.put("time_source", row.timeSource);
                if (row.lat != null) cv.put("lat", row.lat); else cv.putNull("lat");
                if (row.lon != null) cv.put("lon", row.lon); else cv.putNull("lon");
                if (row.crs != null) cv.put("crs", row.crs); else cv.putNull("crs");
                if (row.coordSource != null) cv.put("coord_source", row.coordSource); else cv.putNull("coord_source");
                cv.put("access_state", row.accessState);
                cv.put("width", row.width);
                cv.put("height", row.height);
                if (row.displayName != null) cv.put("display_name", row.displayName); else cv.putNull("display_name");
                cv.put("added_at", now);
                cv.put("updated_at", now);
                db.insertWithOnConflict("photo_ref", null, cv, SQLiteDatabase.CONFLICT_IGNORE);
                existingIds.add(row.photoId);
                added++;
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return new int[]{added, duplicate};
    }

    long databaseSizeBytes() {
        long total = 0L;
        if (dbFile.exists()) total += dbFile.length();
        File wal = new File(dbFile.getPath() + "-wal");
        if (wal.exists()) total += wal.length();
        File shm = new File(dbFile.getPath() + "-shm");
        if (shm.exists()) total += shm.length();
        return total;
    }

    private void insertRegionLocked(SQLiteDatabase db, RegionRow r) {
        ContentValues cv = new ContentValues();
        cv.put("region_id", r.regionId);
        cv.put("photo_id", r.photoId);
        cv.put("box_left", r.left);
        cv.put("box_top", r.top);
        cv.put("box_right", r.right);
        cv.put("box_bottom", r.bottom);
        cv.put("source", r.source);
        cv.put("person_tag", r.personTag);
        cv.put("category", r.category);
        if (r.maskPath != null) cv.put("mask_path", r.maskPath); else cv.putNull("mask_path");
        cv.put("quality", r.quality);
        if (r.note != null) cv.put("note", r.note); else cv.putNull("note");
        cv.put("revision", r.revision);
        cv.put("created_at", r.createdAt);
        cv.put("updated_at", r.updatedAt);
        db.insertWithOnConflict("region", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    private void writeFeatureLocked(SQLiteDatabase db, String regionId, int revision,
            String pipelineVersion, float[] vector, float[] histogram, long now) {
        ContentValues cv = new ContentValues();
        cv.put("region_id", regionId);
        cv.put("region_revision", revision);
        cv.put("pipeline_version", pipelineVersion);
        cv.put("dim", vector.length);
        cv.put("vector_blob", ItemFootprintMath.floatsToLittleEndianBytes(vector));
        cv.put("histogram_blob", ItemFootprintMath.floatsToLittleEndianBytes(histogram));
        cv.put("created_at", now);
        db.insertWithOnConflict("feature", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    private void putScanTaskLocked(SQLiteDatabase db, String photoId, String sourceRevision,
            String pipelineVersion, String state, String reason, int attempts, long now) {
        ContentValues cv = new ContentValues();
        cv.put("photo_id", photoId);
        cv.put("source_revision", sourceRevision);
        cv.put("pipeline_version", pipelineVersion);
        cv.put("state", state);
        if (reason != null) cv.put("reason", reason); else cv.putNull("reason");
        cv.put("attempts", attempts);
        cv.put("updated_at", now);
        db.insertWithOnConflict("scan_task", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    private void reconcileItemCoverLocked(SQLiteDatabase db, String itemId) {
        Cursor ic = db.query("item", new String[]{"cover_region_id"}, "item_id=?",
                new String[]{itemId}, null, null, null);
        String currentCover = null;
        try {
            if (!ic.moveToFirst()) return;
            currentCover = ic.isNull(0) ? null : ic.getString(0);
        } finally {
            ic.close();
        }

        boolean coverStillValid = false;
        if (currentCover != null) {
            Cursor cc = db.rawQuery(
                    "SELECT 1 FROM item_region ir JOIN region r ON r.region_id=ir.region_id "
                            + "JOIN photo_ref p ON p.photo_id=r.photo_id "
                            + "WHERE ir.item_id=? AND ir.region_id=? AND ir.decision='confirmed' AND p.access_state='ok'",
                    new String[]{itemId, currentCover});
            try {
                coverStillValid = cc.moveToFirst();
            } finally {
                cc.close();
            }
        }
        if (coverStillValid) {
            ContentValues touch = new ContentValues();
            touch.put("updated_at", System.currentTimeMillis());
            db.update("item", touch, "item_id=?", new String[]{itemId});
            return;
        }
        String replacement = null;
        Cursor rc = db.rawQuery(
                "SELECT ir.region_id FROM item_region ir JOIN region r ON r.region_id=ir.region_id "
                        + "JOIN photo_ref p ON p.photo_id=r.photo_id "
                        + "WHERE ir.item_id=? AND ir.decision='confirmed' AND p.access_state='ok' "
                        + "ORDER BY ir.updated_at DESC LIMIT 1",
                new String[]{itemId});
        try {
            if (rc.moveToFirst()) replacement = rc.getString(0);
        } finally {
            rc.close();
        }
        ContentValues upd = new ContentValues();
        if (replacement != null) upd.put("cover_region_id", replacement);
        else upd.putNull("cover_region_id");
        upd.put("updated_at", System.currentTimeMillis());
        db.update("item", upd, "item_id=?", new String[]{itemId});
    }

    private boolean hasConfirmedLinkForPhotoLocked(SQLiteDatabase db, String photoId) {
        Cursor c = db.rawQuery(
                "SELECT 1 FROM item_region ir JOIN region r ON r.region_id=ir.region_id "
                        + "WHERE r.photo_id=? AND ir.decision='confirmed' LIMIT 1",
                new String[]{photoId});
        try {
            return c.moveToFirst();
        } finally {
            c.close();
        }
    }

    private PhotoRow getPhotoLocked(SQLiteDatabase db, String photoId) {
        Cursor c = db.query("photo_ref", null, "photo_id=?", new String[]{photoId}, null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            return readPhoto(c);
        } finally {
            c.close();
        }
    }

    private List<PhotoRow> listPhotosLocked(SQLiteDatabase db) {
        List<PhotoRow> out = new ArrayList<PhotoRow>();
        Cursor c = db.query("photo_ref", null, null, null, null, null,
                "COALESCE(taken_at, 0) DESC, added_at DESC");
        try {
            while (c.moveToNext()) out.add(readPhoto(c));
        } finally {
            c.close();
        }
        return out;
    }

    private RegionRow getRegionLocked(SQLiteDatabase db, String regionId) {
        Cursor c = db.query("region", null, "region_id=?", new String[]{regionId}, null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            return readRegion(c);
        } finally {
            c.close();
        }
    }

    private ScanTaskRow getScanTaskLocked(SQLiteDatabase db, String photoId, String revision, String pipelineVersion) {
        Cursor c = db.query("scan_task", null,
                "photo_id=? AND source_revision=? AND pipeline_version=?",
                new String[]{photoId, revision, pipelineVersion}, null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            return new ScanTaskRow(
                    c.getString(0), c.getString(1), c.getString(2), c.getString(3),
                    c.isNull(4) ? null : c.getString(4), c.getInt(5), c.getLong(6));
        } finally {
            c.close();
        }
    }

    private static PhotoRow readPhoto(Cursor c) {
        return new PhotoRow(
                c.getString(0),
                c.getString(1),
                c.getString(2),
                c.getString(3),
                c.isNull(4) ? null : c.getLong(4),
                c.isNull(5) ? null : c.getString(5),
                c.getString(6),
                c.isNull(7) ? null : c.getDouble(7),
                c.isNull(8) ? null : c.getDouble(8),
                c.isNull(9) ? null : c.getString(9),
                c.isNull(10) ? null : c.getString(10),
                c.getString(11),
                c.getInt(12),
                c.getInt(13),
                c.isNull(14) ? null : c.getString(14),
                c.getLong(15),
                c.getLong(16));
    }

    private static RegionRow readRegion(Cursor c) {
        return new RegionRow(
                c.getString(0),
                c.getString(1),
                c.getFloat(2),
                c.getFloat(3),
                c.getFloat(4),
                c.getFloat(5),
                c.getString(6),
                c.getString(7),
                c.getString(8),
                c.isNull(9) ? null : c.getString(9),
                c.getString(10),
                c.isNull(11) ? null : c.getString(11),
                c.getInt(12),
                c.getLong(13),
                c.getLong(14));
    }

    private static String normalizePersonTag(String tag) {
        if ("me".equals(tag) || "other".equals(tag)) return tag;
        return "unknown";
    }
}
