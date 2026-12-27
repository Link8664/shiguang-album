package cn.shiguang.album;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.SystemClock;

import org.json.JSONObject;
import org.tensorflow.lite.Interpreter;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * M1 offline human pose detector + landmarker (BlazePose Lite two-stage via LiteRT 1.0.1).
 * Detects up to 3 people in static images and converts shoulder/hip landmarks into
 * upper-body torso bounding boxes (with low-confidence fallback for half-body portraits).
 */
final class ItemFootprintPoseDetector {
    static final String DETECTOR_ASSET = "models/pose_detector.tflite";
    static final String LANDMARKER_ASSET = "models/pose_landmarks_detector.tflite";
    static final int MAX_PEOPLE = 3;
    private static final int DET_SIZE = 224;
    private static final int LM_SIZE = 256;
    private static final float DET_SCORE_THRESHOLD = 0.62f;
    private static final float DET_NMS_IOU = 0.30f;

    private final Context context;
    private final Object lock = new Object();
    private final float[][] anchors = ItemFootprintMath.generateBlazePose2254Anchors();

    private Interpreter detector;
    private Interpreter landmarker;
    private ByteBuffer detInput;
    private int[] detPixels;
    private ByteBuffer lmInput;
    private int[] lmPixels;
    private float[][][][] maskScratch;
    private float[][][][] heatScratch;
    private float[][] worldScratch;
    private boolean initialized;
    private String unavailableReason;
    private String taskVersion = "mediapipe-pose_landmarker_lite-float16";
    private String taskSha256 = "";

    static final class PersonPose {
        final ItemFootprintMath.Box faceBox;
        final ItemFootprintMath.Landmark[] landmarks;
        final ItemFootprintMath.TorsoCandidate torso;
        final float presence;

        PersonPose(ItemFootprintMath.Box faceBox, ItemFootprintMath.Landmark[] landmarks,
                ItemFootprintMath.TorsoCandidate torso, float presence) {
            this.faceBox = faceBox;
            this.landmarks = landmarks;
            this.torso = torso;
            this.presence = presence;
        }
    }

    static final class PoseDetectionResult {
        final List<ItemFootprintMath.TorsoCandidate> torsos;
        final List<PersonPose> poses;
        final int detectedPeopleCount;
        final long inferenceMs;

        PoseDetectionResult(List<ItemFootprintMath.TorsoCandidate> torsos, List<PersonPose> poses,
                int detectedPeopleCount, long inferenceMs) {
            this.torsos = torsos;
            this.poses = poses;
            this.detectedPeopleCount = detectedPeopleCount;
            this.inferenceMs = inferenceMs;
        }
    }

    private static final class RawPoseDetection {
        final float score;
        final ItemFootprintMath.Box box;
        final float kp0x, kp0y; // mid-hip center
        final float kp1x, kp1y; // full-body scale/orientation

        RawPoseDetection(float score, ItemFootprintMath.Box box,
                float kp0x, float kp0y, float kp1x, float kp1y) {
            this.score = score;
            this.box = box;
            this.kp0x = kp0x;
            this.kp0y = kp0y;
            this.kp1x = kp1x;
            this.kp1y = kp1y;
        }
    }

    ItemFootprintPoseDetector(Context context) {
        this.context = context.getApplicationContext();
    }

    void ensureLoaded() {
        synchronized (lock) {
            if (initialized) return;
            initialized = true;
            loadManifestLocked();
            try {
                ByteBuffer detBuf = ItemFootprintEmbedder.loadAssetBuffer(context.getAssets(), DETECTOR_ASSET);
                ByteBuffer lmBuf = ItemFootprintEmbedder.loadAssetBuffer(context.getAssets(), LANDMARKER_ASSET);
                Interpreter.Options opts = new Interpreter.Options();
                opts.setNumThreads(4);
                opts.setUseXNNPACK(true);
                Interpreter det = new Interpreter(detBuf, opts);
                Interpreter lm = new Interpreter(lmBuf, opts);
                detector = det;
                landmarker = lm;
                detInput = ByteBuffer.allocateDirect(DET_SIZE * DET_SIZE * 3 * 4).order(ByteOrder.nativeOrder());
                detPixels = new int[DET_SIZE * DET_SIZE];
                lmInput = ByteBuffer.allocateDirect(LM_SIZE * LM_SIZE * 3 * 4).order(ByteOrder.nativeOrder());
                lmPixels = new int[LM_SIZE * LM_SIZE];
                unavailableReason = null;
            } catch (Throwable error) {
                closeInternalLocked();
                unavailableReason = "离线姿态检测模型加载失败："
                        + (error.getMessage() != null ? error.getMessage() : error.getClass().getSimpleName());
            }
        }
    }

    boolean isAvailable() {
        ensureLoaded();
        synchronized (lock) {
            return detector != null && landmarker != null && unavailableReason == null;
        }
    }

    String unavailableReason() {
        ensureLoaded();
        synchronized (lock) {
            return unavailableReason;
        }
    }

    JSONObject metadataJson() throws Exception {
        ensureLoaded();
        synchronized (lock) {
            return new JSONObject()
                    .put("available", detector != null && landmarker != null && unavailableReason == null)
                    .put("unavailableReason", unavailableReason == null ? JSONObject.NULL : unavailableReason)
                    .put("version", taskVersion)
                    .put("sha256", taskSha256)
                    .put("maxPeople", MAX_PEOPLE);
        }
    }

    PoseDetectionResult detectTorsos(Bitmap uprightBitmap) {
        ensureLoaded();
        synchronized (lock) {
            if (detector == null || landmarker == null || unavailableReason != null) {
                throw new IllegalStateException(unavailableReason != null ? unavailableReason : "姿态检测模型不可用");
            }
            if (uprightBitmap == null || uprightBitmap.isRecycled()) {
                throw new IllegalArgumentException("输入位图无效");
            }
            long startNs = SystemClock.elapsedRealtimeNanos();
            int imgW = uprightBitmap.getWidth();
            int imgH = uprightBitmap.getHeight();

            // Stage 1: Pose Detector on 224x224 letterboxed image normalized to [-1, 1].
            ItemFootprintMath.LetterboxLayout lb = ItemFootprintMath.computeLetterbox(imgW, imgH, DET_SIZE);
            Bitmap detBmp = Bitmap.createBitmap(DET_SIZE, DET_SIZE, Bitmap.Config.ARGB_8888);
            try {
                Canvas canvas = new Canvas(detBmp);
                canvas.drawColor(Color.BLACK);
                Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
                canvas.drawBitmap(uprightBitmap,
                        new Rect(0, 0, imgW, imgH),
                        new Rect(lb.contentLeft, lb.contentTop, lb.contentRight(), lb.contentBottom()),
                        paint);
                detBmp.getPixels(detPixels, 0, DET_SIZE, 0, 0, DET_SIZE, DET_SIZE);
            } finally {
                detBmp.recycle();
            }

            detInput.rewind();
            for (int i = 0; i < detPixels.length; i++) {
                int argb = detPixels[i];
                detInput.putFloat((((argb >>> 16) & 0xFF) - 127.5f) / 127.5f);
                detInput.putFloat((((argb >>> 8) & 0xFF) - 127.5f) / 127.5f);
                detInput.putFloat(((argb & 0xFF) - 127.5f) / 127.5f);
            }
            detInput.rewind();

            float[][][] rawBoxes = new float[1][anchors.length][12];
            float[][][] rawScores = new float[1][anchors.length][1];
            Map<Integer, Object> detOutputs = new HashMap<Integer, Object>();
            detOutputs.put(0, rawBoxes);
            detOutputs.put(1, rawScores);
            detector.runForMultipleInputsOutputs(new Object[]{detInput}, detOutputs);

            float padX = (float) lb.contentLeft / DET_SIZE;
            float padY = (float) lb.contentTop / DET_SIZE;
            float scaleX = (float) lb.contentWidth / DET_SIZE;
            float scaleY = (float) lb.contentHeight / DET_SIZE;

            List<RawPoseDetection> candidates = new ArrayList<RawPoseDetection>();
            for (int i = 0; i < anchors.length; i++) {
                float score = ItemFootprintMath.sigmoid(rawScores[0][i][0]);
                if (score < DET_SCORE_THRESHOLD) continue;
                float ax = anchors[i][0];
                float ay = anchors[i][1];
                float cx = (rawBoxes[0][i][0] / DET_SIZE + ax - padX) / scaleX;
                float cy = (rawBoxes[0][i][1] / DET_SIZE + ay - padY) / scaleY;
                float bw = (rawBoxes[0][i][2] / DET_SIZE) / scaleX;
                float bh = (rawBoxes[0][i][3] / DET_SIZE) / scaleY;
                if (bw <= 0.01f || bh <= 0.01f) continue;
                float kp0x = (rawBoxes[0][i][4] / DET_SIZE + ax - padX) / scaleX;
                float kp0y = (rawBoxes[0][i][5] / DET_SIZE + ay - padY) / scaleY;
                float kp1x = (rawBoxes[0][i][6] / DET_SIZE + ax - padX) / scaleX;
                float kp1y = (rawBoxes[0][i][7] / DET_SIZE + ay - padY) / scaleY;
                ItemFootprintMath.Box box = new ItemFootprintMath.Box(
                        ItemFootprintMath.clamp01(cx - bw * 0.5f),
                        ItemFootprintMath.clamp01(cy - bh * 0.5f),
                        ItemFootprintMath.clamp01(cx + bw * 0.5f),
                        ItemFootprintMath.clamp01(cy + bh * 0.5f));
                candidates.add(new RawPoseDetection(score, box, kp0x, kp0y, kp1x, kp1y));
            }

            List<RawPoseDetection> detections = nmsTopK(candidates, DET_NMS_IOU, MAX_PEOPLE);
            List<ItemFootprintMath.TorsoCandidate> torsos = new ArrayList<ItemFootprintMath.TorsoCandidate>();
            List<PersonPose> poses = new ArrayList<PersonPose>();

            // Stage 2: Pose Landmarker for each detected person (max 3).
            for (RawPoseDetection det : detections) {
                PersonPose pose = runLandmarkerForDetectionLocked(uprightBitmap, imgW, imgH, det);
                if (pose != null) {
                    poses.add(pose);
                    if (pose.torso != null) torsos.add(pose.torso);
                }
            }

            List<ItemFootprintMath.TorsoCandidate> checked = ItemFootprintMath.markOverlappingTorsos(torsos);
            long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);
            return new PoseDetectionResult(checked, poses, detections.size(), elapsedMs);
        }
    }

    /** Finds the detected pose whose nose/face box best matches a target person's face box. */
    static PersonPose matchPoseForFace(PoseDetectionResult res, ItemFootprintMath.Box faceBox) {
        if (res == null || res.poses == null || res.poses.isEmpty()) return null;
        if (faceBox == null) return res.poses.get(0);
        float fcx = (faceBox.left + faceBox.right) * 0.5f;
        float fcy = (faceBox.top + faceBox.bottom) * 0.5f;
        float maxDist = Math.max(0.18f, Math.max(faceBox.width(), faceBox.height()) * 2.2f);
        PersonPose best = null;
        float bestDist = maxDist;
        for (PersonPose p : res.poses) {
            float px;
            float py;
            if (p.landmarks != null && p.landmarks.length > 0 && p.landmarks[0] != null
                    && p.landmarks[0].visibility >= 0.45f) {
                px = p.landmarks[0].x;
                py = p.landmarks[0].y;
            } else {
                px = (p.faceBox.left + p.faceBox.right) * 0.5f;
                py = (p.faceBox.top + p.faceBox.bottom) * 0.5f;
            }
            float d = (float) Math.hypot(px - fcx, py - fcy);
            if (d < bestDist) {
                bestDist = d;
                best = p;
            }
        }
        return best;
    }

    private PersonPose runLandmarkerForDetectionLocked(
            Bitmap uprightBitmap, int imgW, int imgH, RawPoseDetection det) {
        float cX = det.kp0x * imgW;
        float cY = det.kp0y * imgH;
        float sX = det.kp1x * imgW;
        float sY = det.kp1y * imgH;
        float radius = (float) Math.hypot(sX - cX, sY - cY);
        float boxDim = Math.max(det.box.width() * imgW, det.box.height() * imgH);
        float roiSize = Math.max(radius * 2.5f, boxDim * 1.45f);
        if (roiSize < 32f) roiSize = Math.max(32f, boxDim * 1.5f);

        // Compute MediaPipe upright alignment rotation from mid-hip (kp0) to upper scale point (kp1).
        double targetAngle = Math.PI * 0.5;
        double rad = targetAngle - Math.atan2(-(sY - cY), sX - cX);
        // Normalize angle to [-pi, pi]
        rad = rad - 2.0 * Math.PI * Math.floor((rad + Math.PI) / (2.0 * Math.PI));
        float rotDeg = (float) Math.toDegrees(rad);

        Matrix srcToRoi = new Matrix();
        srcToRoi.postTranslate(-cX, -cY);
        srcToRoi.postRotate(-rotDeg);
        float scale = LM_SIZE / roiSize;
        srcToRoi.postScale(scale, scale);
        srcToRoi.postTranslate(LM_SIZE * 0.5f, LM_SIZE * 0.5f);

        Matrix roiToSrc = new Matrix();
        if (!srcToRoi.invert(roiToSrc)) return null;

        Bitmap roiBmp = Bitmap.createBitmap(LM_SIZE, LM_SIZE, Bitmap.Config.ARGB_8888);
        try {
            Canvas canvas = new Canvas(roiBmp);
            canvas.drawColor(Color.BLACK);
            Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
            canvas.drawBitmap(uprightBitmap, srcToRoi, paint);
            roiBmp.getPixels(lmPixels, 0, LM_SIZE, 0, 0, LM_SIZE, LM_SIZE);
        } finally {
            roiBmp.recycle();
        }

        lmInput.rewind();
        for (int i = 0; i < lmPixels.length; i++) {
            int argb = lmPixels[i];
            lmInput.putFloat(((argb >>> 16) & 0xFF) / 255.0f);
            lmInput.putFloat(((argb >>> 8) & 0xFF) / 255.0f);
            lmInput.putFloat((argb & 0xFF) / 255.0f);
        }
        lmInput.rewind();

        float[][] landmarksOut = new float[1][195];
        float[][] presenceOut = new float[1][1];
        if (maskScratch == null) maskScratch = new float[1][256][256][1];
        if (heatScratch == null) heatScratch = new float[1][64][64][39];
        if (worldScratch == null) worldScratch = new float[1][117];
        Map<Integer, Object> outputs = new HashMap<Integer, Object>();
        outputs.put(0, landmarksOut);
        outputs.put(1, presenceOut);
        if (landmarker.getOutputTensorCount() >= 3) outputs.put(2, maskScratch);
        if (landmarker.getOutputTensorCount() >= 4) outputs.put(3, heatScratch);
        if (landmarker.getOutputTensorCount() >= 5) outputs.put(4, worldScratch);
        landmarker.runForMultipleInputsOutputs(new Object[]{lmInput}, outputs);

        float presence = ItemFootprintMath.clamp01(presenceOut[0][0]);
        if (presence < 0.60f) return null;

        ItemFootprintMath.Landmark[] mapped = new ItemFootprintMath.Landmark[33];
        float[] pt = new float[2];
        for (int k = 0; k < 33; k++) {
            int base = k * 5;
            pt[0] = landmarksOut[0][base];
            pt[1] = landmarksOut[0][base + 1];
            roiToSrc.mapPoints(pt);
            float nx = pt[0] / imgW;
            float ny = pt[1] / imgH;
            float vis = ItemFootprintMath.sigmoid(landmarksOut[0][base + 3]);
            float pres = ItemFootprintMath.sigmoid(landmarksOut[0][base + 4]);
            mapped[k] = new ItemFootprintMath.Landmark(nx, ny, vis, pres);
        }
        ItemFootprintMath.TorsoCandidate torso = ItemFootprintMath.torsoFromLandmarks(mapped, presence);
        return new PersonPose(det.box, mapped, torso, presence);
    }

    private static List<RawPoseDetection> nmsTopK(List<RawPoseDetection> list, float iouThreshold, int maxK) {
        if (list.isEmpty()) return Collections.emptyList();
        Collections.sort(list, new Comparator<RawPoseDetection>() {
            @Override public int compare(RawPoseDetection a, RawPoseDetection b) {
                return Float.compare(b.score, a.score);
            }
        });
        List<RawPoseDetection> kept = new ArrayList<RawPoseDetection>(maxK);
        for (RawPoseDetection cand : list) {
            boolean suppressed = false;
            for (RawPoseDetection prev : kept) {
                if (ItemFootprintMath.boxIoU(cand.box, prev.box) > iouThreshold) {
                    suppressed = true;
                    break;
                }
            }
            if (!suppressed) {
                kept.add(cand);
                if (kept.size() >= maxK) break;
            }
        }
        return kept;
    }

    private void loadManifestLocked() {
        try (InputStream in = context.getAssets().open(ItemFootprintEmbedder.MANIFEST_ASSET)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            JSONObject root = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            JSONObject pose = root.optJSONObject("pose");
            if (pose != null) {
                taskVersion = pose.optString("taskVersion", taskVersion);
                taskSha256 = pose.optString("taskSha256", "");
            }
        } catch (Exception ignored) { }
    }

    void close() {
        synchronized (lock) {
            closeInternalLocked();
            initialized = false;
        }
    }

    private void closeInternalLocked() {
        if (detector != null) {
            try { detector.close(); } catch (RuntimeException ignored) { }
            detector = null;
        }
        if (landmarker != null) {
            try { landmarker.close(); } catch (RuntimeException ignored) { }
            landmarker = null;
        }
        maskScratch = null;
        heatScratch = null;
        worldScratch = null;
    }
}
