package cn.shiguang.album;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Dedicated SQLite data store for offline People (face clustering), Person Wardrobe Cutouts,
 * and 2D Try-On Outfits. Shares the isolated item-footprints.db managed by ItemFootprintDb.
 */
final class ItemFootprintPeopleStore {
    private final ItemFootprintDb helper;

    ItemFootprintPeopleStore(ItemFootprintDb helper) {
        this.helper = helper;
    }

    static final class ClusterRow {
        final String clusterId;
        final String name;
        final boolean isMe;
        final boolean isIgnored;
        final boolean isPinned;
        final String coverFaceId;
        final float[] centroid;
        final int faceCount;
        final int photoCount;
        final int wardrobeCount;
        final long createdAt;
        final long updatedAt;

        ClusterRow(String clusterId, String name, boolean isMe, boolean isIgnored, boolean isPinned,
                String coverFaceId, float[] centroid, int faceCount, int photoCount, int wardrobeCount,
                long createdAt, long updatedAt) {
            this.clusterId = clusterId;
            this.name = name;
            this.isMe = isMe;
            this.isIgnored = isIgnored;
            this.isPinned = isPinned;
            this.coverFaceId = coverFaceId;
            this.centroid = centroid;
            this.faceCount = faceCount;
            this.photoCount = photoCount;
            this.wardrobeCount = wardrobeCount;
            this.createdAt = createdAt;
            this.updatedAt = updatedAt;
        }
    }

    static final class FaceRow {
        final String faceId;
        final String photoId;
        final String photoRevision;
        final float left;
        final float top;
        final float right;
        final float bottom;
        final String landmarksJson;
        final float confidence;
        final float[] embedding;
        final String clusterId;
        final String assignedBy;
        final boolean excluded;
        final long createdAt;

        FaceRow(String faceId, String photoId, String photoRevision, float left, float top,
                float right, float bottom, String landmarksJson, float confidence, float[] embedding,
                String clusterId, String assignedBy, boolean excluded, long createdAt) {
            this.faceId = faceId;
            this.photoId = photoId;
            this.photoRevision = photoRevision;
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
            this.landmarksJson = landmarksJson;
            this.confidence = confidence;
            this.embedding = embedding;
            this.clusterId = clusterId;
            this.assignedBy = assignedBy;
            this.excluded = excluded;
            this.createdAt = createdAt;
        }
    }

    static final class ClusterPhotoFace {
        final FaceRow face;
        final ItemFootprintDb.PhotoRow photo;

        ClusterPhotoFace(FaceRow face, ItemFootprintDb.PhotoRow photo) {
            this.face = face;
            this.photo = photo;
        }
    }

    static final class CutoutRow {
        final ItemFootprintDb.RegionRow region;
        final ItemFootprintDb.PhotoRow photo;
        final String personClusterId;
        final String personName;
        final String faceId;
        final String itemId;
        final String itemName;

        CutoutRow(ItemFootprintDb.RegionRow region, ItemFootprintDb.PhotoRow photo,
                String personClusterId, String personName, String faceId, String itemId, String itemName) {
            this.region = region;
            this.photo = photo;
            this.personClusterId = personClusterId;
            this.personName = personName;
            this.faceId = faceId;
            this.itemId = itemId;
            this.itemName = itemName;
        }
    }

    static final class OutfitRow {
        final String outfitId;
        final String name;
        final String basePhotoId;
        final String mode;
        final String layersJson;
        final String previewFile;
        final long createdAt;

        OutfitRow(String outfitId, String name, String basePhotoId, String mode,
                String layersJson, String previewFile, long createdAt) {
            this.outfitId = outfitId;
            this.name = name;
            this.basePhotoId = basePhotoId;
            this.mode = mode;
            this.layersJson = layersJson;
            this.previewFile = previewFile;
            this.createdAt = createdAt;
        }
    }

    static final class FaceScanSummary {
        final int totalPhotos;
        final int scannedPhotos;
        final int photosWithFaces;
        final int totalFaces;
        final int activePeople;
        final int ignoredPeople;

        FaceScanSummary(int totalPhotos, int scannedPhotos, int photosWithFaces,
                int totalFaces, int activePeople, int ignoredPeople) {
            this.totalPhotos = totalPhotos;
            this.scannedPhotos = scannedPhotos;
            this.photosWithFaces = photosWithFaces;
            this.totalFaces = totalFaces;
            this.activePeople = activePeople;
            this.ignoredPeople = ignoredPeople;
        }
    }

    synchronized FaceScanSummary getFaceScanSummary() {
        SQLiteDatabase db = helper.getReadableDatabase();
        int totalPhotos = queryInt(db, "SELECT COUNT(*) FROM photo_ref WHERE access_state='ok'", null);
        int scannedPhotos = queryInt(db,
                "SELECT COUNT(*) FROM photo_face_scan s JOIN photo_ref p "
                        + "ON p.photo_id=s.photo_id AND p.revision=s.photo_revision "
                        + "WHERE p.access_state='ok' AND s.state IN ('done','skipped','failed')",
                null);
        int photosWithFaces = queryInt(db,
                "SELECT COUNT(*) FROM photo_face_scan s JOIN photo_ref p "
                        + "ON p.photo_id=s.photo_id AND p.revision=s.photo_revision "
                        + "WHERE p.access_state='ok' AND s.state='done' AND s.face_count > 0",
                null);
        int totalFaces = queryInt(db, "SELECT COUNT(*) FROM face_detection WHERE excluded=0", null);
        int activePeople = queryInt(db,
                "SELECT COUNT(*) FROM person_cluster WHERE is_ignored=0 AND face_count > 0", null);
        int ignoredPeople = queryInt(db,
                "SELECT COUNT(*) FROM person_cluster WHERE is_ignored=1 AND face_count > 0", null);
        return new FaceScanSummary(totalPhotos, scannedPhotos, photosWithFaces,
                totalFaces, activePeople, ignoredPeople);
    }

    synchronized void resetStaleFaceScans() {
        SQLiteDatabase db = helper.getWritableDatabase();
        db.delete("photo_face_scan", "state='running'", null);
    }

    /** Claims the next readable photo not yet face-scanned for its current revision. */
    synchronized ItemFootprintDb.PhotoRow claimNextUnscannedFacePhoto() {
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            Cursor c = db.rawQuery(
                    "SELECT p.photo_id, p.source_uri, p.source_kind, p.revision, p.taken_at, p.local_date, "
                            + "p.time_source, p.lat, p.lon, p.crs, p.coord_source, p.access_state, "
                            + "p.width, p.height, p.display_name, p.added_at, p.updated_at "
                            + "FROM photo_ref p "
                            + "LEFT JOIN photo_face_scan s ON s.photo_id=p.photo_id AND s.photo_revision=p.revision "
                            + "WHERE p.access_state='ok' AND (s.state IS NULL OR s.state='queued') "
                            + "ORDER BY COALESCE(p.taken_at, 0) DESC, p.added_at DESC LIMIT 1",
                    null);
            ItemFootprintDb.PhotoRow row = null;
            try {
                if (c.moveToFirst()) row = readPhotoRow(c);
            } finally {
                c.close();
            }
            if (row != null) {
                ContentValues cv = new ContentValues();
                cv.put("photo_id", row.photoId);
                cv.put("photo_revision", row.revision);
                cv.put("state", "running");
                cv.put("face_count", 0);
                cv.put("scanned_at", now);
                db.insertWithOnConflict("photo_face_scan", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
            }
            db.setTransactionSuccessful();
            return row;
        } finally {
            db.endTransaction();
        }
    }

    /** Atomically commits detected faces for one photo and updates photo dimensions. */
    synchronized List<String> commitPhotoFaceScan(
            ItemFootprintDb.PhotoRow photo,
            int uprightWidth,
            int uprightHeight,
            List<ItemFootprintFaceEngine.DetectedFace> detectedFaces,
            String state) {
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        List<String> createdFaceIds = new ArrayList<String>();
        db.beginTransaction();
        try {
            if (uprightWidth > 0 && uprightHeight > 0) {
                ContentValues pcv = new ContentValues();
                pcv.put("width", uprightWidth);
                pcv.put("height", uprightHeight);
                pcv.put("updated_at", now);
                db.update("photo_ref", pcv, "photo_id=?", new String[]{photo.photoId});
            }

            // Preserve any manually assigned faces on this photo if re-scanned
            db.delete("face_detection", "photo_id=? AND assigned_by='auto'", new String[]{photo.photoId});

            int count = 0;
            if (detectedFaces != null) {
                for (ItemFootprintFaceEngine.DetectedFace f : detectedFaces) {
                    String faceId = "face_" + UUID.randomUUID().toString().replace("-", "");
                    ContentValues cv = new ContentValues();
                    cv.put("face_id", faceId);
                    cv.put("photo_id", photo.photoId);
                    cv.put("photo_revision", photo.revision);
                    cv.put("box_left", f.box.left);
                    cv.put("box_top", f.box.top);
                    cv.put("box_right", f.box.right);
                    cv.put("box_bottom", f.box.bottom);
                    cv.put("landmarks_json", f.keypointsJson());
                    cv.put("confidence", f.confidence);
                    cv.put("embedding_blob", ItemFootprintMath.floatsToLittleEndianBytes(f.embedding));
                    cv.putNull("cluster_id");
                    cv.put("assigned_by", "auto");
                    cv.put("excluded", 0);
                    cv.put("created_at", now);
                    db.insertWithOnConflict("face_detection", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
                    createdFaceIds.add(faceId);
                    count++;
                }
            }

            ContentValues scv = new ContentValues();
            scv.put("photo_id", photo.photoId);
            scv.put("photo_revision", photo.revision);
            scv.put("state", state);
            scv.put("face_count", count);
            scv.put("scanned_at", now);
            db.insertWithOnConflict("photo_face_scan", null, scv, SQLiteDatabase.CONFLICT_REPLACE);
            db.setTransactionSuccessful();
            return createdFaceIds;
        } finally {
            db.endTransaction();
        }
    }

    /**
     * Runs full offline centroid-verified face clustering across all active faces.
     * Guarantees:
     * - Named, pinned, "Me", ignored, and manually assigned faces stay locked to their clusters!
     * - Existing unnamed auto clusters retain their clusterId if matched strongly (stable UI IDs).
     * - Two faces in the same photo are never merged into the same person.
     */
    synchronized void runOfflineClustering(float assignThreshold, float mergeThreshold) {
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();

        // 1. Load existing cluster metadata (name, is_me, is_ignored, is_pinned, cover_face_id, centroid).
        Map<String, ClusterRow> existingClusters = new LinkedHashMap<String, ClusterRow>();
        Set<String> userTouchedClusters = new HashSet<String>();
        Cursor cc = db.query("person_cluster", null, null, null, null, null, null);
        try {
            while (cc.moveToNext()) {
                String cid = cc.getString(0);
                String name = cc.getString(1);
                boolean isMe = cc.getInt(2) != 0;
                boolean isIgnored = cc.getInt(3) != 0;
                boolean isPinned = cc.getInt(4) != 0;
                String cover = cc.isNull(5) ? null : cc.getString(5);
                float[] cent = cc.isNull(6) ? null : ItemFootprintMath.littleEndianBytesToFloats(cc.getBlob(6));
                ClusterRow cr = new ClusterRow(cid, name, isMe, isIgnored, isPinned, cover, cent,
                        cc.getInt(7), 0, 0, cc.getLong(8), cc.getLong(9));
                existingClusters.put(cid, cr);
                if (isMe || isIgnored || isPinned || (name != null && !name.trim().isEmpty())) {
                    userTouchedClusters.add(cid);
                }
            }
        } finally {
            cc.close();
        }

        // 2. Load all non-excluded faces.
        List<FaceRow> faces = new ArrayList<FaceRow>();
        Map<String, FaceRow> faceMap = new HashMap<String, FaceRow>();
        Cursor fc = db.rawQuery(
                "SELECT f.face_id, f.photo_id, f.photo_revision, f.box_left, f.box_top, f.box_right, "
                        + "f.box_bottom, f.landmarks_json, f.confidence, f.embedding_blob, f.cluster_id, "
                        + "f.assigned_by, f.excluded, f.created_at "
                        + "FROM face_detection f JOIN photo_ref p ON p.photo_id=f.photo_id "
                        + "WHERE f.excluded=0 AND p.access_state='ok'",
                null);
        try {
            while (fc.moveToNext()) {
                FaceRow r = readFaceRow(fc);
                faces.add(r);
                faceMap.put(r.faceId, r);
            }
        } finally {
            fc.close();
        }
        if (faces.isEmpty()) return;

        // 3. Build clustering inputs: preserve manual assignments AND faces belonging to user-named/ignored clusters.
        List<ItemFootprintMath.FaceSample> samples = new ArrayList<ItemFootprintMath.FaceSample>(faces.size());
        for (FaceRow f : faces) {
            String lockCluster = null;
            if (f.clusterId != null && !f.clusterId.isEmpty()
                    && ("manual".equals(f.assignedBy) || userTouchedClusters.contains(f.clusterId))) {
                lockCluster = f.clusterId;
            }
            samples.add(new ItemFootprintMath.FaceSample(
                    f.faceId, f.photoId, f.embedding, f.confidence, lockCluster));
        }

        List<ItemFootprintMath.FaceClusterResult> clustered =
                ItemFootprintMath.clusterFaceSamples(samples, assignThreshold, mergeThreshold);

        // 4. Stabilize IDs for unnamed auto clusters by matching against previous unnamed clusters.
        Set<String> usedClusterIds = new HashSet<String>(userTouchedClusters);
        List<String> finalIds = new ArrayList<String>(clustered.size());
        for (ItemFootprintMath.FaceClusterResult res : clustered) {
            if (existingClusters.containsKey(res.clusterId)) {
                finalIds.add(res.clusterId);
                usedClusterIds.add(res.clusterId);
                continue;
            }
            // Try matching an existing unnamed cluster by centroid similarity (>= 0.85) or shared face
            String reused = null;
            float bestSim = 0.84f;
            for (ClusterRow prev : existingClusters.values()) {
                if (usedClusterIds.contains(prev.clusterId) || prev.centroid == null
                        || prev.centroid.length != res.centroid.length) continue;
                float sim = ItemFootprintMath.dotProduct(prev.centroid, 0, res.centroid, 0, res.centroid.length);
                if (sim > bestSim) {
                    bestSim = sim;
                    reused = prev.clusterId;
                }
            }
            if (reused == null) {
                reused = "person_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
            }
            usedClusterIds.add(reused);
            finalIds.add(reused);
        }

        // 5. Commit cluster assignments atomically.
        db.beginTransaction();
        try {
            Set<String> aliveIds = new HashSet<String>(finalIds);
            for (int i = 0; i < clustered.size(); i++) {
                ItemFootprintMath.FaceClusterResult res = clustered.get(i);
                String cid = finalIds.get(i);
                ClusterRow prev = existingClusters.get(cid);

                // Choose best frontal high-confidence face as cover if previous cover is missing
                String coverFace = prev != null ? prev.coverFaceId : null;
                boolean coverValid = coverFace != null && res.faceIds.contains(coverFace);
                if (!coverValid) {
                    float bestScore = -1f;
                    for (String fid : res.faceIds) {
                        FaceRow fr = faceMap.get(fid);
                        if (fr == null) continue;
                        float area = Math.max(0f, (fr.right - fr.left) * (fr.bottom - fr.top));
                        float s = fr.confidence + Math.min(0.35f, area * 2.5f);
                        if (s > bestScore) {
                            bestScore = s;
                            coverFace = fid;
                        }
                    }
                }

                ContentValues cv = new ContentValues();
                cv.put("cluster_id", cid);
                cv.put("name", prev != null ? prev.name : "");
                cv.put("is_me", (prev != null && prev.isMe) ? 1 : 0);
                cv.put("is_ignored", (prev != null && prev.isIgnored) ? 1 : 0);
                cv.put("is_pinned", (prev != null && prev.isPinned) ? 1 : 0);
                if (coverFace != null) cv.put("cover_face_id", coverFace); else cv.putNull("cover_face_id");
                cv.put("centroid_blob", ItemFootprintMath.floatsToLittleEndianBytes(res.centroid));
                cv.put("face_count", res.faceIds.size());
                cv.put("created_at", prev != null ? prev.createdAt : now);
                cv.put("updated_at", now);
                db.insertWithOnConflict("person_cluster", null, cv, SQLiteDatabase.CONFLICT_REPLACE);

                for (String fid : res.faceIds) {
                    ContentValues fcv = new ContentValues();
                    fcv.put("cluster_id", cid);
                    db.update("face_detection", fcv, "face_id=?", new String[]{fid});
                }
            }

            // Remove empty unnamed stale clusters; keep empty user-named clusters with count 0
            for (ClusterRow prev : existingClusters.values()) {
                if (!aliveIds.contains(prev.clusterId)) {
                    if (userTouchedClusters.contains(prev.clusterId)) {
                        ContentValues zcv = new ContentValues();
                        zcv.put("face_count", 0);
                        zcv.put("updated_at", now);
                        db.update("person_cluster", zcv, "cluster_id=?", new String[]{prev.clusterId});
                    } else {
                        db.delete("person_cluster", "cluster_id=?", new String[]{prev.clusterId});
                    }
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized List<ClusterRow> listClusters(boolean includeIgnored) {
        SQLiteDatabase db = helper.getReadableDatabase();
        String where = includeIgnored
                ? "face_count > 0 OR is_me=1 OR name != ''"
                : "is_ignored=0 AND (face_count > 0 OR is_me=1 OR name != '')";
        List<ClusterRow> out = new ArrayList<ClusterRow>();
        Map<String, Integer> photoCounts = countDistinctPhotosByCluster(db);
        Map<String, Integer> wardrobeCounts = countCutoutsByCluster(db);
        Cursor c = db.query("person_cluster", null, where, null, null, null,
                "is_me DESC, is_pinned DESC, (CASE WHEN name != '' THEN 1 ELSE 0 END) DESC, face_count DESC, updated_at DESC");
        try {
            while (c.moveToNext()) {
                String cid = c.getString(0);
                out.add(new ClusterRow(
                        cid,
                        c.getString(1),
                        c.getInt(2) != 0,
                        c.getInt(3) != 0,
                        c.getInt(4) != 0,
                        c.isNull(5) ? null : c.getString(5),
                        c.isNull(6) ? null : ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(6)),
                        c.getInt(7),
                        photoCounts.containsKey(cid) ? photoCounts.get(cid) : c.getInt(7),
                        wardrobeCounts.containsKey(cid) ? wardrobeCounts.get(cid) : 0,
                        c.getLong(8),
                        c.getLong(9)));
            }
        } finally {
            c.close();
        }
        return out;
    }

    synchronized ClusterRow getCluster(String clusterId) {
        SQLiteDatabase db = helper.getReadableDatabase();
        Cursor c = db.query("person_cluster", null, "cluster_id=?", new String[]{clusterId}, null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            int pc = queryInt(db,
                    "SELECT COUNT(DISTINCT photo_id) FROM face_detection WHERE cluster_id=? AND excluded=0",
                    new String[]{clusterId});
            int wc = queryInt(db,
                    "SELECT COUNT(*) FROM region WHERE person_cluster_id=? AND mask_path IS NOT NULL",
                    new String[]{clusterId});
            return new ClusterRow(
                    c.getString(0),
                    c.getString(1),
                    c.getInt(2) != 0,
                    c.getInt(3) != 0,
                    c.getInt(4) != 0,
                    c.isNull(5) ? null : c.getString(5),
                    c.isNull(6) ? null : ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(6)),
                    c.getInt(7),
                    pc,
                    wc,
                    c.getLong(8),
                    c.getLong(9));
        } finally {
            c.close();
        }
    }

    synchronized FaceRow getFace(String faceId) {
        SQLiteDatabase db = helper.getReadableDatabase();
        Cursor c = db.query("face_detection", null, "face_id=?", new String[]{faceId}, null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            return readFaceRow(c);
        } finally {
            c.close();
        }
    }

    synchronized List<FaceRow> listFacesForPhoto(String photoId) {
        SQLiteDatabase db = helper.getReadableDatabase();
        List<FaceRow> out = new ArrayList<FaceRow>();
        Cursor c = db.query("face_detection", null, "photo_id=? AND excluded=0",
                new String[]{photoId}, null, null, "confidence DESC");
        try {
            while (c.moveToNext()) out.add(readFaceRow(c));
        } finally {
            c.close();
        }
        return out;
    }

    synchronized ClusterRow updateCluster(String clusterId, String name, Boolean isMe, Boolean isIgnored, Boolean isPinned, String coverFaceId) {
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            if (Boolean.TRUE.equals(isMe)) {
                ContentValues clearMe = new ContentValues();
                clearMe.put("is_me", 0);
                db.update("person_cluster", clearMe, "is_me=1 AND cluster_id!=?", new String[]{clusterId});
            }
            ContentValues cv = new ContentValues();
            if (name != null) cv.put("name", name.trim());
            if (isMe != null) {
                cv.put("is_me", isMe ? 1 : 0);
                if (isMe) {
                    cv.put("is_pinned", 1);
                    cv.put("is_ignored", 0);
                }
            }
            if (isIgnored != null) {
                cv.put("is_ignored", isIgnored ? 1 : 0);
                if (isIgnored) {
                    cv.put("is_me", 0);
                    cv.put("is_pinned", 0);
                }
            }
            if (isPinned != null) cv.put("is_pinned", isPinned ? 1 : 0);
            if (coverFaceId != null && !coverFaceId.isEmpty()) cv.put("cover_face_id", coverFaceId);
            cv.put("updated_at", now);
            db.update("person_cluster", cv, "cluster_id=?", new String[]{clusterId});

            // Sync legacy person_tag on extracted cutouts for this person
            if (isMe != null) {
                ContentValues rcv = new ContentValues();
                rcv.put("person_tag", isMe ? "me" : "other");
                db.update("region", rcv, "person_cluster_id=?", new String[]{clusterId});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return getCluster(clusterId);
    }

    /** Merges all faces & cutouts from sourceClusterId into targetClusterId and deletes sourceClusterId. */
    synchronized ClusterRow mergeClusters(String sourceClusterId, String targetClusterId) {
        if (sourceClusterId == null || targetClusterId == null || sourceClusterId.equals(targetClusterId)) {
            return getCluster(targetClusterId);
        }
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            ContentValues fcv = new ContentValues();
            fcv.put("cluster_id", targetClusterId);
            fcv.put("assigned_by", "manual");
            db.update("face_detection", fcv, "cluster_id=?", new String[]{sourceClusterId});

            ContentValues rcv = new ContentValues();
            rcv.put("person_cluster_id", targetClusterId);
            db.update("region", rcv, "person_cluster_id=?", new String[]{sourceClusterId});

            db.delete("person_wardrobe_scan", "cluster_id=?", new String[]{sourceClusterId});
            db.delete("person_cluster", "cluster_id=?", new String[]{sourceClusterId});

            recomputeClusterStatsLocked(db, targetClusterId, now);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return getCluster(targetClusterId);
    }

    /** Batch-ignores or batch-restores many person clusters in a single SQLite transaction. */
    synchronized int batchSetIgnored(List<String> clusterIds, boolean ignored) {
        if (clusterIds == null || clusterIds.isEmpty()) return 0;
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        int count = 0;
        db.beginTransaction();
        try {
            for (String cid : clusterIds) {
                if (cid == null || cid.isEmpty()) continue;
                ContentValues cv = new ContentValues();
                cv.put("is_ignored", ignored ? 1 : 0);
                if (ignored) {
                    cv.put("is_me", 0);
                    cv.put("is_pinned", 0);
                }
                cv.put("updated_at", now);
                int rows = db.update("person_cluster", cv, "cluster_id=?", new String[]{cid});
                if (rows > 0) count++;
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return count;
    }

    /** Merges multiple person clusters into a single target cluster in one SQLite transaction. */
    synchronized ClusterRow batchMergeClusters(List<String> sourceClusterIds, String targetClusterId) {
        if (sourceClusterIds == null || sourceClusterIds.isEmpty() || targetClusterId == null || targetClusterId.isEmpty()) {
            return getCluster(targetClusterId);
        }
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            for (String src : sourceClusterIds) {
                if (src == null || src.isEmpty() || src.equals(targetClusterId)) continue;
                ContentValues fcv = new ContentValues();
                fcv.put("cluster_id", targetClusterId);
                fcv.put("assigned_by", "manual");
                db.update("face_detection", fcv, "cluster_id=?", new String[]{src});

                ContentValues rcv = new ContentValues();
                rcv.put("person_cluster_id", targetClusterId);
                db.update("region", rcv, "person_cluster_id=?", new String[]{src});

                db.delete("person_wardrobe_scan", "cluster_id=?", new String[]{src});
                db.delete("person_cluster", "cluster_id=?", new String[]{src});
            }
            recomputeClusterStatsLocked(db, targetClusterId, now);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return getCluster(targetClusterId);
    }

    /** Moves selected misclassified faces into an existing target person cluster (locked manual). */
    synchronized void reassignFaces(List<String> faceIds, String targetClusterId) {
        if (faceIds == null || faceIds.isEmpty() || targetClusterId == null || targetClusterId.isEmpty()) return;
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        Set<String> touchedClusters = new HashSet<String>();
        touchedClusters.add(targetClusterId);
        db.beginTransaction();
        try {
            for (String fid : faceIds) {
                Cursor c = db.query("face_detection", new String[]{"cluster_id"}, "face_id=?",
                        new String[]{fid}, null, null, null);
                try {
                    if (c.moveToFirst() && !c.isNull(0)) touchedClusters.add(c.getString(0));
                } finally {
                    c.close();
                }
                ContentValues cv = new ContentValues();
                cv.put("cluster_id", targetClusterId);
                cv.put("assigned_by", "manual");
                cv.put("excluded", 0);
                db.update("face_detection", cv, "face_id=?", new String[]{fid});

                ContentValues rcv = new ContentValues();
                rcv.put("person_cluster_id", targetClusterId);
                db.update("region", rcv, "face_id=?", new String[]{fid});
            }
            for (String cid : touchedClusters) {
                recomputeClusterStatsLocked(db, cid, now);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    /** Marks misclassified/unwanted faces as excluded (removed from cluster without needing any form!). */
    synchronized void excludeFaces(List<String> faceIds) {
        if (faceIds == null || faceIds.isEmpty()) return;
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        Set<String> touchedClusters = new HashSet<String>();
        db.beginTransaction();
        try {
            for (String fid : faceIds) {
                Cursor c = db.query("face_detection", new String[]{"cluster_id"}, "face_id=?",
                        new String[]{fid}, null, null, null);
                try {
                    if (c.moveToFirst() && !c.isNull(0)) touchedClusters.add(c.getString(0));
                } finally {
                    c.close();
                }
                ContentValues cv = new ContentValues();
                cv.put("excluded", 1);
                cv.put("assigned_by", "manual");
                cv.putNull("cluster_id");
                db.update("face_detection", cv, "face_id=?", new String[]{fid});
            }
            for (String cid : touchedClusters) {
                recomputeClusterStatsLocked(db, cid, now);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    /** Restores previously excluded faces back into their cluster (1-tap undo). */
    synchronized void restoreFaces(List<String> faceIds, String clusterId) {
        if (faceIds == null || faceIds.isEmpty() || clusterId == null || clusterId.isEmpty()) return;
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            for (String fid : faceIds) {
                ContentValues cv = new ContentValues();
                cv.put("excluded", 0);
                cv.put("cluster_id", clusterId);
                cv.put("assigned_by", "auto");
                db.update("face_detection", cv, "face_id=?", new String[]{fid});
            }
            recomputeClusterStatsLocked(db, clusterId, now);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized List<ClusterPhotoFace> listClusterFacesPaged(String clusterId, int offset, int limit) {
        SQLiteDatabase db = helper.getReadableDatabase();
        List<ClusterPhotoFace> out = new ArrayList<ClusterPhotoFace>();
        Cursor c = db.rawQuery(
                "SELECT f.face_id, f.photo_id, f.photo_revision, f.box_left, f.box_top, f.box_right, "
                        + "f.box_bottom, f.landmarks_json, f.confidence, f.embedding_blob, f.cluster_id, "
                        + "f.assigned_by, f.excluded, f.created_at, "
                        + "p.photo_id, p.source_uri, p.source_kind, p.revision, p.taken_at, p.local_date, "
                        + "p.time_source, p.lat, p.lon, p.crs, p.coord_source, p.access_state, "
                        + "p.width, p.height, p.display_name, p.added_at, p.updated_at "
                        + "FROM face_detection f "
                        + "JOIN photo_ref p ON p.photo_id = f.photo_id "
                        + "WHERE f.cluster_id=? AND f.excluded=0 AND p.access_state='ok' "
                        + "ORDER BY COALESCE(p.taken_at, 0) DESC, f.created_at DESC "
                        + "LIMIT ? OFFSET ?",
                new String[]{clusterId, Integer.toString(limit), Integer.toString(offset)});
        try {
            while (c.moveToNext()) {
                FaceRow f = readFaceRowAt(c, 0);
                ItemFootprintDb.PhotoRow p = readPhotoRowAt(c, 14);
                out.add(new ClusterPhotoFace(f, p));
            }
        } finally {
            c.close();
        }
        return out;
    }

    /** Returns photos of a person cluster whose garments have not yet been segmented/extracted. */
    synchronized List<ClusterPhotoFace> listUnextractedFacesForCluster(String clusterId, int limit) {
        SQLiteDatabase db = helper.getReadableDatabase();
        List<ClusterPhotoFace> out = new ArrayList<ClusterPhotoFace>();
        Cursor c = db.rawQuery(
                "SELECT f.face_id, f.photo_id, f.photo_revision, f.box_left, f.box_top, f.box_right, "
                        + "f.box_bottom, f.landmarks_json, f.confidence, f.embedding_blob, f.cluster_id, "
                        + "f.assigned_by, f.excluded, f.created_at, "
                        + "p.photo_id, p.source_uri, p.source_kind, p.revision, p.taken_at, p.local_date, "
                        + "p.time_source, p.lat, p.lon, p.crs, p.coord_source, p.access_state, "
                        + "p.width, p.height, p.display_name, p.added_at, p.updated_at "
                        + "FROM face_detection f "
                        + "JOIN photo_ref p ON p.photo_id = f.photo_id "
                        + "LEFT JOIN person_wardrobe_scan w "
                        + "  ON w.cluster_id=f.cluster_id AND w.photo_id=p.photo_id AND w.photo_revision=p.revision "
                        + "WHERE f.cluster_id=? AND f.excluded=0 AND p.access_state='ok' "
                        + "  AND (w.state IS NULL OR w.state='queued') "
                        + "ORDER BY COALESCE(p.taken_at, 0) DESC "
                        + "LIMIT ?",
                new String[]{clusterId, Integer.toString(limit)});
        try {
            while (c.moveToNext()) {
                out.add(new ClusterPhotoFace(readFaceRowAt(c, 0), readPhotoRowAt(c, 14)));
            }
        } finally {
            c.close();
        }
        return out;
    }

    synchronized int[] wardrobeProgressForCluster(String clusterId) {
        SQLiteDatabase db = helper.getReadableDatabase();
        int total = queryInt(db,
                "SELECT COUNT(DISTINCT f.photo_id) FROM face_detection f "
                        + "JOIN photo_ref p ON p.photo_id=f.photo_id "
                        + "WHERE f.cluster_id=? AND f.excluded=0 AND p.access_state='ok'",
                new String[]{clusterId});
        int done = queryInt(db,
                "SELECT COUNT(*) FROM person_wardrobe_scan w "
                        + "JOIN photo_ref p ON p.photo_id=w.photo_id AND p.revision=w.photo_revision "
                        + "WHERE w.cluster_id=? AND p.access_state='ok' AND w.state='done'",
                new String[]{clusterId});
        int cutouts = queryInt(db,
                "SELECT COUNT(*) FROM region WHERE person_cluster_id=? AND mask_path IS NOT NULL",
                new String[]{clusterId});
        return new int[]{total, done, cutouts};
    }

    /** Atomically saves segmented transparent garment cutouts + features for one person's photo. */
    synchronized void saveCutoutsForPersonPhoto(
            String clusterId,
            String faceId,
            ItemFootprintDb.PhotoRow photo,
            String pipelineVersion,
            boolean isMe,
            List<ItemFootprintDb.NewRegionWithFeature> cutouts) {
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        db.beginTransaction();
        try {
            // Remove previous auto cutouts for this (clusterId, photoId) unless linked to a user item
            db.delete("region",
                    "photo_id=? AND person_cluster_id=? AND source='auto_cutout' "
                            + "AND region_id NOT IN (SELECT region_id FROM item_region)",
                    new String[]{photo.photoId, clusterId});

            int saved = 0;
            if (cutouts != null) {
                for (ItemFootprintDb.NewRegionWithFeature item : cutouts) {
                    ItemFootprintDb.RegionRow r = item.region;
                    ContentValues cv = new ContentValues();
                    cv.put("region_id", r.regionId);
                    cv.put("photo_id", r.photoId);
                    cv.put("box_left", r.left);
                    cv.put("box_top", r.top);
                    cv.put("box_right", r.right);
                    cv.put("box_bottom", r.bottom);
                    cv.put("source", r.source);
                    cv.put("person_tag", isMe ? "me" : "other");
                    cv.put("category", r.category);
                    if (r.maskPath != null) cv.put("mask_path", r.maskPath); else cv.putNull("mask_path");
                    cv.put("quality", r.quality);
                    if (r.note != null) cv.put("note", r.note); else cv.putNull("note");
                    cv.put("revision", r.revision);
                    cv.put("created_at", r.createdAt);
                    cv.put("updated_at", r.updatedAt);
                    cv.put("person_cluster_id", clusterId);
                    cv.put("face_id", faceId);
                    db.insertWithOnConflict("region", null, cv, SQLiteDatabase.CONFLICT_REPLACE);

                    ContentValues fcv = new ContentValues();
                    fcv.put("region_id", r.regionId);
                    fcv.put("region_revision", r.revision);
                    fcv.put("pipeline_version", pipelineVersion);
                    fcv.put("dim", item.vector.length);
                    fcv.put("vector_blob", ItemFootprintMath.floatsToLittleEndianBytes(item.vector));
                    fcv.put("histogram_blob", ItemFootprintMath.floatsToLittleEndianBytes(item.histogram));
                    fcv.put("created_at", now);
                    db.insertWithOnConflict("feature", null, fcv, SQLiteDatabase.CONFLICT_REPLACE);
                    saved++;
                }
            }

            ContentValues wcv = new ContentValues();
            wcv.put("cluster_id", clusterId);
            wcv.put("photo_id", photo.photoId);
            wcv.put("photo_revision", photo.revision);
            wcv.put("state", "done");
            wcv.put("cutout_count", saved);
            wcv.put("scanned_at", now);
            db.insertWithOnConflict("person_wardrobe_scan", null, wcv, SQLiteDatabase.CONFLICT_REPLACE);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    /** Lists extracted transparent PNG garment cutouts filtered by optional person cluster & category. */
    synchronized List<CutoutRow> listWardrobeCutouts(String clusterId, String category, int offset, int limit) {
        SQLiteDatabase db = helper.getReadableDatabase();
        StringBuilder sql = new StringBuilder();
        List<String> args = new ArrayList<String>();
        sql.append("SELECT r.region_id, r.photo_id, r.box_left, r.box_top, r.box_right, r.box_bottom, ")
           .append("r.source, r.person_tag, r.category, r.mask_path, r.quality, r.note, r.revision, ")
           .append("r.created_at, r.updated_at, r.person_cluster_id, r.face_id, ")
           .append("p.photo_id, p.source_uri, p.source_kind, p.revision, p.taken_at, p.local_date, ")
           .append("p.time_source, p.lat, p.lon, p.crs, p.coord_source, p.access_state, ")
           .append("p.width, p.height, p.display_name, p.added_at, p.updated_at, ")
           .append("COALESCE(pc.name, ''), ")
           .append("(SELECT ir.item_id FROM item_region ir WHERE ir.region_id=r.region_id AND ir.decision='confirmed' LIMIT 1), ")
           .append("(SELECT i.name FROM item_region ir JOIN item i ON i.item_id=ir.item_id WHERE ir.region_id=r.region_id AND ir.decision='confirmed' LIMIT 1) ")
           .append("FROM region r ")
           .append("JOIN photo_ref p ON p.photo_id=r.photo_id ")
           .append("LEFT JOIN person_cluster pc ON pc.cluster_id=r.person_cluster_id ")
           .append("WHERE r.mask_path IS NOT NULL AND r.mask_path != '' AND p.access_state='ok' ");
        if (clusterId != null && !clusterId.isEmpty() && !"all".equals(clusterId)) {
            sql.append("AND r.person_cluster_id=? ");
            args.add(clusterId);
        }
        if (category != null && !category.isEmpty() && !"all".equals(category)) {
            sql.append("AND r.category=? ");
            args.add(category);
        }
        sql.append("ORDER BY COALESCE(p.taken_at, 0) DESC, r.created_at DESC LIMIT ? OFFSET ?");
        args.add(Integer.toString(limit));
        args.add(Integer.toString(offset));

        List<CutoutRow> out = new ArrayList<CutoutRow>();
        Cursor c = db.rawQuery(sql.toString(), args.toArray(new String[args.size()]));
        try {
            while (c.moveToNext()) {
                ItemFootprintDb.RegionRow reg = new ItemFootprintDb.RegionRow(
                        c.getString(0), c.getString(1), c.getFloat(2), c.getFloat(3),
                        c.getFloat(4), c.getFloat(5), c.getString(6), c.getString(7),
                        c.getString(8), c.isNull(9) ? null : c.getString(9),
                        c.getString(10), c.isNull(11) ? null : c.getString(11),
                        c.getInt(12), c.getLong(13), c.getLong(14));
                String pCluster = c.isNull(15) ? null : c.getString(15);
                String fId = c.isNull(16) ? null : c.getString(16);
                ItemFootprintDb.PhotoRow photo = readPhotoRowAt(c, 17);
                String pName = c.isNull(34) ? "" : c.getString(34);
                String itemId = c.isNull(35) ? null : c.getString(35);
                String itemName = c.isNull(36) ? null : c.getString(36);
                out.add(new CutoutRow(reg, photo, pCluster, pName, fId, itemId, itemName));
            }
        } finally {
            c.close();
        }
        return out;
    }

    /** Deletes one extracted garment cutout (and its feature/item link), returning its cached mask filename. */
    synchronized String deleteCutout(String regionId) {
        if (regionId == null || regionId.isEmpty()) return null;
        SQLiteDatabase db = helper.getWritableDatabase();
        String maskPath = null;
        db.beginTransaction();
        try {
            Cursor c = db.query("region", new String[]{"mask_path"}, "region_id=?",
                    new String[]{regionId}, null, null, null);
            try {
                if (c.moveToFirst() && !c.isNull(0)) maskPath = c.getString(0);
            } finally {
                c.close();
            }
            db.delete("item_region", "region_id=?", new String[]{regionId});
            db.delete("feature", "region_id=?", new String[]{regionId});
            db.delete("region", "region_id=?", new String[]{regionId});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return maskPath;
    }

    /** Clears auto cutouts and scan markers for a person cluster so wardrobe can be cleanly re-extracted. */
    synchronized List<String> resetWardrobeForCluster(String clusterId) {
        List<String> files = new ArrayList<String>();
        if (clusterId == null || clusterId.isEmpty()) return files;
        SQLiteDatabase db = helper.getWritableDatabase();
        db.beginTransaction();
        try {
            Cursor c = db.rawQuery(
                    "SELECT region_id, mask_path FROM region "
                            + "WHERE person_cluster_id=? AND source='auto_cutout' "
                            + "AND region_id NOT IN (SELECT region_id FROM item_region WHERE decision='confirmed')",
                    new String[]{clusterId});
            List<String> regionIds = new ArrayList<String>();
            try {
                while (c.moveToNext()) {
                    regionIds.add(c.getString(0));
                    if (!c.isNull(1)) files.add(c.getString(1));
                }
            } finally {
                c.close();
            }
            for (String rid : regionIds) {
                db.delete("item_region", "region_id=?", new String[]{rid});
                db.delete("feature", "region_id=?", new String[]{rid});
                db.delete("region", "region_id=?", new String[]{rid});
            }
            db.delete("person_wardrobe_scan", "cluster_id=?", new String[]{clusterId});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return files;
    }

    /** Updates a cutout's embedding after Magic Eraser repair and bumps its revision for cache-busting. */
    synchronized int updateCutoutFeatureAndBumpRevision(
            String regionId, String pipelineVersion, float[] vector, float[] histogram) {
        if (regionId == null || regionId.isEmpty()) return 1;
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        int nextRev = 2;
        db.beginTransaction();
        try {
            Cursor c = db.query("region", new String[]{"revision"}, "region_id=?",
                    new String[]{regionId}, null, null, null);
            try {
                if (c.moveToFirst()) nextRev = c.getInt(0) + 1;
            } finally {
                c.close();
            }
            ContentValues rcv = new ContentValues();
            rcv.put("revision", nextRev);
            rcv.put("updated_at", now);
            db.update("region", rcv, "region_id=?", new String[]{regionId});

            if (vector != null && histogram != null) {
                ContentValues fcv = new ContentValues();
                fcv.put("region_id", regionId);
                fcv.put("region_revision", nextRev);
                fcv.put("pipeline_version", pipelineVersion);
                fcv.put("dim", vector.length);
                fcv.put("vector_blob", ItemFootprintMath.floatsToLittleEndianBytes(vector));
                fcv.put("histogram_blob", ItemFootprintMath.floatsToLittleEndianBytes(histogram));
                fcv.put("created_at", now);
                db.insertWithOnConflict("feature", null, fcv, SQLiteDatabase.CONFLICT_REPLACE);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return nextRev;
    }

    synchronized OutfitRow saveOutfit(String name, String basePhotoId, String mode, String layersJson, String previewFile) {
        SQLiteDatabase db = helper.getWritableDatabase();
        long now = System.currentTimeMillis();
        String outfitId = "outfit_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        ContentValues cv = new ContentValues();
        cv.put("outfit_id", outfitId);
        cv.put("name", name != null && !name.trim().isEmpty() ? name.trim() : "我的穿搭");
        if (basePhotoId != null && !basePhotoId.isEmpty()) cv.put("base_photo_id", basePhotoId);
        else cv.putNull("base_photo_id");
        cv.put("mode", mode != null ? mode : "tryon");
        cv.put("layers_json", layersJson != null ? layersJson : "[]");
        cv.put("preview_file", previewFile);
        cv.put("created_at", now);
        db.insertWithOnConflict("tryon_outfit", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
        return new OutfitRow(outfitId, cv.getAsString("name"), basePhotoId, cv.getAsString("mode"),
                cv.getAsString("layers_json"), previewFile, now);
    }

    synchronized List<OutfitRow> listOutfits() {
        SQLiteDatabase db = helper.getReadableDatabase();
        List<OutfitRow> out = new ArrayList<OutfitRow>();
        Cursor c = db.query("tryon_outfit", null, null, null, null, null, "created_at DESC");
        try {
            while (c.moveToNext()) {
                out.add(new OutfitRow(
                        c.getString(0),
                        c.getString(1),
                        c.isNull(2) ? null : c.getString(2),
                        c.getString(3),
                        c.getString(4),
                        c.getString(5),
                        c.getLong(6)));
            }
        } finally {
            c.close();
        }
        return out;
    }

    synchronized OutfitRow getOutfit(String outfitId) {
        SQLiteDatabase db = helper.getReadableDatabase();
        Cursor c = db.query("tryon_outfit", null, "outfit_id=?", new String[]{outfitId}, null, null, null);
        try {
            if (!c.moveToFirst()) return null;
            return new OutfitRow(
                    c.getString(0),
                    c.getString(1),
                    c.isNull(2) ? null : c.getString(2),
                    c.getString(3),
                    c.getString(4),
                    c.getString(5),
                    c.getLong(6));
        } finally {
            c.close();
        }
    }

    synchronized String deleteOutfit(String outfitId) {
        SQLiteDatabase db = helper.getWritableDatabase();
        String file = null;
        Cursor c = db.query("tryon_outfit", new String[]{"preview_file"}, "outfit_id=?",
                new String[]{outfitId}, null, null, null);
        try {
            if (c.moveToFirst()) file = c.getString(0);
        } finally {
            c.close();
        }
        db.delete("tryon_outfit", "outfit_id=?", new String[]{outfitId});
        return file;
    }

    private void recomputeClusterStatsLocked(SQLiteDatabase db, String clusterId, long now) {
        Cursor c = db.query("face_detection",
                new String[]{"face_id", "confidence", "box_left", "box_top", "box_right", "box_bottom", "embedding_blob"},
                "cluster_id=? AND excluded=0", new String[]{clusterId}, null, null, null);
        int count = 0;
        String bestFace = null;
        float bestScore = -1f;
        float[] sum = null;
        try {
            while (c.moveToNext()) {
                String fid = c.getString(0);
                float conf = c.getFloat(1);
                float area = Math.max(0f, (c.getFloat(4) - c.getFloat(2)) * (c.getFloat(5) - c.getFloat(3)));
                float s = conf + Math.min(0.35f, area * 2.5f);
                if (s > bestScore) {
                    bestScore = s;
                    bestFace = fid;
                }
                float[] emb = ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(6));
                if (sum == null) sum = new float[emb.length];
                if (emb.length == sum.length) {
                    for (int i = 0; i < sum.length; i++) sum[i] += emb[i];
                }
                count++;
            }
        } finally {
            c.close();
        }
        ContentValues cv = new ContentValues();
        cv.put("face_count", count);
        if (bestFace != null) cv.put("cover_face_id", bestFace);
        if (sum != null && count > 0) {
            try {
                float[] cent = ItemFootprintMath.l2Normalize(sum);
                cv.put("centroid_blob", ItemFootprintMath.floatsToLittleEndianBytes(cent));
            } catch (IllegalArgumentException ignored) { }
        }
        cv.put("updated_at", now);
        db.update("person_cluster", cv, "cluster_id=?", new String[]{clusterId});
    }

    private static Map<String, Integer> countDistinctPhotosByCluster(SQLiteDatabase db) {
        Map<String, Integer> map = new HashMap<String, Integer>();
        Cursor c = db.rawQuery(
                "SELECT f.cluster_id, COUNT(DISTINCT f.photo_id) FROM face_detection f "
                        + "JOIN photo_ref p ON p.photo_id=f.photo_id "
                        + "WHERE f.excluded=0 AND f.cluster_id IS NOT NULL AND p.access_state='ok' "
                        + "GROUP BY f.cluster_id",
                null);
        try {
            while (c.moveToNext()) map.put(c.getString(0), c.getInt(1));
        } finally {
            c.close();
        }
        return map;
    }

    private static Map<String, Integer> countCutoutsByCluster(SQLiteDatabase db) {
        Map<String, Integer> map = new HashMap<String, Integer>();
        Cursor c = db.rawQuery(
                "SELECT r.person_cluster_id, COUNT(*) FROM region r "
                        + "JOIN photo_ref p ON p.photo_id=r.photo_id "
                        + "WHERE r.person_cluster_id IS NOT NULL AND r.mask_path IS NOT NULL "
                        + "AND r.mask_path != '' AND p.access_state='ok' "
                        + "GROUP BY r.person_cluster_id",
                null);
        try {
            while (c.moveToNext()) map.put(c.getString(0), c.getInt(1));
        } finally {
            c.close();
        }
        return map;
    }

    private static int queryInt(SQLiteDatabase db, String sql, String[] args) {
        Cursor c = db.rawQuery(sql, args);
        try {
            return c.moveToFirst() ? c.getInt(0) : 0;
        } finally {
            c.close();
        }
    }

    private static FaceRow readFaceRow(Cursor c) {
        return readFaceRowAt(c, 0);
    }

    private static FaceRow readFaceRowAt(Cursor c, int o) {
        return new FaceRow(
                c.getString(o),
                c.getString(o + 1),
                c.getString(o + 2),
                c.getFloat(o + 3),
                c.getFloat(o + 4),
                c.getFloat(o + 5),
                c.getFloat(o + 6),
                c.isNull(o + 7) ? null : c.getString(o + 7),
                c.getFloat(o + 8),
                ItemFootprintMath.littleEndianBytesToFloats(c.getBlob(o + 9)),
                c.isNull(o + 10) ? null : c.getString(o + 10),
                c.getString(o + 11),
                c.getInt(o + 12) != 0,
                c.getLong(o + 13));
    }

    private static ItemFootprintDb.PhotoRow readPhotoRow(Cursor c) {
        return readPhotoRowAt(c, 0);
    }

    private static ItemFootprintDb.PhotoRow readPhotoRowAt(Cursor c, int o) {
        return new ItemFootprintDb.PhotoRow(
                c.getString(o),
                c.getString(o + 1),
                c.getString(o + 2),
                c.getString(o + 3),
                c.isNull(o + 4) ? null : c.getLong(o + 4),
                c.isNull(o + 5) ? null : c.getString(o + 5),
                c.getString(o + 6),
                c.isNull(o + 7) ? null : c.getDouble(o + 7),
                c.isNull(o + 8) ? null : c.getDouble(o + 8),
                c.isNull(o + 9) ? null : c.getString(o + 9),
                c.isNull(o + 10) ? null : c.getString(o + 10),
                c.getString(o + 11),
                c.getInt(o + 12),
                c.getInt(o + 13),
                c.isNull(o + 14) ? null : c.getString(o + 14),
                c.getLong(o + 15),
                c.getLong(o + 16));
    }
}
