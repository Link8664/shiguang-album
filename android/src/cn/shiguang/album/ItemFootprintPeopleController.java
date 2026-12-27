package cn.shiguang.album;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;

/**
 * Orchestrates the 3-tab offline People Clustering -> Transparent Garment Cutout Wardrobe ->
 * 2D Virtual Try-On pipeline on top of ItemFootprintEngine's isolated DB and LiteRT runtimes.
 * 100% local on-device execution with zero network access.
 */
final class ItemFootprintPeopleController {
    private static final int FACE_DECODE_MAX_EDGE = 512;
    private static final int FACE_AVATAR_SIZE = 220;
    private static final float CLUSTER_ASSIGN_THRESHOLD = 0.60f;
    private static final float CLUSTER_MERGE_THRESHOLD = 0.66f;
    private static final int LIVE_CLUSTER_INTERVAL = 35;

    private final ItemFootprintEngine engine;
    private final ItemFootprintDb db;
    private final ItemFootprintPeopleStore store;
    private final ItemFootprintFaceEngine faceEngine;
    private final ItemFootprintGarmentSegmenter segmenter;
    private final ItemFootprintInpainter inpainter;
    private final File cacheDir;

    private final ExecutorService faceExecutor = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "shiguang-face-scan");
            t.setDaemon(true);
            return t;
        }
    });

    private final ExecutorService wardrobeExecutor = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "shiguang-wardrobe-extract");
            t.setDaemon(true);
            return t;
        }
    });

    // Face scan state
    private final Object faceLock = new Object();
    private boolean faceScanRunning;
    private boolean faceScanPaused;
    private boolean facePauseRequested;
    private boolean faceCancelRequested;
    private String facePauseReason;
    private Future<?> faceScanFuture;

    // Person wardrobe extraction state
    private final Object wardrobeLock = new Object();
    private boolean wardrobeRunning;
    private boolean wardrobePaused;
    private boolean wardrobeCancelRequested;
    private String wardrobeClusterId;
    private String wardrobePauseReason;
    private Future<?> wardrobeFuture;

    ItemFootprintPeopleController(
            ItemFootprintEngine engine,
            ItemFootprintDb db,
            ItemFootprintPeopleStore store,
            ItemFootprintFaceEngine faceEngine,
            ItemFootprintGarmentSegmenter segmenter,
            ItemFootprintInpainter inpainter,
            File cacheDir) {
        this.engine = engine;
        this.db = db;
        this.store = store;
        this.faceEngine = faceEngine;
        this.segmenter = segmenter;
        this.inpainter = inpainter;
        this.cacheDir = cacheDir;
    }

    /** Fast single-transaction bulk import of ALL (limit=0) or recent N album photos. */
    JSONObject importAlbumScope(DeviceLibrary library, int limit, boolean autoStartFaceScan) throws Exception {
        if (library == null) throw new IllegalStateException("请先在拾光主页面开启本机相册权限");
        List<DeviceLibrary.ItemPhotoSnapshot> snaps = library.listItemPhotoSnapshots(limit);
        long now = System.currentTimeMillis();
        List<ItemFootprintDb.PhotoRow> rows = new ArrayList<ItemFootprintDb.PhotoRow>(snaps.size());
        for (DeviceLibrary.ItemPhotoSnapshot snap : snaps) {
            Double lat = snap.hasGps ? snap.lat : null;
            Double lon = snap.hasGps ? snap.lon : null;
            ItemFootprintEngine.TimeMeta tm = engine.resolveTimeMetaForAlbum(
                    snap.takenAt, snap.captured, lat, lon);
            rows.add(new ItemFootprintDb.PhotoRow(
                    snap.photoId,
                    snap.uri.toString(),
                    "album",
                    snap.revision,
                    tm.takenAt,
                    tm.localDate,
                    tm.timeSource,
                    lat,
                    lon,
                    snap.hasGps ? "WGS84" : null,
                    snap.hasGps ? "album_cache" : null,
                    "ok",
                    0,
                    0,
                    snap.displayName,
                    now,
                    now));
        }
        int[] counts = db.upsertPhotosBulk(rows);
        if (autoStartFaceScan && faceEngine.isAvailable()) {
            startFaceScan();
        }
        return new JSONObject()
                .put("totalInScope", snaps.size())
                .put("added", counts[0])
                .put("duplicate", counts[1])
                .put("faceScan", faceScanStatusJson());
    }

    /** Lightweight top-level state for the 3-tab UI (never serializes 8000 photo rows!). */
    JSONObject overviewJson() throws Exception {
        List<ItemFootprintPeopleStore.ClusterRow> activePeople = store.listClusters(false);
        List<ItemFootprintPeopleStore.ClusterRow> allPeople = store.listClusters(true);
        int ignoredCount = Math.max(0, allPeople.size() - activePeople.size());
        JSONArray peopleArr = new JSONArray();
        for (ItemFootprintPeopleStore.ClusterRow c : activePeople) {
            peopleArr.put(clusterToJson(c));
        }
        JSONArray outfitsArr = new JSONArray();
        for (ItemFootprintPeopleStore.OutfitRow o : store.listOutfits()) {
            outfitsArr.put(outfitToJson(o));
        }
        return new JSONObject()
                .put("offlineOnlyBuild", engine.isOfflineOnlyBuild())
                .put("models", new JSONObject()
                        .put("face", faceEngine.metadataJson())
                        .put("segmenter", segmenter.metadataJson())
                        .put("inpainter", inpainter.metadataJson())
                        .put("embedder", engine.embedderMetadataJson())
                        .put("pose", engine.poseMetadataJson()))
                .put("faceScan", faceScanStatusJson())
                .put("wardrobeScan", wardrobeScanStatusJson())
                .put("people", peopleArr)
                .put("ignoredPeopleCount", ignoredCount)
                .put("outfits", outfitsArr)
                .put("items", engine.listItemsSummaryJson());
    }

    JSONObject faceScanStatusJson() throws Exception {
        ItemFootprintPeopleStore.FaceScanSummary s = store.getFaceScanSummary();
        boolean running;
        boolean paused;
        String reason;
        synchronized (faceLock) {
            running = faceScanRunning;
            paused = faceScanPaused;
            reason = facePauseReason;
        }
        return new JSONObject()
                .put("totalPhotos", s.totalPhotos)
                .put("scannedPhotos", s.scannedPhotos)
                .put("photosWithFaces", s.photosWithFaces)
                .put("totalFaces", s.totalFaces)
                .put("activePeople", s.activePeople)
                .put("ignoredPeople", s.ignoredPeople)
                .put("running", running)
                .put("paused", paused)
                .put("pauseReason", reason == null ? JSONObject.NULL : reason);
    }

    JSONObject startFaceScan() throws Exception {
        if (!faceEngine.isAvailable()) {
            throw new IllegalStateException(faceEngine.unavailableReason() != null
                    ? faceEngine.unavailableReason() : "离线人脸模型不可用");
        }
        synchronized (faceLock) {
            if (faceScanRunning) return faceScanStatusJson();
            faceScanRunning = true;
            faceScanPaused = false;
            facePauseRequested = false;
            faceCancelRequested = false;
            facePauseReason = null;
        }
        store.resetStaleFaceScans();
        emitFaceScanEvent();
        Future<?> future = faceExecutor.submit(new Runnable() {
            @Override public void run() {
                runFaceScanLoop();
            }
        });
        synchronized (faceLock) {
            faceScanFuture = future;
        }
        return faceScanStatusJson();
    }

    JSONObject pauseFaceScan(String reason) throws Exception {
        synchronized (faceLock) {
            facePauseRequested = true;
            if (reason != null && !reason.trim().isEmpty()) {
                facePauseReason = reason.trim();
            }
        }
        emitFaceScanEvent();
        return faceScanStatusJson();
    }

    JSONObject cancelFaceScan() throws Exception {
        synchronized (faceLock) {
            faceCancelRequested = true;
            facePauseRequested = false;
            faceScanPaused = false;
            facePauseReason = null;
        }
        emitFaceScanEvent();
        return faceScanStatusJson();
    }

    private void runFaceScanLoop() {
        int newFacesSinceCluster = 0;
        int photosSinceEmit = 0;
        boolean clusteredOnce = false;
        try {
            while (true) {
                synchronized (faceLock) {
                    if (faceCancelRequested) {
                        faceScanRunning = false;
                        faceScanPaused = false;
                        facePauseRequested = false;
                        break;
                    }
                    if (facePauseRequested) {
                        faceScanRunning = false;
                        faceScanPaused = true;
                        facePauseRequested = false;
                        break;
                    }
                }

                String guard = engine.checkDeviceGuardrailsPublic();
                if (guard != null) {
                    synchronized (faceLock) {
                        faceScanRunning = false;
                        faceScanPaused = true;
                        facePauseRequested = false;
                        facePauseReason = guard;
                    }
                    break;
                }

                ItemFootprintDb.PhotoRow photo = store.claimNextUnscannedFacePhoto();
                if (photo == null) {
                    synchronized (faceLock) {
                        faceScanRunning = false;
                        faceScanPaused = false;
                        facePauseRequested = false;
                        facePauseReason = null;
                    }
                    break;
                }

                int foundFaces = processSingleFacePhoto(photo);
                newFacesSinceCluster += foundFaces;
                photosSinceEmit++;

                int clusterBatch = clusteredOnce ? LIVE_CLUSTER_INTERVAL : 12;
                if (newFacesSinceCluster >= clusterBatch) {
                    store.runOfflineClustering(CLUSTER_ASSIGN_THRESHOLD, CLUSTER_MERGE_THRESHOLD);
                    clusteredOnce = true;
                    newFacesSinceCluster = 0;
                    emitFaceScanEvent();
                    photosSinceEmit = 0;
                } else if (photosSinceEmit >= 6) {
                    emitFaceScanEvent();
                    photosSinceEmit = 0;
                }
            }
            if (newFacesSinceCluster > 0) {
                store.runOfflineClustering(CLUSTER_ASSIGN_THRESHOLD, CLUSTER_MERGE_THRESHOLD);
            }
        } finally {
            synchronized (faceLock) {
                faceScanRunning = false;
            }
            emitFaceScanEvent();
        }
    }

    private int processSingleFacePhoto(ItemFootprintDb.PhotoRow photo) {
        Bitmap bmp = null;
        try {
            bmp = engine.decodeUprightPublic(Uri.parse(photo.sourceUri), FACE_DECODE_MAX_EDGE);
            if (bmp == null) {
                store.commitPhotoFaceScan(photo, 0, 0, null, "skipped");
                return 0;
            }
            ItemFootprintFaceEngine.FaceScanResult res = faceEngine.detectAndEmbedFaces(bmp);
            List<String> faceIds = store.commitPhotoFaceScan(
                    photo, bmp.getWidth(), bmp.getHeight(), res.faces, "done");
            // Pre-cache crisp padded square face avatars while bitmap is already in RAM
            for (int i = 0; i < Math.min(faceIds.size(), res.faces.size()); i++) {
                cacheFaceAvatar(faceIds.get(i), bmp, res.faces.get(i).box);
            }
            return faceIds.size();
        } catch (SecurityException revoked) {
            db.updatePhotoAccessState(photo.photoId, "revoked", "照片授权已失效", engine.pipelineVersion());
            store.commitPhotoFaceScan(photo, 0, 0, null, "skipped");
            return 0;
        } catch (Throwable err) {
            store.commitPhotoFaceScan(photo, 0, 0, null, "failed");
            return 0;
        } finally {
            if (bmp != null && !bmp.isRecycled()) bmp.recycle();
        }
    }

    JSONObject listPeopleJson(boolean includeIgnored) throws Exception {
        List<ItemFootprintPeopleStore.ClusterRow> clusters = store.listClusters(includeIgnored);
        JSONArray active = new JSONArray();
        JSONArray ignored = new JSONArray();
        for (ItemFootprintPeopleStore.ClusterRow c : clusters) {
            if (c.isIgnored) ignored.put(clusterToJson(c));
            else active.put(clusterToJson(c));
        }
        return new JSONObject()
                .put("people", active)
                .put("ignored", ignored);
    }

    JSONObject getPersonDetailJson(String clusterId, int offset, int limit) throws Exception {
        ItemFootprintPeopleStore.ClusterRow c = store.getCluster(clusterId);
        if (c == null) throw new IllegalArgumentException("人物不存在");
        int safeLimit = Math.max(12, Math.min(200, limit <= 0 ? 60 : limit));
        int safeOffset = Math.max(0, offset);
        List<ItemFootprintPeopleStore.ClusterPhotoFace> page =
                store.listClusterFacesPaged(clusterId, safeOffset, safeLimit);
        JSONArray photos = new JSONArray();
        for (ItemFootprintPeopleStore.ClusterPhotoFace row : page) {
            photos.put(new JSONObject()
                    .put("faceId", row.face.faceId)
                    .put("photoId", row.photo.photoId)
                    .put("sourceKind", row.photo.sourceKind)
                    .put("localDate", row.photo.localDate == null ? JSONObject.NULL : row.photo.localDate)
                    .put("takenAt", row.photo.takenAt == null ? JSONObject.NULL : row.photo.takenAt)
                    .put("width", row.photo.width)
                    .put("height", row.photo.height)
                    .put("confidence", row.face.confidence)
                    .put("assignedBy", row.face.assignedBy)
                    .put("faceBox", new JSONObject()
                            .put("left", row.face.left)
                            .put("top", row.face.top)
                            .put("right", row.face.right)
                            .put("bottom", row.face.bottom)));
        }
        int[] wp = store.wardrobeProgressForCluster(clusterId);
        return new JSONObject()
                .put("person", clusterToJson(c))
                .put("photos", photos)
                .put("offset", safeOffset)
                .put("hasMore", page.size() >= safeLimit)
                .put("wardrobeProgress", new JSONObject()
                        .put("totalPhotos", wp[0])
                        .put("extractedPhotos", wp[1])
                        .put("cutoutCount", wp[2]))
                .put("wardrobeScan", wardrobeScanStatusJson());
    }

    JSONObject updatePersonJson(String clusterId, String name, Boolean isMe, Boolean isIgnored,
            Boolean isPinned, String coverFaceId) throws Exception {
        ItemFootprintPeopleStore.ClusterRow updated = store.updateCluster(
                clusterId, name, isMe, isIgnored, isPinned, coverFaceId);
        if (updated == null) throw new IllegalArgumentException("人物不存在");
        return new JSONObject().put("person", clusterToJson(updated));
    }

    JSONObject mergePeopleJson(String sourceClusterId, String targetClusterId) throws Exception {
        ItemFootprintPeopleStore.ClusterRow merged = store.mergeClusters(sourceClusterId, targetClusterId);
        if (merged == null) throw new IllegalArgumentException("目标人物不存在");
        return new JSONObject().put("person", clusterToJson(merged));
    }

    JSONObject batchIgnorePeopleJson(List<String> clusterIds, boolean ignored) throws Exception {
        int count = store.batchSetIgnored(clusterIds, ignored);
        return new JSONObject()
                .put("ok", true)
                .put("count", count)
                .put("ignored", ignored);
    }

    JSONObject batchMergePeopleJson(List<String> sourceClusterIds, String targetClusterId) throws Exception {
        ItemFootprintPeopleStore.ClusterRow merged = store.batchMergeClusters(sourceClusterIds, targetClusterId);
        if (merged == null) throw new IllegalArgumentException("目标人物不存在");
        int mergedCount = 0;
        if (sourceClusterIds != null) {
            for (String id : sourceClusterIds) {
                if (id != null && !id.equals(targetClusterId)) mergedCount++;
            }
        }
        return new JSONObject()
                .put("person", clusterToJson(merged))
                .put("mergedCount", mergedCount);
    }

    JSONObject reassignFacesJson(List<String> faceIds, String targetClusterId) throws Exception {
        store.reassignFaces(faceIds, targetClusterId);
        return new JSONObject()
                .put("ok", true)
                .put("movedCount", faceIds.size())
                .put("targetClusterId", targetClusterId);
    }

    JSONObject excludeFacesJson(List<String> faceIds) throws Exception {
        store.excludeFaces(faceIds);
        return new JSONObject()
                .put("ok", true)
                .put("removedCount", faceIds.size());
    }

    JSONObject restoreFacesJson(List<String> faceIds, String clusterId) throws Exception {
        store.restoreFaces(faceIds, clusterId);
        return new JSONObject()
                .put("ok", true)
                .put("restoredCount", faceIds.size());
    }

    JSONObject reclusterPeopleJson() throws Exception {
        store.runOfflineClustering(CLUSTER_ASSIGN_THRESHOLD, CLUSTER_MERGE_THRESHOLD);
        return listPeopleJson(true);
    }

    // ==================== PERSON WARDROBE CUTOUT EXTRACTION ====================

    JSONObject wardrobeScanStatusJson() throws Exception {
        boolean running;
        boolean paused;
        String cid;
        String reason;
        synchronized (wardrobeLock) {
            running = wardrobeRunning;
            paused = wardrobePaused;
            cid = wardrobeClusterId;
            reason = wardrobePauseReason;
        }
        int total = 0;
        int done = 0;
        int cutouts = 0;
        if (cid != null && !cid.isEmpty()) {
            int[] p = store.wardrobeProgressForCluster(cid);
            total = p[0];
            done = p[1];
            cutouts = p[2];
        }
        return new JSONObject()
                .put("running", running)
                .put("paused", paused)
                .put("clusterId", cid == null ? JSONObject.NULL : cid)
                .put("totalPhotos", total)
                .put("extractedPhotos", done)
                .put("cutoutCount", cutouts)
                .put("pauseReason", reason == null ? JSONObject.NULL : reason);
    }

    JSONObject startWardrobeExtract(final String clusterId) throws Exception {
        if (!segmenter.isAvailable()) {
            throw new IllegalStateException("离线服饰抠图模型不可用");
        }
        final ItemFootprintPeopleStore.ClusterRow cluster = store.getCluster(clusterId);
        if (cluster == null) throw new IllegalArgumentException("请先选择一个人物");
        synchronized (wardrobeLock) {
            if (wardrobeRunning && clusterId.equals(wardrobeClusterId)) {
                return wardrobeScanStatusJson();
            }
            wardrobeCancelRequested = false;
            wardrobePaused = false;
            wardrobePauseReason = null;
            wardrobeClusterId = clusterId;
            wardrobeRunning = true;
        }
        emitWardrobeEvent();
        Future<?> f = wardrobeExecutor.submit(new Runnable() {
            @Override public void run() {
                runWardrobeExtractLoop(clusterId, cluster.isMe);
            }
        });
        synchronized (wardrobeLock) {
            wardrobeFuture = f;
        }
        return wardrobeScanStatusJson();
    }

    JSONObject stopWardrobeExtract() throws Exception {
        synchronized (wardrobeLock) {
            wardrobeCancelRequested = true;
            wardrobePaused = true;
            wardrobePauseReason = "已暂停衣服抠图提取";
        }
        emitWardrobeEvent();
        return wardrobeScanStatusJson();
    }

    JSONObject deleteCutoutJson(String regionId) throws Exception {
        String maskPath = store.deleteCutout(regionId);
        if (maskPath != null && !maskPath.isEmpty()) {
            File f = new File(cacheDir, maskPath);
            if (f.exists()) f.delete();
            File orig = backupFileFor(maskPath);
            if (orig.exists()) orig.delete();
        }
        engine.invalidateVectorIndexPublic();
        return new JSONObject().put("ok", true).put("regionId", regionId);
    }

    JSONObject magicEraseCutoutJson(String regionId, JSONArray strokesArr, boolean transparentMode) throws Exception {
        ItemFootprintDb.RegionRow reg = db.getRegion(regionId);
        if (reg == null || reg.maskPath == null || reg.maskPath.isEmpty()) {
            throw new IllegalArgumentException("未找到该单品透明抠图");
        }
        File cutoutFile = new File(cacheDir, reg.maskPath);
        if (!cutoutFile.exists()) {
            throw new IllegalStateException("单品抠图文件不存在");
        }
        List<ItemFootprintInpainter.BrushStroke> strokes = new ArrayList<ItemFootprintInpainter.BrushStroke>();
        if (strokesArr != null) {
            for (int i = 0; i < strokesArr.length(); i++) {
                JSONObject st = strokesArr.optJSONObject(i);
                if (st == null) continue;
                JSONArray pts = st.optJSONArray("points");
                if (pts == null || pts.length() == 0) continue;
                float radius = (float) st.optDouble("radius", 0.045);
                float[] xs = new float[pts.length()];
                float[] ys = new float[pts.length()];
                for (int k = 0; k < pts.length(); k++) {
                    JSONObject pt = pts.optJSONObject(k);
                    if (pt == null) continue;
                    xs[k] = (float) pt.optDouble("x", 0.5);
                    ys[k] = (float) pt.optDouble("y", 0.5);
                }
                strokes.add(new ItemFootprintInpainter.BrushStroke(xs, ys, Math.max(0.012f, Math.min(0.18f, radius))));
            }
        }
        if (strokes.isEmpty()) {
            throw new IllegalArgumentException("请先用手指涂抹要消除的区域");
        }

        // Preserve one-time pre-erase backup so user can always restore original cutout
        File backupFile = backupFileFor(reg.maskPath);
        if (!backupFile.exists()) {
            writeBytesQuietly(backupFile, readFileBytes(cutoutFile));
        }

        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap currentBmp = BitmapFactory.decodeFile(cutoutFile.getAbsolutePath(), opts);
        if (currentBmp == null) {
            throw new IllegalStateException("读取单品图片失败");
        }
        ItemFootprintInpainter.InpaintResult res;
        try {
            res = inpainter.magicEraseCutout(currentBmp, strokes, transparentMode);
        } finally {
            currentBmp.recycle();
        }
        if (res == null || res.bitmap == null) {
            throw new IllegalStateException("离线修补未产生输出");
        }
        int nextRev;
        try {
            writePngQuietly(cutoutFile, res.bitmap);
            ItemFootprintEmbedder.EmbeddingResult emb = engine.embedCutoutBitmapPublic(res.bitmap);
            nextRev = store.updateCutoutFeatureAndBumpRevision(
                    regionId, engine.pipelineVersion(), emb.vector, emb.histogram);
            engine.invalidateVectorIndexPublic();
        } finally {
            res.bitmap.recycle();
        }
        return new JSONObject()
                .put("ok", true)
                .put("regionId", regionId)
                .put("revision", nextRev)
                .put("inferenceMs", res.inferenceMs)
                .put("backend", res.backend)
                .put("hasBackup", backupFile.exists());
    }

    JSONObject restoreCutoutOriginalJson(String regionId) throws Exception {
        ItemFootprintDb.RegionRow reg = db.getRegion(regionId);
        if (reg == null || reg.maskPath == null || reg.maskPath.isEmpty()) {
            throw new IllegalArgumentException("单品不存在");
        }
        File cutoutFile = new File(cacheDir, reg.maskPath);
        File backupFile = backupFileFor(reg.maskPath);
        if (!backupFile.exists()) {
            throw new IllegalStateException("当前已经是原始抠图");
        }
        writeBytesQuietly(cutoutFile, readFileBytes(backupFile));
        backupFile.delete();

        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap restored = BitmapFactory.decodeFile(cutoutFile.getAbsolutePath(), opts);
        int nextRev = reg.revision + 1;
        if (restored != null) {
            try {
                ItemFootprintEmbedder.EmbeddingResult emb = engine.embedCutoutBitmapPublic(restored);
                nextRev = store.updateCutoutFeatureAndBumpRevision(
                        regionId, engine.pipelineVersion(), emb.vector, emb.histogram);
                engine.invalidateVectorIndexPublic();
            } finally {
                restored.recycle();
            }
        }
        return new JSONObject()
                .put("ok", true)
                .put("regionId", regionId)
                .put("revision", nextRev)
                .put("hasBackup", false);
    }

    private File backupFileFor(String maskPath) {
        String base = maskPath.endsWith(".png") ? maskPath.substring(0, maskPath.length() - 4) : maskPath;
        return new File(cacheDir, base + "_orig.png");
    }

    JSONObject reextractWardrobeJson(final String clusterId) throws Exception {
        if (!segmenter.isAvailable()) {
            throw new IllegalStateException("离线服饰抠图模型不可用");
        }
        synchronized (wardrobeLock) {
            wardrobeCancelRequested = true;
        }
        Future<?> prev;
        synchronized (wardrobeLock) { prev = wardrobeFuture; }
        if (prev != null) {
            try { prev.get(); } catch (Exception ignored) { }
        }
        List<String> staleFiles = store.resetWardrobeForCluster(clusterId);
        for (String name : staleFiles) {
            if (name != null && !name.isEmpty()) {
                File f = new File(cacheDir, name);
                if (f.exists()) f.delete();
                File orig = backupFileFor(name);
                if (orig.exists()) orig.delete();
            }
        }
        engine.invalidateVectorIndexPublic();
        return startWardrobeExtract(clusterId);
    }

    private void runWardrobeExtractLoop(String clusterId, boolean isMe) {
        String pv = engine.pipelineVersion();
        int step = 0;
        try {
            while (true) {
                synchronized (wardrobeLock) {
                    if (wardrobeCancelRequested) {
                        wardrobeRunning = false;
                        break;
                    }
                }
                String guard = engine.checkDeviceGuardrailsPublic();
                if (guard != null) {
                    synchronized (wardrobeLock) {
                        wardrobeRunning = false;
                        wardrobePaused = true;
                        wardrobePauseReason = guard;
                    }
                    break;
                }
                List<ItemFootprintPeopleStore.ClusterPhotoFace> batch =
                        store.listUnextractedFacesForCluster(clusterId, 1);
                if (batch.isEmpty()) {
                    synchronized (wardrobeLock) {
                        wardrobeRunning = false;
                        wardrobePaused = false;
                        wardrobePauseReason = null;
                    }
                    break;
                }
                extractCutoutsForSinglePhoto(clusterId, isMe, batch.get(0), pv);
                engine.invalidateVectorIndexPublic();
                step++;
                if (step <= 2 || step % 2 == 0) emitWardrobeEvent();
            }
        } finally {
            synchronized (wardrobeLock) {
                wardrobeRunning = false;
            }
            emitWardrobeEvent();
        }
    }

    private void extractCutoutsForSinglePhoto(
            String clusterId,
            boolean isMe,
            ItemFootprintPeopleStore.ClusterPhotoFace item,
            String pv) {
        Bitmap bmp = null;
        try {
            ItemFootprintMath.Box faceBox = new ItemFootprintMath.Box(
                    item.face.left, item.face.top, item.face.right, item.face.bottom);

            // Inspect all detected faces in the same photo for Voronoi separation & crowd-sliver filtering
            List<ItemFootprintPeopleStore.FaceRow> allPhotoFaces = store.listFacesForPhoto(item.photo.photoId);
            if (allPhotoFaces.size() >= 4 && faceBox.width() < 0.068f && faceBox.height() < 0.068f) {
                // Skip tiny faces in large group photos (shoulder-to-shoulder slivers produce low-value cutouts)
                store.saveCutoutsForPersonPhoto(clusterId, item.face.faceId, item.photo, pv, isMe, null);
                return;
            }
            List<ItemFootprintMath.Box> otherFaces = new ArrayList<ItemFootprintMath.Box>();
            for (ItemFootprintPeopleStore.FaceRow fr : allPhotoFaces) {
                if (fr.faceId.equals(item.face.faceId)) continue;
                otherFaces.add(new ItemFootprintMath.Box(fr.left, fr.top, fr.right, fr.bottom));
            }

            bmp = engine.decodeUprightPublic(Uri.parse(item.photo.sourceUri), ItemFootprintEngine.ANALYSIS_MAX_EDGE);
            if (bmp == null) {
                store.saveCutoutsForPersonPhoto(clusterId, item.face.faceId, item.photo, pv, isMe, null);
                return;
            }

            // Optional pose alignment for accurate upper/lower body split
            ItemFootprintMath.Landmark[] matchedLandmarks = null;
            if (engine.isPoseAvailablePublic()) {
                try {
                    ItemFootprintPoseDetector.PoseDetectionResult poseRes = engine.detectPosePublic(bmp);
                    ItemFootprintPoseDetector.PersonPose matched =
                            ItemFootprintPoseDetector.matchPoseForFace(poseRes, faceBox);
                    if (matched != null) {
                        matchedLandmarks = matched.landmarks;
                    }
                } catch (Throwable ignored) { }
            }

            ItemFootprintGarmentSegmenter.ExtractionResult segRes =
                    segmenter.extractForPerson(bmp, faceBox, otherFaces, matchedLandmarks, inpainter);

            long now = System.currentTimeMillis();
            List<ItemFootprintDb.NewRegionWithFeature> toWrite = new ArrayList<ItemFootprintDb.NewRegionWithFeature>();
            for (ItemFootprintGarmentSegmenter.ExtractedCutout cut : segRes.cutouts) {
                try {
                    String regionId = "cut_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14);
                    String fileName = "cutout_" + regionId + ".png";
                    File outFile = new File(cacheDir, fileName);
                    writePngQuietly(outFile, cut.cutoutBitmap);

                    ItemFootprintEmbedder.EmbeddingResult emb = engine.embedCutoutBitmapPublic(cut.cutoutBitmap);
                    ItemFootprintDb.RegionRow reg = new ItemFootprintDb.RegionRow(
                            regionId,
                            item.photo.photoId,
                            cut.box.left, cut.box.top, cut.box.right, cut.box.bottom,
                            "auto_cutout",
                            isMe ? "me" : "other",
                            cut.category,
                            fileName,
                            "ok",
                            "透明单品抠图",
                            1,
                            now,
                            now);
                    toWrite.add(new ItemFootprintDb.NewRegionWithFeature(reg, emb.vector, emb.histogram));
                } finally {
                    if (cut.cutoutBitmap != null && !cut.cutoutBitmap.isRecycled()) {
                        cut.cutoutBitmap.recycle();
                    }
                }
            }
            store.saveCutoutsForPersonPhoto(clusterId, item.face.faceId, item.photo, pv, isMe, toWrite);
        } catch (Throwable err) {
            store.saveCutoutsForPersonPhoto(clusterId, item.face.faceId, item.photo, pv, isMe, null);
        } finally {
            if (bmp != null && !bmp.isRecycled()) bmp.recycle();
        }
    }

    JSONObject listWardrobeJson(String clusterId, String category, int offset, int limit) throws Exception {
        int safeLimit = Math.max(12, Math.min(200, limit <= 0 ? 80 : limit));
        int safeOffset = Math.max(0, offset);
        List<ItemFootprintPeopleStore.CutoutRow> rows =
                store.listWardrobeCutouts(clusterId, category, safeOffset, safeLimit);
        JSONArray arr = new JSONArray();
        for (ItemFootprintPeopleStore.CutoutRow r : rows) {
            boolean hasBackup = r.region.maskPath != null && !r.region.maskPath.isEmpty()
                    && backupFileFor(r.region.maskPath).exists();
            arr.put(new JSONObject()
                    .put("regionId", r.region.regionId)
                    .put("photoId", r.photo.photoId)
                    .put("sourceKind", r.photo.sourceKind)
                    .put("category", r.region.category)
                    .put("localDate", r.photo.localDate == null ? JSONObject.NULL : r.photo.localDate)
                    .put("takenAt", r.photo.takenAt == null ? JSONObject.NULL : r.photo.takenAt)
                    .put("personClusterId", r.personClusterId == null ? JSONObject.NULL : r.personClusterId)
                    .put("personName", r.personName == null ? "" : r.personName)
                    .put("faceId", r.faceId == null ? JSONObject.NULL : r.faceId)
                    .put("itemId", r.itemId == null ? JSONObject.NULL : r.itemId)
                    .put("itemName", r.itemName == null ? JSONObject.NULL : r.itemName)
                    .put("revision", r.region.revision)
                    .put("hasBackup", hasBackup)
                    .put("box", new JSONObject()
                            .put("left", r.region.left)
                            .put("top", r.region.top)
                            .put("right", r.region.right)
                            .put("bottom", r.region.bottom)));
        }
        return new JSONObject()
                .put("cutouts", arr)
                .put("offset", safeOffset)
                .put("hasMore", rows.size() >= safeLimit)
                .put("items", engine.listItemsSummaryJson());
    }

    // ==================== 2D VIRTUAL TRY-ON & OOTD ====================

    /** Detects shoulder/hip/face anchors on a portrait photo so 2D try-on garments snap accurately. */
    JSONObject detectTryOnAnchorsJson(String photoId, String clusterId) throws Exception {
        ItemFootprintDb.PhotoRow photo = db.getPhoto(photoId);
        if (photo == null) throw new IllegalArgumentException("未找到该底图照片");
        Bitmap bmp = engine.decodeUprightPublic(Uri.parse(photo.sourceUri), ItemFootprintEngine.ANALYSIS_MAX_EDGE);
        if (bmp == null) throw new IOException("无法解码底图照片");
        try {
            ItemFootprintMath.Box targetFace = null;
            List<ItemFootprintPeopleStore.FaceRow> faces = store.listFacesForPhoto(photoId);
            if (clusterId != null && !clusterId.isEmpty()) {
                for (ItemFootprintPeopleStore.FaceRow f : faces) {
                    if (clusterId.equals(f.clusterId)) {
                        targetFace = new ItemFootprintMath.Box(f.left, f.top, f.right, f.bottom);
                        break;
                    }
                }
            }
            if (targetFace == null && !faces.isEmpty()) {
                ItemFootprintPeopleStore.FaceRow f = faces.get(0);
                targetFace = new ItemFootprintMath.Box(f.left, f.top, f.right, f.bottom);
            }
            if (targetFace == null && faceEngine.isAvailable()) {
                ItemFootprintFaceEngine.FaceScanResult fr = faceEngine.detectAndEmbedFaces(bmp);
                if (!fr.faces.isEmpty()) targetFace = fr.faces.get(0).box;
            }

            JSONObject anchors = new JSONObject();
            if (targetFace != null) {
                anchors.put("faceBox", new JSONObject()
                        .put("left", targetFace.left)
                        .put("top", targetFace.top)
                        .put("right", targetFace.right)
                        .put("bottom", targetFace.bottom));
            }
            if (engine.isPoseAvailablePublic()) {
                ItemFootprintPoseDetector.PoseDetectionResult pr = engine.detectPosePublic(bmp);
                ItemFootprintPoseDetector.PersonPose matched =
                        ItemFootprintPoseDetector.matchPoseForFace(pr, targetFace);
                if (matched != null && matched.landmarks != null && matched.landmarks.length >= 25) {
                    putLandmarkIfValid(anchors, "leftShoulder", matched.landmarks[11]);
                    putLandmarkIfValid(anchors, "rightShoulder", matched.landmarks[12]);
                    putLandmarkIfValid(anchors, "leftHip", matched.landmarks[23]);
                    putLandmarkIfValid(anchors, "rightHip", matched.landmarks[24]);
                }
            }
            return new JSONObject()
                    .put("photoId", photoId)
                    .put("width", bmp.getWidth())
                    .put("height", bmp.getHeight())
                    .put("anchors", anchors);
        } finally {
            bmp.recycle();
        }
    }

    JSONObject saveTryOnOutfitJson(String name, String basePhotoId, String mode,
            String layersJson, String pngBase64) throws Exception {
        if (pngBase64 == null || pngBase64.isEmpty()) {
            throw new IllegalArgumentException("缺少穿搭效果图数据");
        }
        String pure = pngBase64;
        int comma = pure.indexOf(',');
        if (comma >= 0) pure = pure.substring(comma + 1);
        byte[] bytes = Base64.decode(pure, Base64.DEFAULT);
        if (bytes == null || bytes.length < 64) {
            throw new IllegalArgumentException("穿搭图片数据无效");
        }
        String fileName = "outfit_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12) + ".png";
        File outFile = new File(cacheDir, fileName);
        writeBytesQuietly(outFile, bytes);
        ItemFootprintPeopleStore.OutfitRow saved = store.saveOutfit(name, basePhotoId, mode, layersJson, fileName);
        return new JSONObject().put("outfit", outfitToJson(saved));
    }

    JSONObject listTryOnOutfitsJson() throws Exception {
        JSONArray arr = new JSONArray();
        for (ItemFootprintPeopleStore.OutfitRow o : store.listOutfits()) {
            arr.put(outfitToJson(o));
        }
        return new JSONObject().put("outfits", arr);
    }

    JSONObject deleteTryOnOutfitJson(String outfitId) throws Exception {
        String file = store.deleteOutfit(outfitId);
        if (file != null && !file.isEmpty()) {
            File f = new File(cacheDir, file);
            if (f.exists()) f.delete();
        }
        return new JSONObject().put("ok", true);
    }

    // ==================== BINARY ASSET SERVING ====================

    byte[] faceAvatarBytes(String faceId) throws IOException {
        File cached = new File(cacheDir, "face_" + sanitize(faceId) + ".jpg");
        if (cached.exists() && cached.length() > 0) {
            return readFileBytes(cached);
        }
        ItemFootprintPeopleStore.FaceRow face = store.getFace(faceId);
        if (face == null) return null;
        ItemFootprintDb.PhotoRow photo = db.getPhoto(face.photoId);
        if (photo == null || !"ok".equals(photo.accessState)) return null;
        Bitmap bmp = engine.decodeUprightPublic(Uri.parse(photo.sourceUri), FACE_DECODE_MAX_EDGE);
        if (bmp == null) return null;
        try {
            ItemFootprintMath.Box box = new ItemFootprintMath.Box(face.left, face.top, face.right, face.bottom);
            return cacheFaceAvatar(faceId, bmp, box);
        } finally {
            bmp.recycle();
        }
    }

    byte[] cutoutPngBytes(String regionId) throws IOException {
        ItemFootprintDb.RegionRow r = db.getRegion(regionId);
        if (r == null) return null;
        if (r.maskPath != null && !r.maskPath.isEmpty()) {
            File f = new File(cacheDir, r.maskPath);
            if (f.exists() && f.length() > 0) return readFileBytes(f);
        }
        File fallback = new File(cacheDir, "cutout_" + sanitize(regionId) + ".png");
        if (fallback.exists() && fallback.length() > 0) return readFileBytes(fallback);
        return null;
    }

    byte[] outfitPngBytes(String outfitId) throws IOException {
        ItemFootprintPeopleStore.OutfitRow o = store.getOutfit(outfitId);
        if (o == null || o.previewFile == null) return null;
        File f = new File(cacheDir, o.previewFile);
        if (f.exists() && f.length() > 0) return readFileBytes(f);
        return null;
    }

    void stopAllBackground() {
        synchronized (faceLock) {
            faceCancelRequested = true;
            facePauseRequested = false;
            faceScanPaused = false;
            facePauseReason = null;
        }
        synchronized (wardrobeLock) {
            wardrobeCancelRequested = true;
            wardrobePaused = false;
            wardrobePauseReason = null;
        }
        Future<?> ff;
        synchronized (faceLock) { ff = faceScanFuture; }
        if (ff != null) { try { ff.get(); } catch (Exception ignored) { } }
        Future<?> wf;
        synchronized (wardrobeLock) { wf = wardrobeFuture; }
        if (wf != null) { try { wf.get(); } catch (Exception ignored) { } }
    }

    void close() {
        synchronized (faceLock) { faceCancelRequested = true; }
        synchronized (wardrobeLock) { wardrobeCancelRequested = true; }
        faceExecutor.shutdownNow();
        wardrobeExecutor.shutdownNow();
        faceEngine.close();
        segmenter.close();
        inpainter.close();
    }

    private byte[] cacheFaceAvatar(String faceId, Bitmap uprightBmp, ItemFootprintMath.Box box) {
        Bitmap avatar = ItemFootprintFaceEngine.renderFaceAvatar(uprightBmp, box, FACE_AVATAR_SIZE);
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            avatar.compress(Bitmap.CompressFormat.JPEG, 86, out);
            byte[] bytes = out.toByteArray();
            writeBytesQuietly(new File(cacheDir, "face_" + sanitize(faceId) + ".jpg"), bytes);
            return bytes;
        } finally {
            avatar.recycle();
        }
    }

    private void emitFaceScanEvent() {
        try {
            engine.emitEventPublic("item-footprint-face-scan", faceScanStatusJson().toString());
        } catch (Exception ignored) { }
    }

    private void emitWardrobeEvent() {
        try {
            engine.emitEventPublic("item-footprint-wardrobe-scan", wardrobeScanStatusJson().toString());
        } catch (Exception ignored) { }
    }

    private static void putLandmarkIfValid(JSONObject target, String key, ItemFootprintMath.Landmark lm) throws Exception {
        if (lm != null && lm.visibility >= 0.40f && lm.presence >= 0.40f) {
            target.put(key, new JSONObject().put("x", lm.x).put("y", lm.y));
        }
    }

    private static JSONObject clusterToJson(ItemFootprintPeopleStore.ClusterRow c) throws Exception {
        return new JSONObject()
                .put("clusterId", c.clusterId)
                .put("name", c.name == null ? "" : c.name)
                .put("isMe", c.isMe)
                .put("isIgnored", c.isIgnored)
                .put("isPinned", c.isPinned)
                .put("coverFaceId", c.coverFaceId == null ? JSONObject.NULL : c.coverFaceId)
                .put("faceCount", c.faceCount)
                .put("photoCount", c.photoCount)
                .put("wardrobeCount", c.wardrobeCount);
    }

    private static JSONObject outfitToJson(ItemFootprintPeopleStore.OutfitRow o) throws Exception {
        return new JSONObject()
                .put("outfitId", o.outfitId)
                .put("name", o.name)
                .put("basePhotoId", o.basePhotoId == null ? JSONObject.NULL : o.basePhotoId)
                .put("mode", o.mode)
                .put("layersJson", o.layersJson)
                .put("createdAt", o.createdAt);
    }

    private static void writePngQuietly(File file, Bitmap bmp) {
        try (FileOutputStream out = new FileOutputStream(file)) {
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
        } catch (IOException ignored) { }
    }

    private static void writeBytesQuietly(File file, byte[] bytes) {
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        } catch (IOException ignored) { }
    }

    private static byte[] readFileBytes(File file) throws IOException {
        try (FileInputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private static String sanitize(String raw) {
        return raw == null ? "x" : raw.replaceAll("[^A-Za-z0-9_-]", "_");
    }
}
