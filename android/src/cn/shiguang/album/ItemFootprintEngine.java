package cn.shiguang.album;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.graphics.Rect;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Debug;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;

/**
 * End-to-end local-only engine for Shiguang Item Footprint PoC (M0 + M1).
 * Owns photo ingestion, single-consumer background scanning with thermal/battery guardrails,
 * in-memory contiguous FloatArray vector index, exact visual+color search, multi-reference
 * confirmed item queries, private preview/crop caching, 3000-vector speed benchmark,
 * diagnostics, and complete isolated data wipe.
 */
final class ItemFootprintEngine {
    static final int ANALYSIS_MAX_EDGE = 1024;
    static final int THUMB_MAX_EDGE = 320;
    static final int CROP_PREVIEW_MAX_EDGE = 440;
    private static final int LOW_BATTERY_PERCENT = 15;
    private static final DateTimeFormatter EXIF_DT_FORMAT = DateTimeFormatter.ofPattern("yyyy:MM:dd HH:mm:ss", Locale.ROOT);

    interface EventListener {
        void onEvent(String eventName, String detailJson);
    }

    private final Context context;
    private final ContentResolver resolver;
    private final ItemFootprintDb db;
    private final ItemFootprintEmbedder embedder;
    private final ItemFootprintPoseDetector poseDetector;
    private final ItemFootprintFaceEngine faceEngine;
    private final ItemFootprintGarmentSegmenter garmentSegmenter;
    private final ItemFootprintInpainter inpainter;
    private final ItemFootprintPeopleStore peopleStore;
    private final ItemFootprintPeopleController peopleController;
    private final File cacheDir;
    private final boolean offlineOnlyBuild;
    private final EventListener eventListener;
    private final PhotoTimeZones timeZones;

    private final ExecutorService scanExecutor = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "item-footprint-scan");
            t.setDaemon(true);
            return t;
        }
    });

    private final ExecutorService rpcExecutor = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "item-footprint-rpc");
            t.setDaemon(true);
            return t;
        }
    });

    // Contiguous in-memory vector index for exact scan.
    private final Object indexLock = new Object();
    private boolean indexLoaded;
    private String indexPipelineVersion = "";
    private int indexDim = 0;
    private int indexCount = 0;
    private float[] flatVectors = new float[0];
    private float[] flatHistograms = new float[0];
    private String[] indexedRegionIds = new String[0];
    private String[] indexedPhotoIds = new String[0];
    private long indexColdLoadMs = 0L;

    // Scan queue control state.
    private final Object scanLock = new Object();
    private boolean scanRunning;
    private boolean scanPaused;
    private boolean pauseRequested;
    private boolean cancelRequested;
    private boolean scanAutoPose = true;
    private String pauseReason;
    private String currentPhotoId;
    private Future<?> activeScanFuture;

    // Diagnostics & timing stats (no PII/URI/GPS exported).
    private final Object metricsLock = new Object();
    private final List<Long> decodeSamplesMs = new ArrayList<Long>();
    private final List<Long> poseSamplesMs = new ArrayList<Long>();
    private final List<Long> embedSamplesMs = new ArrayList<Long>();
    private final List<Double> querySamplesMs = new ArrayList<Double>();
    private long sessionInferenceCount = 0L;
    private long sessionPoseInferenceCount = 0L;
    private long peakPssKb = 0L;
    private final Map<String, Integer> failureReasons = new LinkedHashMap<String, Integer>();

    ItemFootprintEngine(Context context, boolean offlineOnlyBuild, EventListener eventListener) {
        this.context = context.getApplicationContext();
        this.resolver = this.context.getContentResolver();
        this.db = new ItemFootprintDb(this.context);
        this.embedder = new ItemFootprintEmbedder(this.context);
        this.poseDetector = new ItemFootprintPoseDetector(this.context);
        this.faceEngine = new ItemFootprintFaceEngine(this.context);
        this.garmentSegmenter = new ItemFootprintGarmentSegmenter(this.context);
        this.peopleStore = new ItemFootprintPeopleStore(this.db);
        this.cacheDir = new File(this.context.getCacheDir(), "item-footprints");
        if (!this.cacheDir.exists()) this.cacheDir.mkdirs();
        this.inpainter = new ItemFootprintInpainter(this.context, this.cacheDir);
        this.offlineOnlyBuild = offlineOnlyBuild;
        this.eventListener = eventListener;
        PhotoTimeZones tz = null;
        try {
            tz = new PhotoTimeZones(this.context);
        } catch (Exception ignored) {
            // Fall back to wall-clock time if timezone table is unavailable.
        }
        this.timeZones = tz;
        this.peopleController = new ItemFootprintPeopleController(
                this, this.db, this.peopleStore, this.faceEngine, this.garmentSegmenter, this.inpainter, this.cacheDir);
    }

    ItemFootprintPeopleController people() {
        return peopleController;
    }

    boolean isOfflineOnlyBuild() {
        return offlineOnlyBuild;
    }

    JSONObject embedderMetadataJson() throws Exception {
        return embedder.metadataJson();
    }

    JSONObject poseMetadataJson() throws Exception {
        return poseDetector.metadataJson();
    }

    boolean isPoseAvailablePublic() {
        return poseDetector.isAvailable();
    }

    ItemFootprintPoseDetector.PoseDetectionResult detectPosePublic(Bitmap uprightBitmap) {
        return poseDetector.detectTorsos(uprightBitmap);
    }

    ItemFootprintEmbedder.EmbeddingResult embedCutoutBitmapPublic(Bitmap transparentCutout) {
        return embedder.embedCutoutBitmap(transparentCutout);
    }

    Bitmap decodeUprightPublic(Uri uri, int maxEdge) throws IOException {
        return decodeUpright(uri, maxEdge);
    }

    String checkDeviceGuardrailsPublic() {
        return checkDeviceGuardrails();
    }

    void invalidateVectorIndexPublic() {
        invalidateVectorIndex();
    }

    void emitEventPublic(String eventName, String json) {
        if (eventListener != null) {
            eventListener.onEvent(eventName, json);
        }
    }

    TimeMeta resolveTimeMetaForAlbum(Long epochMs, boolean captured, Double lat, Double lon) {
        return resolveTimeMeta(null, epochMs, captured, lat, lon, false);
    }

    JSONArray listItemsSummaryJson() throws Exception {
        JSONArray itemsArray = new JSONArray();
        for (ItemFootprintDb.ItemRow it : db.listItems()) {
            JSONObject detail = getItemDetail(it.itemId);
            ItemFootprintDb.RegionRow cov = it.coverRegionId != null ? db.getRegion(it.coverRegionId) : null;
            itemsArray.put(new JSONObject()
                    .put("itemId", it.itemId)
                    .put("name", it.name)
                    .put("coverRegionId", it.coverRegionId == null ? JSONObject.NULL : it.coverRegionId)
                    .put("coverHasCutout", cov != null && cov.maskPath != null && !cov.maskPath.isEmpty())
                    .put("category", cov != null ? cov.category : "upper")
                    .put("createdAt", it.createdAt)
                    .put("updatedAt", it.updatedAt)
                    .put("stats", detail.getJSONObject("stats")));
        }
        return itemsArray;
    }

    ExecutorService rpcExecutor() {
        return rpcExecutor;
    }

    String pipelineVersion() {
        return embedder.pipelineVersion();
    }

    private void recordPeakPss() {
        try {
            Debug.MemoryInfo info = new Debug.MemoryInfo();
            Debug.getMemoryInfo(info);
            long pss = info.getTotalPss();
            synchronized (metricsLock) {
                if (pss > peakPssKb) peakPssKb = pss;
            }
        } catch (RuntimeException ignored) { }
    }

    private void recordFailureReason(String reason) {
        if (reason == null || reason.trim().isEmpty()) return;
        synchronized (metricsLock) {
            Integer cur = failureReasons.get(reason);
            failureReasons.put(reason, cur == null ? 1 : cur + 1);
        }
    }

    private static void appendBoundedLong(List<Long> list, long value) {
        if (list.size() >= 512) list.remove(0);
        list.add(value);
    }

    private static void appendBoundedDouble(List<Double> list, double value) {
        if (list.size() >= 256) list.remove(0);
        list.add(value);
    }

    JSONObject addAlbumPhotos(DeviceLibrary library, JSONArray photoIds, boolean enqueue) throws Exception {
        if (library == null) throw new IllegalStateException("未获得相册读取会话");
        String pv = pipelineVersion();
        int added = 0;
        int duplicate = 0;
        int unavailable = 0;
        long now = System.currentTimeMillis();
        for (int i = 0; i < photoIds.length(); i++) {
            String photoId = photoIds.optString(i, "");
            if (photoId.isEmpty() || !DeviceLibrary.isPhotoId(photoId) || DeviceLibrary.isVideoId(photoId)) {
                unavailable++;
                continue;
            }
            DeviceLibrary.ItemPhotoSnapshot snap = library.resolveItemPhotoSnapshot(photoId);
            if (snap == null) {
                unavailable++;
                continue;
            }
            TimeMeta timeMeta = resolveTimeMeta(snap.uri, snap.takenAt > 0L ? snap.takenAt : null,
                    snap.captured, snap.hasGps ? snap.lat : null, snap.hasGps ? snap.lon : null, false);
            Double lat = snap.hasGps ? snap.lat : null;
            Double lon = snap.hasGps ? snap.lon : null;
            String crs = snap.hasGps ? "WGS84" : null;
            String coordSource = snap.hasGps ? "shiguang_cache" : "none";
            if (lat == null && hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION)) {
                double[] exifGps = readExifGps(snap.uri, true);
                if (exifGps != null) {
                    lat = exifGps[0];
                    lon = exifGps[1];
                    crs = "WGS84";
                    coordSource = "exif_original";
                    timeMeta = resolveTimeMeta(snap.uri, snap.takenAt > 0L ? snap.takenAt : null,
                            snap.captured, lat, lon, false);
                }
            }
            ItemFootprintDb.PhotoRow row = new ItemFootprintDb.PhotoRow(
                    snap.photoId, snap.uri.toString(), "album", snap.revision,
                    timeMeta.takenAt, timeMeta.localDate, timeMeta.timeSource,
                    lat, lon, crs, coordSource, "ok", 0, 0, snap.displayName, now, now);
            boolean isNew = db.upsertPhotoAndQueueTask(row, pv, enqueue);
            if (isNew) added++; else duplicate++;
        }
        emitScanEvent();
        return new JSONObject()
                .put("added", added)
                .put("duplicate", duplicate)
                .put("unavailable", unavailable);
    }

    JSONObject ensureAlbumPhoto(DeviceLibrary library, String photoId) throws Exception {
        ItemFootprintDb.PhotoRow existing = db.getPhoto(photoId);
        if (existing == null) {
            JSONArray arr = new JSONArray().put(photoId);
            addAlbumPhotos(library, arr, false);
            existing = db.getPhoto(photoId);
        }
        if (existing == null) {
            throw new IllegalArgumentException("无法读取该照片（可能为视频或未授权）");
        }
        return photoToJson(existing, db.listRegionsForPhoto(existing.photoId),
                db.listScanTasksForPipeline(pipelineVersion()).get(existing.photoId));
    }

    JSONObject addPickedUris(List<Uri> uris, boolean persistableAttempt, boolean enqueue) throws Exception {
        String pv = pipelineVersion();
        int added = 0;
        int duplicate = 0;
        int unavailable = 0;
        int nonPersistable = 0;
        long now = System.currentTimeMillis();
        boolean mediaLocationAllowed = hasPermission(Manifest.permission.ACCESS_MEDIA_LOCATION);

        for (Uri uri : uris) {
            if (uri == null) continue;
            if (persistableAttempt) {
                try {
                    resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (SecurityException ignored) {
                    nonPersistable++;
                }
            }
            String photoId = "uri_" + sha256Hex(uri.toString()).substring(0, 24);
            String displayName = null;
            long size = -1L;
            long lastMod = 0L;
            long dateTaken = 0L;
            try (Cursor c = resolver.query(uri, null, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (nameIdx >= 0 && !c.isNull(nameIdx)) displayName = c.getString(nameIdx);
                    int sizeIdx = c.getColumnIndex(OpenableColumns.SIZE);
                    if (sizeIdx >= 0 && !c.isNull(sizeIdx)) size = c.getLong(sizeIdx);
                    int modIdx = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                    if (modIdx >= 0 && !c.isNull(modIdx)) lastMod = c.getLong(modIdx);
                    int takenIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_TAKEN);
                    if (takenIdx >= 0 && !c.isNull(takenIdx)) dateTaken = c.getLong(takenIdx);
                }
            } catch (RuntimeException ignored) { }

            String accessState = "ok";
            Double lat = null;
            Double lon = null;
            String crs = null;
            String coordSource = "none";
            TimeMeta timeMeta = new TimeMeta(dateTaken > 0L ? dateTaken : (lastMod > 0L ? lastMod : null),
                    null, "unknown");

            // Probe readability offline without triggering cloud sync.
            try {
                try (InputStream probe = openOriginalOrRegularStream(uri, mediaLocationAllowed)) {
                    if (probe == null) {
                        accessState = "local_unavailable";
                    } else {
                        ExifInterface exif = new ExifInterface(probe);
                        float[] latLong = new float[2];
                        if (exif.getLatLong(latLong) && validCoord(latLong[0], latLong[1])) {
                            lat = (double) latLong[0];
                            lon = (double) latLong[1];
                            crs = "WGS84";
                            coordSource = "exif_original";
                        }
                        timeMeta = extractExifTime(exif, dateTaken > 0L ? dateTaken : (lastMod > 0L ? lastMod : null),
                                dateTaken > 0L, lat, lon);
                    }
                }
            } catch (SecurityException revoked) {
                accessState = "revoked";
            } catch (IOException | RuntimeException offlineErr) {
                accessState = "local_unavailable";
            }

            if (!"ok".equals(accessState)) unavailable++;
            String revision = "s:" + size + ":m:" + lastMod;
            ItemFootprintDb.PhotoRow row = new ItemFootprintDb.PhotoRow(
                    photoId, uri.toString(), "picker", revision,
                    timeMeta.takenAt, timeMeta.localDate, timeMeta.timeSource,
                    lat, lon, crs, coordSource, accessState, 0, 0,
                    displayName != null ? displayName : uri.getLastPathSegment(), now, now);
            boolean isNew = db.upsertPhotoAndQueueTask(row, pv, enqueue);
            if (isNew) added++; else duplicate++;
        }
        emitScanEvent();
        return new JSONObject()
                .put("added", added)
                .put("duplicate", duplicate)
                .put("unavailable", unavailable)
                .put("nonPersistable", nonPersistable);
    }

    JSONObject revalidatePhotos() throws Exception {
        String pv = pipelineVersion();
        List<ItemFootprintDb.PhotoRow> all = db.listPhotos();
        int ok = 0;
        int revoked = 0;
        int unavailable = 0;
        for (ItemFootprintDb.PhotoRow p : all) {
            Uri uri = Uri.parse(p.sourceUri);
            try (InputStream in = resolver.openInputStream(uri)) {
                if (in == null) {
                    db.updatePhotoAccessState(p.photoId, "local_unavailable", "本地不可用（云端照片未下载）", pv);
                    unavailable++;
                } else {
                    if (!"ok".equals(p.accessState) && !"changed".equals(p.accessState)) {
                        db.updatePhotoAccessState(p.photoId, "ok", null, pv);
                    }
                    ok++;
                }
            } catch (SecurityException sec) {
                db.updatePhotoAccessState(p.photoId, "revoked", "照片读取授权已失效，请重新选择", pv);
                revoked++;
            } catch (IOException io) {
                db.updatePhotoAccessState(p.photoId, "local_unavailable", "本地文件不可读或已移除", pv);
                unavailable++;
            }
        }
        invalidateVectorIndex();
        emitScanEvent();
        return new JSONObject().put("ok", ok).put("revoked", revoked).put("unavailable", unavailable);
    }

    JSONObject startScan(boolean autoPose, boolean includeNeedsInput) throws Exception {
        embedder.ensureLoaded();
        if (!embedder.isAvailable()) {
            throw new IllegalStateException(embedder.unavailableReason());
        }
        if (autoPose) {
            poseDetector.ensureLoaded();
            if (!poseDetector.isAvailable()) {
                throw new IllegalStateException(poseDetector.unavailableReason());
            }
        }
        String pv = pipelineVersion();
        db.recoverStaleRunningTasks(pv);
        db.requeuePendingOrFailed(pv, includeNeedsInput);

        synchronized (scanLock) {
            scanAutoPose = autoPose;
            pauseRequested = false;
            cancelRequested = false;
            scanPaused = false;
            pauseReason = null;
            if (!scanRunning) {
                scanRunning = true;
                activeScanFuture = scanExecutor.submit(this::runScanLoop);
            }
        }
        emitScanEvent();
        return scanStatusJson();
    }

    JSONObject pauseScan(String reason) throws Exception {
        synchronized (scanLock) {
            if (scanRunning) {
                pauseRequested = true;
                pauseReason = reason != null ? reason : "已手动暂停（当前张处理完成后生效）";
            } else {
                scanPaused = true;
                pauseReason = reason != null ? reason : "已暂停";
            }
        }
        emitScanEvent();
        return scanStatusJson();
    }

    JSONObject resumeScan() throws Exception {
        boolean autoPose;
        synchronized (scanLock) {
            autoPose = scanAutoPose;
        }
        return startScan(autoPose, false);
    }

    JSONObject cancelScan() throws Exception {
        synchronized (scanLock) {
            cancelRequested = true;
            pauseRequested = false;
            scanPaused = false;
            pauseReason = null;
        }
        emitScanEvent();
        return scanStatusJson();
    }

    private void runScanLoop() {
        String pv = pipelineVersion();
        try {
            while (true) {
                boolean autoPose;
                synchronized (scanLock) {
                    if (cancelRequested) {
                        scanRunning = false;
                        scanPaused = false;
                        pauseRequested = false;
                        currentPhotoId = null;
                        break;
                    }
                    if (pauseRequested) {
                        scanRunning = false;
                        scanPaused = true;
                        pauseRequested = false;
                        currentPhotoId = null;
                        break;
                    }
                    autoPose = scanAutoPose;
                }

                // Battery & thermal guardrails (Section 4.2)
                String guardReason = checkDeviceGuardrails();
                if (guardReason != null) {
                    synchronized (scanLock) {
                        scanRunning = false;
                        scanPaused = true;
                        pauseRequested = false;
                        pauseReason = guardReason;
                        currentPhotoId = null;
                    }
                    recordFailureReason(guardReason);
                    break;
                }

                ItemFootprintDb.PhotoRow photo = db.claimNextQueuedPhoto(pv);
                if (photo == null) {
                    synchronized (scanLock) {
                        scanRunning = false;
                        scanPaused = false;
                        pauseRequested = false;
                        pauseReason = null;
                        currentPhotoId = null;
                    }
                    break;
                }

                synchronized (scanLock) {
                    currentPhotoId = photo.photoId;
                }
                emitScanEvent();

                processSinglePhoto(photo, pv, autoPose);
                recordPeakPss();
                invalidateVectorIndex();
                emitScanEvent();
            }
        } finally {
            synchronized (scanLock) {
                scanRunning = false;
                currentPhotoId = null;
            }
            emitScanEvent();
        }
    }

    private void processSinglePhoto(ItemFootprintDb.PhotoRow photo, String pv, boolean autoPose) {
        List<ItemFootprintDb.RegionRow> existingRegions = db.listRegionsForPhoto(photo.photoId);
        List<ItemFootprintDb.RegionRow> manualMissingFeature = new ArrayList<ItemFootprintDb.RegionRow>();
        boolean hasEmbeddedManual = false;
        boolean hasEmbeddedAuto = false;
        for (ItemFootprintDb.RegionRow r : existingRegions) {
            boolean hasFeat = db.getFeatureForRegion(r.regionId, r.revision, pv) != null;
            if ("manual".equals(r.source)) {
                if (hasFeat) hasEmbeddedManual = true;
                else manualMissingFeature.add(r);
            } else if ("auto_pose".equals(r.source)) {
                if (hasFeat) hasEmbeddedAuto = true;
            }
        }

        // Incremental rescan guarantee (T08): unchanged photo already has valid features -> 0 inferences!
        if (manualMissingFeature.isEmpty() && (hasEmbeddedManual || (autoPose && hasEmbeddedAuto))) {
            db.commitAutoScanTransaction(photo.photoId, photo.revision, pv,
                    photo.width, photo.height, null, null, "done", null);
            return;
        }

        Uri uri = Uri.parse(photo.sourceUri);
        Bitmap bitmap = null;
        try {
            long decStart = SystemClock.elapsedRealtimeNanos();
            bitmap = decodeUpright(uri, ANALYSIS_MAX_EDGE);
            long decMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - decStart) / 1_000_000L);
            synchronized (metricsLock) {
                appendBoundedLong(decodeSamplesMs, decMs);
            }
            if (bitmap == null) {
                db.updatePhotoAccessState(photo.photoId, "local_unavailable", "本地不可用或解码为空", pv);
                recordFailureReason("本地不可用或解码为空");
                return;
            }

            List<ItemFootprintDb.NewRegionWithFeature> manualToWrite = new ArrayList<ItemFootprintDb.NewRegionWithFeature>();
            for (ItemFootprintDb.RegionRow r : manualMissingFeature) {
                ItemFootprintEmbedder.EmbeddingResult emb = embedder.embedRegion(
                        bitmap, new ItemFootprintMath.Box(r.left, r.top, r.right, r.bottom));
                synchronized (metricsLock) {
                    appendBoundedLong(embedSamplesMs, emb.inferenceMs);
                    sessionInferenceCount++;
                }
                manualToWrite.add(new ItemFootprintDb.NewRegionWithFeature(r, emb.vector, emb.histogram));
            }
            boolean nowHasManual = hasEmbeddedManual || !manualToWrite.isEmpty();

            if (!autoPose) {
                String state = nowHasManual ? "done" : "needs_input";
                String reason = nowHasManual ? null : "M0 手框模式：请手工框选衣物区域";
                db.commitAutoScanTransaction(photo.photoId, photo.revision, pv,
                        bitmap.getWidth(), bitmap.getHeight(), null, manualToWrite, state, reason);
                return;
            }

            // M1 automatic upper-body torso detection (never overwrites manual regions).
            ItemFootprintPoseDetector.PoseDetectionResult poseResult = poseDetector.detectTorsos(bitmap);
            synchronized (metricsLock) {
                appendBoundedLong(poseSamplesMs, poseResult.inferenceMs);
                sessionPoseInferenceCount++;
            }

            if (poseResult.torsos.isEmpty()) {
                String state = nowHasManual ? "done" : "needs_input";
                String reason = nowHasManual ? null : "未检测到清晰上身区域（如背影/无人/遮挡），可手工补框";
                db.commitAutoScanTransaction(photo.photoId, photo.revision, pv,
                        bitmap.getWidth(), bitmap.getHeight(), Collections.<ItemFootprintDb.NewRegionWithFeature>emptyList(),
                        manualToWrite, state, reason);
                return;
            }

            long now = System.currentTimeMillis();
            List<ItemFootprintDb.NewRegionWithFeature> autoToWrite = new ArrayList<ItemFootprintDb.NewRegionWithFeature>();
            boolean anyGoodBox = nowHasManual;
            for (ItemFootprintMath.TorsoCandidate tc : poseResult.torsos) {
                ItemFootprintEmbedder.EmbeddingResult emb = embedder.embedRegion(bitmap, tc.box);
                synchronized (metricsLock) {
                    appendBoundedLong(embedSamplesMs, emb.inferenceMs);
                    sessionInferenceCount++;
                }
                String regionId = "reg_" + UUID.randomUUID().toString().replace("-", "");
                ItemFootprintDb.RegionRow reg = new ItemFootprintDb.RegionRow(
                        regionId, photo.photoId,
                        tc.box.left, tc.box.top, tc.box.right, tc.box.bottom,
                        "auto_pose", "unknown", "upper_garment", null,
                        tc.quality, tc.note, 1, now, now);
                autoToWrite.add(new ItemFootprintDb.NewRegionWithFeature(reg, emb.vector, emb.histogram));
                if ("ok".equals(tc.quality) || "low_confidence".equals(tc.quality)) {
                    anyGoodBox = true;
                }
            }
            String state = anyGoodBox ? "done" : "needs_input";
            String reason = anyGoodBox ? null : "自动框质量偏低（过小或严重重叠），建议手工微调";
            db.commitAutoScanTransaction(photo.photoId, photo.revision, pv,
                    bitmap.getWidth(), bitmap.getHeight(), autoToWrite, manualToWrite, state, reason);
        } catch (SecurityException revoked) {
            db.updatePhotoAccessState(photo.photoId, "revoked", "照片授权已失效", pv);
            recordFailureReason("照片授权已失效");
        } catch (IOException io) {
            db.updatePhotoAccessState(photo.photoId, "local_unavailable", "本地不可用（可能为云端照片或文件损坏）", pv);
            recordFailureReason("本地不可用或文件损坏");
        } catch (Throwable err) {
            String msg = err.getMessage() != null ? err.getMessage() : err.getClass().getSimpleName();
            db.commitAutoScanTransaction(photo.photoId, photo.revision, pv,
                    photo.width, photo.height, null, null, "failed", "分析失败：" + msg);
            recordFailureReason(msg);
        } finally {
            if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
        }
    }

    /** On-demand single-photo pose detection for PhotoViewer long-press hit testing. */
    JSONObject detectRegionsForPhoto(String photoId) throws Exception {
        ItemFootprintDb.PhotoRow photo = db.getPhoto(photoId);
        if (photo == null) throw new IllegalArgumentException("照片尚未加入物品足迹范围");
        List<ItemFootprintDb.RegionRow> existing = db.listRegionsForPhoto(photoId);
        if (!existing.isEmpty()) {
            return photoToJson(photo, existing, db.listScanTasksForPipeline(pipelineVersion()).get(photoId));
        }
        if (embedder.isAvailable() && poseDetector.isAvailable()) {
            processSinglePhoto(photo, pipelineVersion(), true);
            invalidateVectorIndex();
        }
        return photoToJson(db.getPhoto(photoId), db.listRegionsForPhoto(photoId),
                db.listScanTasksForPipeline(pipelineVersion()).get(photoId));
    }

    JSONObject saveManualRegion(String photoId, String existingRegionId,
            float left, float top, float right, float bottom,
            String personTag, String category) throws Exception {
        embedder.ensureLoaded();
        if (!embedder.isAvailable()) {
            throw new IllegalStateException(embedder.unavailableReason());
        }
        ItemFootprintDb.PhotoRow photo = db.getPhoto(photoId);
        if (photo == null) throw new IllegalArgumentException("照片不存在：" + photoId);
        ItemFootprintMath.Box box = ItemFootprintMath.normalizeBox(left, top, right, bottom, ItemFootprintMath.MIN_BOX_EDGE);
        Bitmap bitmap = decodeUpright(Uri.parse(photo.sourceUri), ANALYSIS_MAX_EDGE);
        if (bitmap == null) {
            db.updatePhotoAccessState(photoId, "local_unavailable", "照片本地不可用", pipelineVersion());
            throw new IOException("无法解码该照片（本地不可用）");
        }
        try {
            ItemFootprintEmbedder.EmbeddingResult emb = embedder.embedRegion(bitmap, box);
            synchronized (metricsLock) {
                appendBoundedLong(embedSamplesMs, emb.inferenceMs);
                sessionInferenceCount++;
            }
            ItemFootprintDb.RegionRow saved = db.saveManualRegionWithFeature(
                    photoId, existingRegionId, box, personTag, category,
                    pipelineVersion(), emb.vector, emb.histogram, bitmap.getWidth(), bitmap.getHeight());
            invalidateRegionCropCache(saved.regionId);
            invalidateVectorIndex();
            recordPeakPss();
            emitScanEvent();
            return new JSONObject()
                    .put("region", regionToJson(saved))
                    .put("inferenceMs", emb.inferenceMs)
                    .put("dim", emb.dim);
        } finally {
            bitmap.recycle();
        }
    }

    JSONObject deleteRegion(String regionId) throws Exception {
        db.deleteRegion(regionId);
        invalidateRegionCropCache(regionId);
        invalidateVectorIndex();
        return new JSONObject().put("deleted", true);
    }

    JSONObject setRegionPersonTag(String regionId, String personTag) throws Exception {
        boolean updated = db.updateRegionPersonTag(regionId, personTag);
        return new JSONObject().put("updated", updated);
    }

    JSONObject search(String queryRegionId, String itemId, String scoringMode,
            String personFilter, boolean excludeSameDate) throws Exception {
        embedder.ensureLoaded();
        if (!embedder.isAvailable()) {
            throw new IllegalStateException(embedder.unavailableReason());
        }
        String pv = pipelineVersion();
        ItemFootprintDb.RegionRow queryRegion = db.getRegion(queryRegionId);
        if (queryRegion == null) throw new IllegalArgumentException("查询区域不存在");
        ItemFootprintDb.PhotoRow queryPhoto = db.getPhoto(queryRegion.photoId);
        if (queryPhoto == null) throw new IllegalArgumentException("查询照片不存在");

        ItemFootprintDb.FeatureRow queryFeat = db.getFeatureForRegion(queryRegion.regionId, queryRegion.revision, pv);
        if (queryFeat == null) {
            // Re-embed query region on the fly if pipeline changed.
            Bitmap bmp = decodeUpright(Uri.parse(queryPhoto.sourceUri), ANALYSIS_MAX_EDGE);
            if (bmp == null) throw new IOException("无法解码查询原图");
            try {
                ItemFootprintEmbedder.EmbeddingResult emb = embedder.embedRegion(bmp,
                        new ItemFootprintMath.Box(queryRegion.left, queryRegion.top, queryRegion.right, queryRegion.bottom));
                db.saveManualRegionWithFeature(queryPhoto.photoId, queryRegion.regionId,
                        new ItemFootprintMath.Box(queryRegion.left, queryRegion.top, queryRegion.right, queryRegion.bottom),
                        queryRegion.personTag, queryRegion.category, pv, emb.vector, emb.histogram,
                        bmp.getWidth(), bmp.getHeight());
                queryRegion = db.getRegion(queryRegion.regionId);
                queryFeat = db.getFeatureForRegion(queryRegion.regionId, queryRegion.revision, pv);
                invalidateVectorIndex();
            } finally {
                bmp.recycle();
            }
        }

        // Gather reference features: primary query + up to 3 distinct-date CONFIRMED regions if itemId given.
        List<ItemFootprintDb.FeatureRow> references = new ArrayList<ItemFootprintDb.FeatureRow>();
        Set<String> refRegionIds = new HashSet<String>();
        references.add(queryFeat);
        refRegionIds.add(queryRegion.regionId);

        Map<String, String> existingDecisions = new HashMap<String, String>();
        if (itemId != null && !itemId.isEmpty()) {
            List<ItemFootprintDb.ItemRegionRow> links = db.listItemRegions(itemId);
            Set<String> usedDates = new HashSet<String>();
            if (queryPhoto.localDate != null) usedDates.add(queryPhoto.localDate);
            for (ItemFootprintDb.ItemRegionRow link : links) {
                existingDecisions.put(link.regionId, link.decision);
                if ("confirmed".equals(link.decision) && references.size() < 3 && !refRegionIds.contains(link.regionId)) {
                    ItemFootprintDb.RegionRow refReg = db.getRegion(link.regionId);
                    if (refReg == null) continue;
                    ItemFootprintDb.PhotoRow refPhoto = db.getPhoto(refReg.photoId);
                    if (refPhoto == null || !"ok".equals(refPhoto.accessState)) continue;
                    String dateKey = refPhoto.localDate != null ? refPhoto.localDate : ("nodate:" + refReg.regionId);
                    if (usedDates.contains(dateKey)) continue;
                    ItemFootprintDb.FeatureRow refFeat = db.getFeatureForRegion(refReg.regionId, refReg.revision, pv);
                    if (refFeat != null && refFeat.dim == queryFeat.dim) {
                        references.add(refFeat);
                        refRegionIds.add(refReg.regionId);
                        usedDates.add(dateKey);
                    }
                }
            }
        }

        ensureVectorIndexLoaded(pv);

        long startNs = SystemClock.elapsedRealtimeNanos();
        boolean includeColor = "visual_color".equals(scoringMode);
        List<ScoredHit> hits;
        int vectorCount;
        synchronized (indexLock) {
            vectorCount = indexCount;
            hits = new ArrayList<ScoredHit>(indexCount);
            if (indexDim == queryFeat.dim && indexCount > 0) {
                int dim = indexDim;
                for (int i = 0; i < indexCount; i++) {
                    String candPhotoId = indexedPhotoIds[i];
                    if (candPhotoId.equals(queryPhoto.photoId)) continue;
                    String candRegionId = indexedRegionIds[i];
                    String decision = existingDecisions.get(candRegionId);
                    if ("rejected".equals(decision)) continue;

                    float bestScore = -1f;
                    float bestVisual = 0f;
                    float bestColor = 0f;
                    int vecOff = i * dim;
                    int histOff = i * ItemFootprintMath.HISTOGRAM_BINS;
                    for (int r = 0; r < references.size(); r++) {
                        ItemFootprintDb.FeatureRow ref = references.get(r);
                        float dot = ItemFootprintMath.dotProduct(ref.vector, 0, flatVectors, vecOff, dim);
                        float visual = ItemFootprintMath.visualSimilarity(dot);
                        float color = ItemFootprintMath.histogramIntersection(
                                ref.histogram, 0, flatHistograms, histOff, ItemFootprintMath.HISTOGRAM_BINS);
                        float sc = ItemFootprintMath.combinedScore(visual, color, includeColor);
                        if (sc > bestScore) {
                            bestScore = sc;
                            bestVisual = visual;
                            bestColor = color;
                        }
                    }
                    hits.add(new ScoredHit(candRegionId, candPhotoId, bestVisual, bestColor, bestScore, decision));
                }
            }
        }
        double queryMs = (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000.0;
        synchronized (metricsLock) {
            appendBoundedDouble(querySamplesMs, queryMs);
        }

        Collections.sort(hits, new Comparator<ScoredHit>() {
            @Override public int compare(ScoredHit a, ScoredHit b) {
                return Float.compare(b.score, a.score);
            }
        });

        // Enrich with photo & region metadata.
        Map<String, ItemFootprintDb.PhotoRow> photosById = new HashMap<String, ItemFootprintDb.PhotoRow>();
        for (ItemFootprintDb.PhotoRow p : db.listPhotos()) photosById.put(p.photoId, p);
        Map<String, ItemFootprintDb.RegionRow> regionsById = new HashMap<String, ItemFootprintDb.RegionRow>();
        for (List<ItemFootprintDb.RegionRow> list : db.listAllRegionsByPhoto().values()) {
            for (ItemFootprintDb.RegionRow r : list) regionsById.put(r.regionId, r);
        }

        JSONArray candidatesArr = new JSONArray();
        for (ScoredHit h : hits) {
            ItemFootprintDb.PhotoRow p = photosById.get(h.photoId);
            ItemFootprintDb.RegionRow r = regionsById.get(h.regionId);
            if (p == null || r == null || !"ok".equals(p.accessState)) continue;
            if ("me".equals(personFilter) && !"me".equals(r.personTag)) continue;
            if (excludeSameDate && queryPhoto.localDate != null && queryPhoto.localDate.equals(p.localDate)) continue;
            candidatesArr.put(new JSONObject()
                    .put("regionId", r.regionId)
                    .put("photoId", p.photoId)
                    .put("localDate", p.localDate == null ? JSONObject.NULL : p.localDate)
                    .put("takenAt", p.takenAt == null ? JSONObject.NULL : p.takenAt)
                    .put("timeSource", p.timeSource)
                    .put("lat", p.lat == null ? JSONObject.NULL : p.lat)
                    .put("lon", p.lon == null ? JSONObject.NULL : p.lon)
                    .put("box", boxToJson(r))
                    .put("visualScore", h.visualScore)
                    .put("colorScore", h.colorScore)
                    .put("score", h.score)
                    .put("decision", h.decision == null ? JSONObject.NULL : h.decision)
                    .put("personTag", r.personTag)
                    .put("category", r.category)
                    .put("hasCutout", r.maskPath != null && !r.maskPath.isEmpty())
                    .put("quality", r.quality)
                    .put("source", r.source)
                    .put("note", r.note == null ? JSONObject.NULL : r.note));
        }

        JSONObject scanStatus = scanStatusJson();
        return new JSONObject()
                .put("queryRegion", regionToJson(queryRegion))
                .put("queryPhoto", photoToJson(queryPhoto, db.listRegionsForPhoto(queryPhoto.photoId), null))
                .put("scoringMode", includeColor ? "visual_color" : "visual")
                .put("queryMs", Math.round(queryMs * 100.0) / 100.0)
                .put("coldLoadMs", indexColdLoadMs)
                .put("vectorCount", vectorCount)
                .put("referenceCount", references.size())
                .put("coverage", new JSONObject()
                        .put("searchablePhotos", scanStatus.optInt("searchable"))
                        .put("totalPhotos", scanStatus.optInt("totalSelected"))
                        .put("scanRunning", scanStatus.optBoolean("running")))
                .put("candidates", candidatesArr);
    }

    /** T09 speed benchmark: exact scan over synthetic contiguous FloatArray (NEVER stored or mixed into search). */
    JSONObject runSpeedBenchmark(int targetVectors, int runs) throws Exception {
        embedder.ensureLoaded();
        int dim = embedder.outputDim() > 0 ? embedder.outputDim() : 1024;
        int n = Math.max(100, Math.min(10_000, targetVectors));
        int kRuns = Math.max(5, Math.min(100, runs));
        Random rng = new Random(20261227L);
        float[] benchVecs = new float[n * dim];
        float[] benchHists = new float[n * ItemFootprintMath.HISTOGRAM_BINS];
        for (int i = 0; i < n; i++) {
            double sq = 0d;
            int off = i * dim;
            for (int d = 0; d < dim; d++) {
                float v = rng.nextFloat() * 2f - 1f;
                benchVecs[off + d] = v;
                sq += (double) v * v;
            }
            float inv = (float) (1.0 / Math.sqrt(Math.max(1e-12, sq)));
            for (int d = 0; d < dim; d++) benchVecs[off + d] *= inv;
            float hSum = 0f;
            int hOff = i * ItemFootprintMath.HISTOGRAM_BINS;
            for (int b = 0; b < ItemFootprintMath.HISTOGRAM_BINS; b++) {
                float v = rng.nextFloat();
                benchHists[hOff + b] = v;
                hSum += v;
            }
            for (int b = 0; b < ItemFootprintMath.HISTOGRAM_BINS; b++) benchHists[hOff + b] /= hSum;
        }
        float[] queryVec = Arrays.copyOfRange(benchVecs, 0, dim);
        float[] queryHist = Arrays.copyOfRange(benchHists, 0, ItemFootprintMath.HISTOGRAM_BINS);

        // Warmup 3 iterations.
        float sink = 0f;
        for (int w = 0; w < 3; w++) {
            for (int i = 0; i < n; i++) {
                float dot = ItemFootprintMath.dotProduct(queryVec, 0, benchVecs, i * dim, dim);
                float col = ItemFootprintMath.histogramIntersection(queryHist, 0, benchHists, i * ItemFootprintMath.HISTOGRAM_BINS, ItemFootprintMath.HISTOGRAM_BINS);
                sink += ItemFootprintMath.combinedScore(ItemFootprintMath.visualSimilarity(dot), col, true);
            }
        }

        double[] latencies = new double[kRuns];
        for (int r = 0; r < kRuns; r++) {
            long t0 = SystemClock.elapsedRealtimeNanos();
            float maxScore = -1f;
            for (int i = 0; i < n; i++) {
                float dot = ItemFootprintMath.dotProduct(queryVec, 0, benchVecs, i * dim, dim);
                float col = ItemFootprintMath.histogramIntersection(queryHist, 0, benchHists, i * ItemFootprintMath.HISTOGRAM_BINS, ItemFootprintMath.HISTOGRAM_BINS);
                float s = ItemFootprintMath.combinedScore(ItemFootprintMath.visualSimilarity(dot), col, true);
                if (s > maxScore) maxScore = s;
            }
            sink += maxScore;
            latencies[r] = (SystemClock.elapsedRealtimeNanos() - t0) / 1_000_000.0;
        }
        Arrays.sort(latencies);
        recordPeakPss();
        double p95 = latencies[Math.min(kRuns - 1, (int) Math.ceil(kRuns * 0.95) - 1)];
        double median = latencies[kRuns / 2];
        double vectorMiB = ((double) n * dim * 4.0) / (1024.0 * 1024.0);
        return new JSONObject()
                .put("vectorCount", n)
                .put("dim", dim)
                .put("runs", kRuns)
                .put("minMs", round2(latencies[0]))
                .put("medianMs", round2(median))
                .put("p95Ms", round2(p95))
                .put("maxMs", round2(latencies[kRuns - 1]))
                .put("coldLoadMs", indexColdLoadMs)
                .put("vectorMemoryMiB", round2(vectorMiB))
                .put("passP95Under1000ms", p95 <= 1000.0)
                .put("syntheticOnlyNote", "补齐的模拟向量仅在内存中做速度压测，不入库且不混入检索结果")
                .put("checksum", sink > -1e9f);
    }

    JSONObject createItem(String name, String initialConfirmedRegionId) throws Exception {
        ItemFootprintDb.ItemRow created = db.createItem(name, initialConfirmedRegionId);
        return getItemDetail(created.itemId);
    }

    JSONObject renameItem(String itemId, String name) throws Exception {
        db.renameItem(itemId, name);
        return getItemDetail(itemId);
    }

    JSONObject deleteItem(String itemId) throws Exception {
        db.deleteItem(itemId);
        return new JSONObject().put("deleted", true);
    }

    JSONObject setDecision(String itemId, String regionId, String decision) throws Exception {
        db.setDecision(itemId, regionId, decision);
        return getItemDetail(itemId);
    }

    JSONObject undoDecision(String itemId, String regionId) throws Exception {
        db.undoDecision(itemId, regionId);
        return getItemDetail(itemId);
    }

    JSONObject setItemCover(String itemId, String regionId) throws Exception {
        boolean ok = db.setItemCover(itemId, regionId);
        JSONObject detail = getItemDetail(itemId);
        detail.put("coverUpdated", ok);
        return detail;
    }

    JSONObject getItemDetail(String itemId) throws Exception {
        ItemFootprintDb.ItemRow item = db.getItem(itemId);
        if (item == null) throw new IllegalArgumentException("物品不存在");
        List<ItemFootprintDb.ItemRegionRow> links = db.listItemRegions(itemId);
        Map<String, ItemFootprintDb.PhotoRow> photosById = new HashMap<String, ItemFootprintDb.PhotoRow>();
        for (ItemFootprintDb.PhotoRow p : db.listPhotos()) photosById.put(p.photoId, p);

        JSONArray records = new JSONArray();
        Map<String, ItemFootprintDb.PhotoRow> confirmedUniquePhotos = new LinkedHashMap<String, ItemFootprintDb.PhotoRow>();
        Set<String> appearanceDays = new HashSet<String>();
        int locatedCount = 0;
        int unknownDateCount = 0;

        for (ItemFootprintDb.ItemRegionRow link : links) {
            ItemFootprintDb.RegionRow reg = db.getRegion(link.regionId);
            if (reg == null) continue;
            ItemFootprintDb.PhotoRow photo = photosById.get(reg.photoId);
            if (photo == null) continue;
            JSONObject rec = new JSONObject()
                    .put("regionId", reg.regionId)
                    .put("photoId", photo.photoId)
                    .put("sourceKind", photo.sourceKind)
                    .put("decision", link.decision)
                    .put("updatedAt", link.updatedAt)
                    .put("box", boxToJson(reg))
                    .put("personTag", reg.personTag)
                    .put("quality", reg.quality)
                    .put("source", reg.source)
                    .put("accessState", photo.accessState)
                    .put("takenAt", photo.takenAt == null ? JSONObject.NULL : photo.takenAt)
                    .put("localDate", photo.localDate == null ? JSONObject.NULL : photo.localDate)
                    .put("timeSource", photo.timeSource)
                    .put("lat", photo.lat == null ? JSONObject.NULL : photo.lat)
                    .put("lon", photo.lon == null ? JSONObject.NULL : photo.lon)
                    .put("crs", photo.crs == null ? JSONObject.NULL : photo.crs)
                    .put("coordSource", photo.coordSource == null ? JSONObject.NULL : photo.coordSource)
                    .put("displayName", photo.displayName == null ? JSONObject.NULL : photo.displayName);
            records.put(rec);

            if ("confirmed".equals(link.decision) && "ok".equals(photo.accessState)) {
                if (!confirmedUniquePhotos.containsKey(photo.photoId)) {
                    confirmedUniquePhotos.put(photo.photoId, photo);
                    if (photo.lat != null && photo.lon != null && validCoord(photo.lat, photo.lon)) {
                        locatedCount++;
                    }
                    if (photo.localDate != null && photo.localDate.matches("\\d{4}-\\d{2}-\\d{2}")
                            && !"unknown".equals(photo.timeSource)) {
                        appearanceDays.add(photo.localDate);
                    } else {
                        unknownDateCount++;
                    }
                }
            }
        }

        List<String> sortedDates = new ArrayList<String>(appearanceDays);
        Collections.sort(sortedDates);
        String earliest = sortedDates.isEmpty() ? null : sortedDates.get(0);
        String latest = sortedDates.isEmpty() ? null : sortedDates.get(sortedDates.size() - 1);

        return new JSONObject()
                .put("itemId", item.itemId)
                .put("name", item.name)
                .put("coverRegionId", item.coverRegionId == null ? JSONObject.NULL : item.coverRegionId)
                .put("createdAt", item.createdAt)
                .put("updatedAt", item.updatedAt)
                .put("stats", new JSONObject()
                        .put("confirmedPhotoCount", confirmedUniquePhotos.size())
                        .put("appearanceDays", sortedDates.size())
                        .put("locatedPhotoCount", locatedCount)
                        .put("unknownDatePhotoCount", unknownDateCount)
                        .put("earliestDate", earliest == null ? JSONObject.NULL : earliest)
                        .put("latestDate", latest == null ? JSONObject.NULL : latest)
                        .put("canCompare", sortedDates.size() >= 2))
                .put("records", records);
    }

    JSONObject getWorkspaceState() throws Exception {
        String pv = pipelineVersion();
        List<ItemFootprintDb.PhotoRow> photos = db.listPhotos();
        Map<String, List<ItemFootprintDb.RegionRow>> regionsByPhoto = db.listAllRegionsByPhoto();
        Map<String, ItemFootprintDb.ScanTaskRow> tasksByPhoto = db.listScanTasksForPipeline(pv);

        JSONArray photoArray = new JSONArray();
        for (ItemFootprintDb.PhotoRow p : photos) {
            photoArray.put(photoToJson(p, regionsByPhoto.get(p.photoId), tasksByPhoto.get(p.photoId)));
        }

        JSONArray itemsArray = new JSONArray();
        for (ItemFootprintDb.ItemRow it : db.listItems()) {
            JSONObject detail = getItemDetail(it.itemId);
            itemsArray.put(new JSONObject()
                    .put("itemId", it.itemId)
                    .put("name", it.name)
                    .put("coverRegionId", it.coverRegionId == null ? JSONObject.NULL : it.coverRegionId)
                    .put("createdAt", it.createdAt)
                    .put("updatedAt", it.updatedAt)
                    .put("stats", detail.getJSONObject("stats")));
        }

        return new JSONObject()
                .put("offlineOnlyBuild", offlineOnlyBuild)
                .put("embedder", embedder.metadataJson())
                .put("pose", poseDetector.metadataJson())
                .put("scan", scanStatusJson())
                .put("photos", photoArray)
                .put("items", itemsArray)
                .put("diagnostics", diagnosticsJson());
    }

    JSONObject scanStatusJson() throws Exception {
        String pv = pipelineVersion();
        List<ItemFootprintDb.PhotoRow> photos = db.listPhotos();
        Map<String, ItemFootprintDb.ScanTaskRow> tasks = db.listScanTasksForPipeline(pv);
        Map<String, List<ItemFootprintDb.RegionRow>> regions = db.listAllRegionsByPhoto();

        int total = photos.size();
        int readable = 0;
        int analyzed = 0;
        int searchable = 0;
        int needsInput = 0;
        int skipped = 0;
        int failed = 0;
        int queued = 0;

        for (ItemFootprintDb.PhotoRow p : photos) {
            boolean ok = "ok".equals(p.accessState) || "changed".equals(p.accessState);
            if (ok) readable++;
            ItemFootprintDb.ScanTaskRow t = tasks.get(p.photoId);
            List<ItemFootprintDb.RegionRow> regs = regions.get(p.photoId);
            boolean hasRegs = regs != null && !regs.isEmpty();
            String state = t != null ? t.state : (ok ? "queued" : "skipped");
            if ("done".equals(state)) {
                analyzed++;
                if (hasRegs && "ok".equals(p.accessState)) searchable++;
                else needsInput++;
            } else if ("needs_input".equals(state)) {
                analyzed++;
                needsInput++;
            } else if ("skipped".equals(state)) {
                analyzed++;
                skipped++;
            } else if ("failed".equals(state)) {
                analyzed++;
                failed++;
            } else {
                queued++;
            }
        }

        boolean running;
        boolean paused;
        boolean autoPose;
        String pReason;
        String activeId;
        synchronized (scanLock) {
            running = scanRunning;
            paused = scanPaused;
            autoPose = scanAutoPose;
            pReason = pauseReason;
            activeId = currentPhotoId;
        }

        return new JSONObject()
                .put("totalSelected", total)
                .put("readable", readable)
                .put("analyzed", analyzed)
                .put("searchable", searchable)
                .put("needsInput", needsInput)
                .put("skipped", skipped)
                .put("failed", failed)
                .put("queued", queued)
                .put("running", running)
                .put("paused", paused)
                .put("autoPose", autoPose)
                .put("pauseReason", pReason == null ? JSONObject.NULL : pReason)
                .put("currentPhotoId", activeId == null ? JSONObject.NULL : activeId)
                .put("sessionInferenceCount", sessionInferenceCount)
                .put("sessionPoseInferenceCount", sessionPoseInferenceCount);
    }

    /** Diagnostics JSON strictly excludes original photos, URIs, GPS coordinates, feature vectors, and faces. */
    JSONObject diagnosticsJson() throws Exception {
        recordPeakPss();
        long avgDecode, avgPose, avgEmbed;
        double queryP95;
        long infCount, poseCount, peakPss;
        JSONObject reasons = new JSONObject();
        synchronized (metricsLock) {
            avgDecode = avgLong(decodeSamplesMs);
            avgPose = avgLong(poseSamplesMs);
            avgEmbed = avgLong(embedSamplesMs);
            queryP95 = p95Double(querySamplesMs);
            infCount = sessionInferenceCount;
            poseCount = sessionPoseInferenceCount;
            peakPss = peakPssKb;
            for (Map.Entry<String, Integer> e : failureReasons.entrySet()) {
                reasons.put(e.getKey(), e.getValue());
            }
        }
        int thermal = currentThermalStatus();
        int battery = currentBatteryPercent();
        boolean charging = isCharging();
        long cacheBytes = dirSizeBytes(cacheDir);
        long dbBytes = db.databaseSizeBytes();
        return new JSONObject()
                .put("offlineOnlyBuild", offlineOnlyBuild)
                .put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL)
                .put("androidVersion", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")")
                .put("embedder", embedder.metadataJson())
                .put("pose", poseDetector.metadataJson())
                .put("scan", scanStatusJson())
                .put("timing", new JSONObject()
                        .put("avgDecodeMs", avgDecode)
                        .put("avgPoseMs", avgPose)
                        .put("avgEmbedMs", avgEmbed)
                        .put("queryP95Ms", round2(queryP95))
                        .put("indexColdLoadMs", indexColdLoadMs)
                        .put("decodeSamples", decodeSamplesMs.size())
                        .put("embedSamples", embedSamplesMs.size())
                        .put("querySamples", querySamplesMs.size()))
                .put("counters", new JSONObject()
                        .put("sessionInferenceCount", infCount)
                        .put("sessionPoseInferenceCount", poseCount)
                        .put("indexedVectors", indexCount))
                .put("memory", new JSONObject()
                        .put("peakPssMiB", round2(peakPss / 1024.0))
                        .put("cacheBytes", cacheBytes)
                        .put("dbBytes", dbBytes))
                .put("deviceHealth", new JSONObject()
                        .put("batteryPercent", battery)
                        .put("charging", charging)
                        .put("thermalStatus", thermalLabel(thermal)))
                .put("failureReasons", reasons)
                .put("privacyStatement", "此汇总仅含脱敏统计指标，不含原图、URI、地理坐标、特征向量或人脸信息");
    }

    JSONObject clearAllData() throws Exception {
        synchronized (scanLock) {
            cancelRequested = true;
            pauseRequested = false;
            scanPaused = false;
            pauseReason = null;
        }
        Future<?> runningTask;
        synchronized (scanLock) {
            runningTask = activeScanFuture;
        }
        if (runningTask != null) {
            try { runningTask.get(); } catch (Exception ignored) { }
        }
        peopleController.stopAllBackground();
        Set<String> pickerUris = db.clearAllAndReturnPickerUris();
        for (String raw : pickerUris) {
            try {
                resolver.releasePersistableUriPermission(Uri.parse(raw), Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (RuntimeException ignored) { }
        }
        deleteRecursive(cacheDir);
        cacheDir.mkdirs();
        invalidateVectorIndex();
        synchronized (metricsLock) {
            decodeSamplesMs.clear();
            poseSamplesMs.clear();
            embedSamplesMs.clear();
            querySamplesMs.clear();
            sessionInferenceCount = 0L;
            sessionPoseInferenceCount = 0L;
            failureReasons.clear();
        }
        embedder.close();
        poseDetector.close();
        faceEngine.close();
        garmentSegmenter.close();
        emitScanEvent();
        return new JSONObject().put("cleared", true);
    }

    byte[] photoImageBytes(String photoId, boolean full) throws Exception {
        ItemFootprintDb.PhotoRow photo = db.getPhoto(photoId);
        if (photo == null) return null;
        String cacheKey = (full ? "p1024_" : "t320_") + sanitizeFilename(photoId) + "_" + sanitizeFilename(photo.revision) + ".jpg";
        File cached = new File(cacheDir, cacheKey);
        if (cached.isFile() && cached.length() > 0L) {
            return readFileBytes(cached);
        }
        Bitmap bmp = decodeUpright(Uri.parse(photo.sourceUri), full ? ANALYSIS_MAX_EDGE : THUMB_MAX_EDGE);
        if (bmp == null) return null;
        try {
            byte[] jpeg = compressJpeg(bmp, full ? 88 : 82);
            writeFileQuietly(cached, jpeg);
            return jpeg;
        } finally {
            bmp.recycle();
        }
    }

    byte[] regionCropBytes(String regionId) throws Exception {
        ItemFootprintDb.RegionRow region = db.getRegion(regionId);
        if (region == null) return null;
        ItemFootprintDb.PhotoRow photo = db.getPhoto(region.photoId);
        if (photo == null) return null;
        String cacheKey = "c_" + sanitizeFilename(regionId) + "_r" + region.revision + ".jpg";
        File cached = new File(cacheDir, cacheKey);
        if (cached.isFile() && cached.length() > 0L) {
            return readFileBytes(cached);
        }
        Bitmap full = decodeUpright(Uri.parse(photo.sourceUri), ANALYSIS_MAX_EDGE);
        if (full == null) return null;
        Bitmap cropped = null;
        Bitmap scaled = null;
        try {
            ItemFootprintMath.Box expanded = ItemFootprintMath.expandBox(
                    new ItemFootprintMath.Box(region.left, region.top, region.right, region.bottom),
                    ItemFootprintMath.DEFAULT_EXPAND_RATIO);
            ItemFootprintMath.PixelRect rect = ItemFootprintMath.toPixelRect(expanded, full.getWidth(), full.getHeight());
            cropped = Bitmap.createBitmap(full, rect.left, rect.top, rect.width(), rect.height());
            int longest = Math.max(cropped.getWidth(), cropped.getHeight());
            Bitmap target = cropped;
            if (longest > CROP_PREVIEW_MAX_EDGE) {
                double s = (double) CROP_PREVIEW_MAX_EDGE / longest;
                scaled = Bitmap.createScaledBitmap(cropped,
                        Math.max(1, (int) Math.round(cropped.getWidth() * s)),
                        Math.max(1, (int) Math.round(cropped.getHeight() * s)), true);
                target = scaled;
            }
            byte[] jpeg = compressJpeg(target, 86);
            writeFileQuietly(cached, jpeg);
            return jpeg;
        } finally {
            if (scaled != null && scaled != cropped && !scaled.isRecycled()) scaled.recycle();
            if (cropped != null && !cropped.isRecycled()) cropped.recycle();
            full.recycle();
        }
    }

    void close() {
        synchronized (scanLock) {
            cancelRequested = true;
        }
        peopleController.close();
        scanExecutor.shutdownNow();
        rpcExecutor.shutdownNow();
        embedder.close();
        poseDetector.close();
        db.close();
    }

    private void ensureVectorIndexLoaded(String pv) {
        synchronized (indexLock) {
            if (indexLoaded && pv.equals(indexPipelineVersion)) return;
        }
        long t0 = SystemClock.elapsedRealtimeNanos();
        List<ItemFootprintDb.FeatureRow> rows = db.loadAllCurrentFeatures(pv);
        Map<String, ItemFootprintDb.RegionRow> regionById = new HashMap<String, ItemFootprintDb.RegionRow>();
        for (List<ItemFootprintDb.RegionRow> list : db.listAllRegionsByPhoto().values()) {
            for (ItemFootprintDb.RegionRow r : list) regionById.put(r.regionId, r);
        }
        int dim = rows.isEmpty() ? embedder.outputDim() : rows.get(0).dim;
        List<ItemFootprintDb.FeatureRow> valid = new ArrayList<ItemFootprintDb.FeatureRow>(rows.size());
        for (ItemFootprintDb.FeatureRow f : rows) {
            if (f.dim == dim && f.vector.length == dim && f.histogram.length == ItemFootprintMath.HISTOGRAM_BINS
                    && regionById.containsKey(f.regionId)) {
                valid.add(f);
            }
        }
        int n = valid.size();
        float[] vecs = new float[n * Math.max(0, dim)];
        float[] hists = new float[n * ItemFootprintMath.HISTOGRAM_BINS];
        String[] regIds = new String[n];
        String[] photoIds = new String[n];
        for (int i = 0; i < n; i++) {
            ItemFootprintDb.FeatureRow f = valid.get(i);
            System.arraycopy(f.vector, 0, vecs, i * dim, dim);
            System.arraycopy(f.histogram, 0, hists, i * ItemFootprintMath.HISTOGRAM_BINS, ItemFootprintMath.HISTOGRAM_BINS);
            regIds[i] = f.regionId;
            photoIds[i] = regionById.get(f.regionId).photoId;
        }
        long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - t0) / 1_000_000L);
        synchronized (indexLock) {
            indexPipelineVersion = pv;
            indexDim = dim;
            indexCount = n;
            flatVectors = vecs;
            flatHistograms = hists;
            indexedRegionIds = regIds;
            indexedPhotoIds = photoIds;
            indexColdLoadMs = elapsedMs;
            indexLoaded = true;
        }
    }

    private void invalidateVectorIndex() {
        synchronized (indexLock) {
            indexLoaded = false;
        }
    }

    private void invalidateRegionCropCache(String regionId) {
        String prefix = "c_" + sanitizeFilename(regionId) + "_";
        File[] files = cacheDir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.getName().startsWith(prefix)) f.delete();
        }
    }

    private void emitScanEvent() {
        if (eventListener == null) return;
        try {
            eventListener.onEvent("item-footprint-scan", scanStatusJson().toString());
        } catch (Exception ignored) { }
    }

    private Bitmap decodeUpright(Uri uri, final int maxEdge) throws IOException {
        ImageDecoder.Source source = ImageDecoder.createSource(resolver, uri);
        return ImageDecoder.decodeBitmap(source, new ImageDecoder.OnHeaderDecodedListener() {
            @Override public void onHeaderDecoded(ImageDecoder decoder, ImageDecoder.ImageInfo info, ImageDecoder.Source src) {
                int w = info.getSize().getWidth();
                int h = info.getSize().getHeight();
                int longest = Math.max(w, h);
                if (w > 0 && h > 0 && longest > maxEdge) {
                    double s = (double) maxEdge / longest;
                    decoder.setTargetSize(
                            Math.max(1, (int) Math.round(w * s)),
                            Math.max(1, (int) Math.round(h * s)));
                }
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setMemorySizePolicy(ImageDecoder.MEMORY_POLICY_LOW_RAM);
            }
        });
    }

    private InputStream openOriginalOrRegularStream(Uri uri, boolean mediaLocationAllowed) throws IOException {
        if (mediaLocationAllowed && Build.VERSION.SDK_INT >= 29
                && "media".equals(uri.getAuthority())) {
            try {
                Uri original = MediaStore.setRequireOriginal(uri);
                InputStream in = resolver.openInputStream(original);
                if (in != null) return in;
            } catch (UnsupportedOperationException | SecurityException ignored) {
                // Fall back to standard URI stream.
            }
        }
        return resolver.openInputStream(uri);
    }

    private double[] readExifGps(Uri uri, boolean mediaLocationAllowed) {
        try (InputStream in = openOriginalOrRegularStream(uri, mediaLocationAllowed)) {
            if (in == null) return null;
            ExifInterface exif = new ExifInterface(in);
            float[] latLong = new float[2];
            if (exif.getLatLong(latLong) && validCoord(latLong[0], latLong[1])) {
                return new double[] { latLong[0], latLong[1] };
            }
        } catch (Exception ignored) { }
        return null;
    }

    static final class TimeMeta {
        final Long takenAt;
        final String localDate;
        final String timeSource;

        TimeMeta(Long takenAt, String localDate, String timeSource) {
            this.takenAt = takenAt;
            this.localDate = localDate;
            this.timeSource = timeSource;
        }
    }

    private TimeMeta extractExifTime(ExifInterface exif, Long fallbackEpoch, boolean captured, Double lat, Double lon) {
        String dtOrig = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL);
        String offsetOrig = exif.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL);
        if (dtOrig != null && dtOrig.trim().length() >= 19) {
            try {
                LocalDateTime ldt = LocalDateTime.parse(dtOrig.trim().substring(0, 19), EXIF_DT_FORMAT);
                if (offsetOrig != null && offsetOrig.trim().matches("[+-]\\d{2}:?\\d{2}")) {
                    String norm = offsetOrig.trim().length() == 5
                            ? offsetOrig.trim().substring(0, 3) + ":" + offsetOrig.trim().substring(3)
                            : offsetOrig.trim();
                    OffsetDateTime odt = ldt.atOffset(ZoneOffset.of(norm));
                    return new TimeMeta(odt.toInstant().toEpochMilli(), odt.toLocalDate().toString(), "exif_tz");
                }
                if (lat != null && lon != null && timeZones != null) {
                    ZoneId zone = timeZones.at(lat, lon);
                    if (zone != null) {
                        Instant inst = ldt.atZone(zone).toInstant();
                        return new TimeMeta(inst.toEpochMilli(), ldt.toLocalDate().toString(), "gps_tz");
                    }
                }
                // No timezone available: preserve wall-clock local date and explicitly flag unknown timezone.
                long approx = ldt.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
                return new TimeMeta(approx, ldt.toLocalDate().toString(), "wall_unknown_tz");
            } catch (Exception ignored) { }
        }
        return resolveTimeMeta(null, fallbackEpoch, captured, lat, lon, false);
    }

    private TimeMeta resolveTimeMeta(Uri uri, Long epochMs, boolean captured, Double lat, Double lon, boolean probeExif) {
        if (epochMs == null || epochMs <= 0L) {
            return new TimeMeta(null, null, "unknown");
        }
        if (lat != null && lon != null && timeZones != null) {
            ZoneId zone = timeZones.at(lat, lon);
            if (zone != null) {
                LocalDate date = Instant.ofEpochMilli(epochMs).atZone(zone).toLocalDate();
                return new TimeMeta(epochMs, date.toString(), "gps_tz");
            }
        }
        LocalDate wall = Instant.ofEpochMilli(epochMs).atZone(ZoneId.systemDefault()).toLocalDate();
        return new TimeMeta(epochMs, wall.toString(), captured ? "wall_unknown_tz" : "file");
    }

    private String checkDeviceGuardrails() {
        int battery = currentBatteryPercent();
        if (battery >= 0 && battery <= LOW_BATTERY_PERCENT && !isCharging()) {
            return "电量较低（" + battery + "% 且未充电），已自动暂停扫描";
        }
        int thermal = currentThermalStatus();
        if (thermal >= PowerManager.THERMAL_STATUS_SEVERE) {
            return "机身温度偏高（" + thermalLabel(thermal) + "），已自动暂停扫描";
        }
        return null;
    }

    private int currentThermalStatus() {
        if (Build.VERSION.SDK_INT < 29) return PowerManager.THERMAL_STATUS_NONE;
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            return pm != null ? pm.getCurrentThermalStatus() : PowerManager.THERMAL_STATUS_NONE;
        } catch (RuntimeException ignored) {
            return PowerManager.THERMAL_STATUS_NONE;
        }
    }

    private int currentBatteryPercent() {
        try {
            Intent intent = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (intent == null) return -1;
            int level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
            if (level < 0 || scale <= 0) return -1;
            return (int) Math.round(level * 100.0 / scale);
        } catch (RuntimeException ignored) {
            return -1;
        }
    }

    private boolean isCharging() {
        try {
            Intent intent = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (intent == null) return false;
            int status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            return status == BatteryManager.BATTERY_STATUS_CHARGING
                    || status == BatteryManager.BATTERY_STATUS_FULL;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static String thermalLabel(int status) {
        if (Build.VERSION.SDK_INT < 29) return "UNKNOWN";
        switch (status) {
            case PowerManager.THERMAL_STATUS_NONE: return "NONE";
            case PowerManager.THERMAL_STATUS_LIGHT: return "LIGHT";
            case PowerManager.THERMAL_STATUS_MODERATE: return "MODERATE";
            case PowerManager.THERMAL_STATUS_SEVERE: return "SEVERE";
            case PowerManager.THERMAL_STATUS_CRITICAL: return "CRITICAL";
            case PowerManager.THERMAL_STATUS_EMERGENCY: return "EMERGENCY";
            case PowerManager.THERMAL_STATUS_SHUTDOWN: return "SHUTDOWN";
            default: return "UNKNOWN";
        }
    }

    private boolean hasPermission(String perm) {
        return context.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean validCoord(double lat, double lon) {
        return !Double.isNaN(lat) && !Double.isInfinite(lat) && !Double.isNaN(lon) && !Double.isInfinite(lon)
                && Math.abs(lat) <= 90.0 && Math.abs(lon) <= 180.0
                && !(Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6);
    }

    private static JSONObject photoToJson(ItemFootprintDb.PhotoRow p,
            List<ItemFootprintDb.RegionRow> regions, ItemFootprintDb.ScanTaskRow task) throws Exception {
        JSONArray regs = new JSONArray();
        if (regions != null) {
            for (ItemFootprintDb.RegionRow r : regions) regs.put(regionToJson(r));
        }
        return new JSONObject()
                .put("photoId", p.photoId)
                .put("sourceKind", p.sourceKind)
                .put("revision", p.revision)
                .put("takenAt", p.takenAt == null ? JSONObject.NULL : p.takenAt)
                .put("localDate", p.localDate == null ? JSONObject.NULL : p.localDate)
                .put("timeSource", p.timeSource)
                .put("lat", p.lat == null ? JSONObject.NULL : p.lat)
                .put("lon", p.lon == null ? JSONObject.NULL : p.lon)
                .put("crs", p.crs == null ? JSONObject.NULL : p.crs)
                .put("coordSource", p.coordSource == null ? JSONObject.NULL : p.coordSource)
                .put("accessState", p.accessState)
                .put("width", p.width)
                .put("height", p.height)
                .put("displayName", p.displayName == null ? JSONObject.NULL : p.displayName)
                .put("scanState", task != null ? task.state : ("ok".equals(p.accessState) ? "queued" : "skipped"))
                .put("scanReason", task != null && task.reason != null ? task.reason : JSONObject.NULL)
                .put("regions", regs);
    }

    private static JSONObject regionToJson(ItemFootprintDb.RegionRow r) throws Exception {
        return new JSONObject()
                .put("regionId", r.regionId)
                .put("photoId", r.photoId)
                .put("box", boxToJson(r))
                .put("source", r.source)
                .put("personTag", r.personTag)
                .put("category", r.category)
                .put("hasCutout", r.maskPath != null && !r.maskPath.isEmpty())
                .put("quality", r.quality)
                .put("note", r.note == null ? JSONObject.NULL : r.note)
                .put("revision", r.revision);
    }

    private static JSONObject boxToJson(ItemFootprintDb.RegionRow r) throws Exception {
        return new JSONObject()
                .put("left", r.left)
                .put("top", r.top)
                .put("right", r.right)
                .put("bottom", r.bottom);
    }

    private static final class ScoredHit {
        final String regionId;
        final String photoId;
        final float visualScore;
        final float colorScore;
        final float score;
        final String decision;

        ScoredHit(String regionId, String photoId, float visualScore, float colorScore, float score, String decision) {
            this.regionId = regionId;
            this.photoId = photoId;
            this.visualScore = visualScore;
            this.colorScore = colorScore;
            this.score = score;
            this.decision = decision;
        }
    }

    private static byte[] compressJpeg(Bitmap bmp, int quality) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (!bmp.compress(Bitmap.CompressFormat.JPEG, quality, out)) {
            throw new IOException("JPEG compress failed");
        }
        return out.toByteArray();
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

    private static void writeFileQuietly(File file, byte[] bytes) {
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        } catch (IOException ignored) { }
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) {
            for (File c : children) deleteRecursive(c);
        }
        target.delete();
    }

    private static long dirSizeBytes(File dir) {
        if (dir == null || !dir.exists()) return 0L;
        long total = 0L;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) total += f.isDirectory() ? dirSizeBytes(f) : f.length();
        }
        return total;
    }

    private static String sanitizeFilename(String raw) {
        if (raw == null) return "x";
        return raw.replaceAll("[^A-Za-z0-9_-]", "_");
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) sb.append(String.format("%02x", b & 0xFF));
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(input.hashCode());
        }
    }

    private static long avgLong(List<Long> list) {
        if (list.isEmpty()) return 0L;
        long sum = 0L;
        for (Long v : list) sum += v;
        return Math.round((double) sum / list.size());
    }

    private static double p95Double(List<Double> list) {
        if (list.isEmpty()) return 0.0;
        List<Double> copy = new ArrayList<Double>(list);
        Collections.sort(copy);
        int idx = Math.min(copy.size() - 1, (int) Math.ceil(copy.size() * 0.95) - 1);
        return copy.get(Math.max(0, idx));
    }

    private static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
