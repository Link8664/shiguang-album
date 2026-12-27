package cn.shiguang.album;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.SystemClock;

import org.json.JSONArray;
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
 * 100% offline face detection (MediaPipe BlazeFace Full-Range 192x192, 2304 anchors) +
 * eye-aligned face embedding (MobileFaceNet 112x112 -> 192D L2-normalized with flip-TTA).
 * Runs strictly on-device via LiteRT 1.0.1 with zero network access.
 */
final class ItemFootprintFaceEngine {
    static final String DETECTOR_ASSET = "models/blaze_face_full_range.tflite";
    static final String EMBEDDER_ASSET = "models/mobilefacenet.tflite";
    private static final int DET_SIZE = 192;
    private static final int EMB_SIZE = 112;
    private static final int MAX_FACES_PER_PHOTO = 8;
    private static final float DET_SCORE_THRESHOLD = 0.62f;
    private static final float DET_NMS_IOU = 0.30f;

    private final Context context;
    private final Object lock = new Object();
    private final float[][] anchors = ItemFootprintMath.generateBlazeFace2304Anchors();

    private Interpreter detector;
    private Interpreter embedder;
    private ByteBuffer detInput;
    private int[] detPixels;
    private ByteBuffer embInput;
    private int[] embPixels;
    private int embeddingDim = 192;
    private boolean initialized;
    private String unavailableReason;
    private String detectorVersion = "mediapipe-blaze_face_full_range-float16";
    private String embedderVersion = "mobilefacenet-112x112-192d";

    static final class DetectedFace {
        final ItemFootprintMath.Box box;
        final float confidence;
        final float[][] keypoints; // 6 x [x, y] normalized [0, 1]
        final float[] embedding;   // L2-normalized 192D vector

        DetectedFace(ItemFootprintMath.Box box, float confidence, float[][] keypoints, float[] embedding) {
            this.box = box;
            this.confidence = confidence;
            this.keypoints = keypoints;
            this.embedding = embedding;
        }

        String keypointsJson() {
            JSONArray arr = new JSONArray();
            if (keypoints != null) {
                for (float[] kp : keypoints) {
                    JSONArray pt = new JSONArray();
                    try {
                        pt.put(round4(kp[0]));
                        pt.put(round4(kp[1]));
                    } catch (Exception ignored) { }
                    arr.put(pt);
                }
            }
            return arr.toString();
        }
    }

    static final class FaceScanResult {
        final List<DetectedFace> faces;
        final long inferenceMs;

        FaceScanResult(List<DetectedFace> faces, long inferenceMs) {
            this.faces = faces;
            this.inferenceMs = inferenceMs;
        }
    }

    private static final class RawFace {
        final float score;
        final ItemFootprintMath.Box box;
        final float[][] keypoints;

        RawFace(float score, ItemFootprintMath.Box box, float[][] keypoints) {
            this.score = score;
            this.box = box;
            this.keypoints = keypoints;
        }
    }

    ItemFootprintFaceEngine(Context context) {
        this.context = context.getApplicationContext();
    }

    void ensureLoaded() {
        synchronized (lock) {
            if (initialized) return;
            initialized = true;
            loadManifestLocked();
            try {
                ByteBuffer detBuf = ItemFootprintEmbedder.loadAssetBuffer(context.getAssets(), DETECTOR_ASSET);
                ByteBuffer embBuf = ItemFootprintEmbedder.loadAssetBuffer(context.getAssets(), EMBEDDER_ASSET);
                Interpreter.Options opts = new Interpreter.Options();
                opts.setNumThreads(4);
                opts.setUseXNNPACK(true);
                Interpreter det = new Interpreter(detBuf, opts);
                Interpreter emb = new Interpreter(embBuf, opts);
                int[] outShape = emb.getOutputTensor(0).shape();
                int dim = 1;
                if (outShape != null) {
                    for (int s : outShape) dim *= Math.max(1, s);
                }
                if (dim <= 0) {
                    det.close();
                    emb.close();
                    unavailableReason = "人脸特征模型输出维度无效";
                    return;
                }
                detector = det;
                embedder = emb;
                embeddingDim = dim;
                detInput = ByteBuffer.allocateDirect(DET_SIZE * DET_SIZE * 3 * 4).order(ByteOrder.nativeOrder());
                detPixels = new int[DET_SIZE * DET_SIZE];
                embInput = ByteBuffer.allocateDirect(EMB_SIZE * EMB_SIZE * 3 * 4).order(ByteOrder.nativeOrder());
                embPixels = new int[EMB_SIZE * EMB_SIZE];
                unavailableReason = null;
            } catch (Throwable error) {
                closeInternalLocked();
                unavailableReason = "离线人脸模型加载失败："
                        + (error.getMessage() != null ? error.getMessage() : error.getClass().getSimpleName());
            }
        }
    }

    boolean isAvailable() {
        ensureLoaded();
        synchronized (lock) {
            return detector != null && embedder != null && unavailableReason == null;
        }
    }

    String unavailableReason() {
        ensureLoaded();
        synchronized (lock) {
            return unavailableReason;
        }
    }

    int embeddingDim() {
        ensureLoaded();
        synchronized (lock) {
            return embeddingDim;
        }
    }

    JSONObject metadataJson() throws Exception {
        ensureLoaded();
        synchronized (lock) {
            return new JSONObject()
                    .put("available", detector != null && embedder != null && unavailableReason == null)
                    .put("unavailableReason", unavailableReason == null ? JSONObject.NULL : unavailableReason)
                    .put("detectorVersion", detectorVersion)
                    .put("embedderVersion", embedderVersion)
                    .put("embeddingDim", embeddingDim);
        }
    }

    /** Detects faces and computes eye-aligned flip-TTA 192D L2 embeddings on an upright bitmap. */
    FaceScanResult detectAndEmbedFaces(Bitmap uprightBitmap) {
        ensureLoaded();
        synchronized (lock) {
            if (detector == null || embedder == null || unavailableReason != null) {
                throw new IllegalStateException(unavailableReason != null ? unavailableReason : "离线人脸模型不可用");
            }
            if (uprightBitmap == null || uprightBitmap.isRecycled()) {
                return new FaceScanResult(Collections.<DetectedFace>emptyList(), 1L);
            }
            long startNs = SystemClock.elapsedRealtimeNanos();
            int imgW = uprightBitmap.getWidth();
            int imgH = uprightBitmap.getHeight();
            if (imgW < 24 || imgH < 24) {
                return new FaceScanResult(Collections.<DetectedFace>emptyList(), 1L);
            }

            // Stage 1: BlazeFace Full-Range 192x192 letterboxed input normalized to [-1, 1].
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

            float[][][] rawBoxes = new float[1][anchors.length][16];
            float[][][] rawScores = new float[1][anchors.length][1];
            Map<Integer, Object> outputs = new HashMap<Integer, Object>();
            outputs.put(0, rawBoxes);
            outputs.put(1, rawScores);
            detector.runForMultipleInputsOutputs(new Object[]{detInput}, outputs);

            float padX = (float) lb.contentLeft / DET_SIZE;
            float padY = (float) lb.contentTop / DET_SIZE;
            float scaleX = (float) lb.contentWidth / DET_SIZE;
            float scaleY = (float) lb.contentHeight / DET_SIZE;

            List<RawFace> candidates = new ArrayList<RawFace>();
            for (int i = 0; i < anchors.length; i++) {
                float score = ItemFootprintMath.sigmoid(rawScores[0][i][0]);
                if (score < DET_SCORE_THRESHOLD) continue;
                float ax = anchors[i][0];
                float ay = anchors[i][1];
                float cx = (rawBoxes[0][i][0] / DET_SIZE + ax - padX) / scaleX;
                float cy = (rawBoxes[0][i][1] / DET_SIZE + ay - padY) / scaleY;
                float bw = (rawBoxes[0][i][2] / DET_SIZE) / scaleX;
                float bh = (rawBoxes[0][i][3] / DET_SIZE) / scaleY;
                if (bw < 0.025f || bh < 0.025f) continue;
                float pxW = bw * imgW;
                float pxH = bh * imgH;
                if (pxW < 22f || pxH < 22f) continue;
                float aspect = pxW / Math.max(1f, pxH);
                if (aspect < 0.45f || aspect > 2.2f) continue;

                float left = ItemFootprintMath.clamp01(cx - bw * 0.5f);
                float top = ItemFootprintMath.clamp01(cy - bh * 0.5f);
                float right = ItemFootprintMath.clamp01(cx + bw * 0.5f);
                float bottom = ItemFootprintMath.clamp01(cy + bh * 0.5f);
                if (right - left < 0.02f || bottom - top < 0.02f) continue;

                float[][] kps = new float[6][2];
                for (int k = 0; k < 6; k++) {
                    kps[k][0] = ItemFootprintMath.clamp01((rawBoxes[0][i][4 + k * 2] / DET_SIZE + ax - padX) / scaleX);
                    kps[k][1] = ItemFootprintMath.clamp01((rawBoxes[0][i][5 + k * 2] / DET_SIZE + ay - padY) / scaleY);
                }
                // Sanity check: eyes & nose should stay reasonably near the face box
                float eyeDist = (float) Math.hypot((kps[1][0] - kps[0][0]) * imgW, (kps[1][1] - kps[0][1]) * imgH);
                if (eyeDist < pxW * 0.14f || eyeDist > pxW * 0.95f) continue;

                candidates.add(new RawFace(score, new ItemFootprintMath.Box(left, top, right, bottom), kps));
            }

            List<RawFace> kept = weightedNms(candidates, DET_NMS_IOU, MAX_FACES_PER_PHOTO);
            List<DetectedFace> result = new ArrayList<DetectedFace>(kept.size());
            for (RawFace rf : kept) {
                float[] emb = embedAlignedFaceLocked(uprightBitmap, imgW, imgH, rf);
                if (emb != null) {
                    result.add(new DetectedFace(rf.box, rf.score, rf.keypoints, emb));
                }
            }
            long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);
            return new FaceScanResult(result, elapsedMs);
        }
    }

    /** Eye-aligned 112x112 face crop + flip-TTA MobileFaceNet embedding. */
    private float[] embedAlignedFaceLocked(Bitmap uprightBitmap, int imgW, int imgH, RawFace rf) {
        float boxCx = (rf.box.left + rf.box.right) * 0.5f * imgW;
        float boxCy = (rf.box.top + rf.box.bottom) * 0.5f * imgH;
        float boxSize = Math.max(rf.box.width() * imgW, rf.box.height() * imgH) * 1.18f;
        if (boxSize < 16f) return null;

        // BlazeFace kp0 = right eye (viewer left), kp1 = left eye (viewer right)
        float reX = rf.keypoints[0][0] * imgW;
        float reY = rf.keypoints[0][1] * imgH;
        float leX = rf.keypoints[1][0] * imgW;
        float leY = rf.keypoints[1][1] * imgH;
        float rotDeg = 0f;
        if (leX > reX + 2f) {
            double angle = Math.toDegrees(Math.atan2(leY - reY, leX - reX));
            if (Math.abs(angle) <= 42.0) {
                rotDeg = (float) angle;
            }
        }

        Matrix m = new Matrix();
        m.postTranslate(-boxCx, -boxCy);
        if (Math.abs(rotDeg) > 1.0f) {
            m.postRotate(-rotDeg);
        }
        float scale = EMB_SIZE / boxSize;
        m.postScale(scale, scale);
        m.postTranslate(EMB_SIZE * 0.5f, EMB_SIZE * 0.5f);

        Bitmap aligned = Bitmap.createBitmap(EMB_SIZE, EMB_SIZE, Bitmap.Config.ARGB_8888);
        try {
            Canvas c = new Canvas(aligned);
            c.drawColor(Color.rgb(128, 128, 128));
            Paint p = new Paint(Paint.FILTER_BITMAP_FLAG);
            c.drawBitmap(uprightBitmap, m, p);
            aligned.getPixels(embPixels, 0, EMB_SIZE, 0, 0, EMB_SIZE, EMB_SIZE);
        } finally {
            aligned.recycle();
        }

        float[] v1 = runMobileFaceNetLocked(false);
        float[] v2 = runMobileFaceNetLocked(true);
        float[] avg = new float[embeddingDim];
        for (int i = 0; i < embeddingDim; i++) {
            avg[i] = v1[i] + v2[i];
        }
        try {
            return ItemFootprintMath.l2Normalize(avg);
        } catch (IllegalArgumentException bad) {
            return null;
        }
    }

    private float[] runMobileFaceNetLocked(boolean flipHorizontal) {
        embInput.rewind();
        if (!flipHorizontal) {
            for (int i = 0; i < embPixels.length; i++) {
                int argb = embPixels[i];
                embInput.putFloat((((argb >>> 16) & 0xFF) - 128.0f) / 128.0f);
                embInput.putFloat((((argb >>> 8) & 0xFF) - 128.0f) / 128.0f);
                embInput.putFloat(((argb & 0xFF) - 128.0f) / 128.0f);
            }
        } else {
            for (int y = 0; y < EMB_SIZE; y++) {
                int row = y * EMB_SIZE;
                for (int x = EMB_SIZE - 1; x >= 0; x--) {
                    int argb = embPixels[row + x];
                    embInput.putFloat((((argb >>> 16) & 0xFF) - 128.0f) / 128.0f);
                    embInput.putFloat((((argb >>> 8) & 0xFF) - 128.0f) / 128.0f);
                    embInput.putFloat(((argb & 0xFF) - 128.0f) / 128.0f);
                }
            }
        }
        embInput.rewind();
        float[][] out = new float[1][embeddingDim];
        embedder.run(embInput, out);
        return ItemFootprintMath.l2Normalize(out[0]);
    }

    /** Renders a clean padded square face avatar bitmap suitable for circular person cards. */
    static Bitmap renderFaceAvatar(Bitmap uprightBitmap, ItemFootprintMath.Box faceBox, int sizePx) {
        int imgW = uprightBitmap.getWidth();
        int imgH = uprightBitmap.getHeight();
        float cx = (faceBox.left + faceBox.right) * 0.5f * imgW;
        float cy = (faceBox.top + faceBox.bottom) * 0.5f * imgH;
        float side = Math.max(faceBox.width() * imgW, faceBox.height() * imgH) * 1.65f;
        side = Math.max(40f, Math.min(Math.min(imgW, imgH), side));
        float half = side * 0.5f;
        float left = Math.max(0f, Math.min(imgW - side, cx - half));
        float top = Math.max(0f, Math.min(imgH - side, cy - half * 1.08f));
        Rect src = new Rect(
                Math.round(left),
                Math.round(top),
                Math.min(imgW, Math.round(left + side)),
                Math.min(imgH, Math.round(top + side)));
        Bitmap avatar = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(avatar);
        canvas.drawColor(Color.rgb(240, 236, 229));
        canvas.drawBitmap(uprightBitmap, src, new Rect(0, 0, sizePx, sizePx), new Paint(Paint.FILTER_BITMAP_FLAG));
        return avatar;
    }

    private static List<RawFace> weightedNms(List<RawFace> list, float iouThreshold, int maxK) {
        if (list.isEmpty()) return Collections.emptyList();
        Collections.sort(list, new Comparator<RawFace>() {
            @Override public int compare(RawFace a, RawFace b) {
                return Float.compare(b.score, a.score);
            }
        });
        boolean[] used = new boolean[list.size()];
        List<RawFace> kept = new ArrayList<RawFace>(maxK);
        for (int i = 0; i < list.size() && kept.size() < maxK; i++) {
            if (used[i]) continue;
            RawFace seed = list.get(i);
            used[i] = true;
            float wSum = seed.score;
            float l = seed.box.left * wSum;
            float t = seed.box.top * wSum;
            float r = seed.box.right * wSum;
            float b = seed.box.bottom * wSum;
            float[][] kps = new float[6][2];
            for (int k = 0; k < 6; k++) {
                kps[k][0] = seed.keypoints[k][0] * wSum;
                kps[k][1] = seed.keypoints[k][1] * wSum;
            }
            for (int j = i + 1; j < list.size(); j++) {
                if (used[j]) continue;
                RawFace other = list.get(j);
                if (ItemFootprintMath.boxIoU(seed.box, other.box) > iouThreshold) {
                    used[j] = true;
                    float w = other.score;
                    wSum += w;
                    l += other.box.left * w;
                    t += other.box.top * w;
                    r += other.box.right * w;
                    b += other.box.bottom * w;
                    for (int k = 0; k < 6; k++) {
                        kps[k][0] += other.keypoints[k][0] * w;
                        kps[k][1] += other.keypoints[k][1] * w;
                    }
                }
            }
            for (int k = 0; k < 6; k++) {
                kps[k][0] /= wSum;
                kps[k][1] /= wSum;
            }
            kept.add(new RawFace(seed.score,
                    new ItemFootprintMath.Box(
                            ItemFootprintMath.clamp01(l / wSum),
                            ItemFootprintMath.clamp01(t / wSum),
                            ItemFootprintMath.clamp01(r / wSum),
                            ItemFootprintMath.clamp01(b / wSum)),
                    kps));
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
            JSONObject face = root.optJSONObject("face");
            if (face != null) {
                detectorVersion = face.optString("detectorVersion", detectorVersion);
                embedderVersion = face.optString("embedderVersion", embedderVersion);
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
        if (embedder != null) {
            try { embedder.close(); } catch (RuntimeException ignored) { }
            embedder = null;
        }
    }

    private static double round4(float v) {
        return Math.round(v * 10000.0) / 10000.0;
    }
}
