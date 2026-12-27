package cn.shiguang.album;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Pure Java math, coordinate, histogram, pose-torso geometry, and similarity scoring core
 * for the Item Footprint PoC. Intentionally free of Android framework imports so it can be
 * verified directly on the host JVM with JDK 17.
 */
final class ItemFootprintMath {
    static final float MIN_BOX_EDGE = 0.02f;
    static final float DEFAULT_EXPAND_RATIO = 0.05f;
    static final float DEFAULT_VISUAL_WEIGHT = 0.85f;
    static final float DEFAULT_COLOR_WEIGHT = 0.15f;
    static final int HISTOGRAM_BINS = 64; // 48 chromatic (12H x 2S x 2V) + 16 grayscale (low-S)
    static final int NEUTRAL_GRAY = 128;

    private ItemFootprintMath() {}

    static final class Box {
        final float left;
        final float top;
        final float right;
        final float bottom;

        Box(float left, float top, float right, float bottom) {
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
        }

        float width() { return Math.max(0f, right - left); }
        float height() { return Math.max(0f, bottom - top); }
        float area() { return width() * height(); }
        boolean contains(float x, float y) {
            return x >= left && x <= right && y >= top && y <= bottom;
        }
    }

    static final class PixelRect {
        final int left;
        final int top;
        final int right;
        final int bottom;

        PixelRect(int left, int top, int right, int bottom) {
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
        }

        int width() { return Math.max(0, right - left); }
        int height() { return Math.max(0, bottom - top); }
    }

    static final class LetterboxLayout {
        final int targetSize;
        final int contentLeft;
        final int contentTop;
        final int contentWidth;
        final int contentHeight;

        LetterboxLayout(int targetSize, int contentLeft, int contentTop, int contentWidth, int contentHeight) {
            this.targetSize = targetSize;
            this.contentLeft = contentLeft;
            this.contentTop = contentTop;
            this.contentWidth = contentWidth;
            this.contentHeight = contentHeight;
        }

        int contentRight() { return contentLeft + contentWidth; }
        int contentBottom() { return contentTop + contentHeight; }
    }

    static final class Landmark {
        final float x;
        final float y;
        final float visibility;
        final float presence;

        Landmark(float x, float y, float visibility, float presence) {
            this.x = x;
            this.y = y;
            this.visibility = visibility;
            this.presence = presence;
        }
    }

    static final class TorsoCandidate {
        final Box box;
        final String quality; // "ok", "low_confidence", "needs_review"
        final float confidence;
        final String note;

        TorsoCandidate(Box box, String quality, float confidence, String note) {
            this.box = box;
            this.quality = quality;
            this.confidence = confidence;
            this.note = note;
        }
    }

    static float clamp01(float v) {
        if (Float.isNaN(v) || Float.isInfinite(v)) return 0f;
        return v < 0f ? 0f : Math.min(1f, v);
    }

    static double clamp01(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return 0d;
        return v < 0d ? 0d : Math.min(1d, v);
    }

    static float sigmoid(float logit) {
        float clamped = Math.max(-80f, Math.min(80f, logit));
        return (float) (1.0 / (1.0 + Math.exp(-clamped)));
    }

    static Box normalizeBox(float left, float top, float right, float bottom, float minEdge) {
        float l = clamp01(Math.min(left, right));
        float r = clamp01(Math.max(left, right));
        float t = clamp01(Math.min(top, bottom));
        float b = clamp01(Math.max(top, bottom));
        if (r - l < minEdge) {
            float mid = (l + r) * 0.5f;
            l = clamp01(mid - minEdge * 0.5f);
            r = clamp01(l + minEdge);
            if (r - l < minEdge) l = clamp01(r - minEdge);
        }
        if (b - t < minEdge) {
            float mid = (t + b) * 0.5f;
            t = clamp01(mid - minEdge * 0.5f);
            b = clamp01(t + minEdge);
            if (b - t < minEdge) t = clamp01(b - minEdge);
        }
        return new Box(l, t, r, b);
    }

    static Box expandBox(Box box, float ratio) {
        if (box == null) throw new IllegalArgumentException("box is null");
        float padX = box.width() * ratio;
        float padY = box.height() * ratio;
        return new Box(
                clamp01(box.left - padX),
                clamp01(box.top - padY),
                clamp01(box.right + padX),
                clamp01(box.bottom + padY));
    }

    static PixelRect toPixelRect(Box box, int imageWidth, int imageHeight) {
        if (box == null || imageWidth <= 0 || imageHeight <= 0) {
            throw new IllegalArgumentException("Invalid box or image dimensions");
        }
        if (box.width() <= 1e-5f || box.height() <= 1e-5f) {
            throw new IllegalArgumentException("Empty crop box");
        }
        int left = Math.max(0, Math.min(imageWidth - 1, (int) Math.floor(box.left * imageWidth)));
        int top = Math.max(0, Math.min(imageHeight - 1, (int) Math.floor(box.top * imageHeight)));
        int right = Math.max(left + 1, Math.min(imageWidth, (int) Math.ceil(box.right * imageWidth)));
        int bottom = Math.max(top + 1, Math.min(imageHeight, (int) Math.ceil(box.bottom * imageHeight)));
        return new PixelRect(left, top, right, bottom);
    }

    static LetterboxLayout computeLetterbox(int srcWidth, int srcHeight, int targetSize) {
        if (srcWidth <= 0 || srcHeight <= 0 || targetSize <= 0) {
            throw new IllegalArgumentException("Invalid dimensions for letterbox");
        }
        double scale = Math.min((double) targetSize / srcWidth, (double) targetSize / srcHeight);
        int contentW = Math.max(1, Math.min(targetSize, (int) Math.round(srcWidth * scale)));
        int contentH = Math.max(1, Math.min(targetSize, (int) Math.round(srcHeight * scale)));
        int left = (targetSize - contentW) / 2;
        int top = (targetSize - contentH) / 2;
        return new LetterboxLayout(targetSize, left, top, contentW, contentH);
    }

    /** Inverse transform screen coordinate into normalized [0, 1] image coordinate. */
    static float[] screenPointToNormalized(
            float screenX, float screenY,
            float containerW, float containerH,
            float imageW, float imageH,
            float scale, float panX, float panY) {
        if (containerW <= 0f || containerH <= 0f || imageW <= 0f || imageH <= 0f || scale <= 0f) {
            return new float[] { 0f, 0f };
        }
        float fit = Math.min(containerW / imageW, containerH / imageH);
        float fitW = imageW * fit;
        float fitH = imageH * fit;
        float letterX = (containerW - fitW) * 0.5f;
        float letterY = (containerH - fitH) * 0.5f;
        float cx = containerW * 0.5f;
        float cy = containerH * 0.5f;
        float baseX = cx + (screenX - cx - panX) / scale;
        float baseY = cy + (screenY - cy - panY) / scale;
        return new float[] {
                clamp01((baseX - letterX) / fitW),
                clamp01((baseY - letterY) / fitH)
        };
    }

    static float[] l2Normalize(float[] raw) {
        if (raw == null || raw.length == 0) {
            throw new IllegalArgumentException("Empty feature vector");
        }
        double sumSq = 0d;
        for (int i = 0; i < raw.length; i++) {
            float v = raw[i];
            if (Float.isNaN(v) || Float.isInfinite(v)) {
                throw new IllegalArgumentException("Feature vector contains NaN or Infinity at " + i);
            }
            sumSq += (double) v * (double) v;
        }
        double norm = Math.sqrt(sumSq);
        if (Double.isNaN(norm) || Double.isInfinite(norm) || norm <= 1e-12d) {
            throw new IllegalArgumentException("Feature vector has zero norm");
        }
        float[] out = new float[raw.length];
        for (int i = 0; i < raw.length; i++) {
            out[i] = (float) (raw[i] / norm);
        }
        return out;
    }

    static byte[] floatsToLittleEndianBytes(float[] values) {
        ByteBuffer buf = ByteBuffer.allocate(values.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        for (float v : values) buf.putFloat(v);
        return buf.array();
    }

    static float[] littleEndianBytesToFloats(byte[] bytes) {
        if (bytes == null || (bytes.length % 4) != 0) {
            throw new IllegalArgumentException("Invalid Float32 blob length");
        }
        int count = bytes.length / 4;
        float[] out = new float[count];
        ByteBuffer buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < count; i++) out[i] = buf.getFloat();
        return out;
    }

    static float dotProduct(float[] a, int aOffset, float[] b, int bOffset, int dim) {
        double sum = 0d;
        for (int i = 0; i < dim; i++) {
            sum += (double) a[aOffset + i] * (double) b[bOffset + i];
        }
        return (float) sum;
    }

    static float visualSimilarity(float dot) {
        return clamp01((dot + 1f) * 0.5f);
    }

    /**
     * Computes a 64-bin normalized HSV+grayscale histogram strictly over pixels inside the content rect
     * (excluding neutral-gray letterbox borders). Low-saturation pixels (S < 0.16) retain luminance
     * information in bins 48..63.
     */
    static float[] computeHsvHistogramFromArgb(int[] pixels, int stride, int left, int top, int right, int bottom) {
        float[] hist = new float[HISTOGRAM_BINS];
        if (pixels == null || stride <= 0 || right <= left || bottom <= top) return hist;
        int count = 0;
        for (int y = top; y < bottom; y++) {
            int row = y * stride;
            for (int x = left; x < right; x++) {
                int argb = pixels[row + x];
                int r = (argb >>> 16) & 0xFF;
                int g = (argb >>> 8) & 0xFF;
                int b = argb & 0xFF;
                int max = Math.max(r, Math.max(g, b));
                int min = Math.min(r, Math.min(g, b));
                float v = max / 255f;
                float delta = (max - min) / 255f;
                float s = max == 0 ? 0f : delta / v;
                if (s < 0.16f) {
                    int gBin = Math.min(15, (int) (v * 16f));
                    hist[48 + gBin] += 1f;
                } else {
                    float h;
                    if (max == r) {
                        h = 60f * (((g - b) / 255f) / delta);
                        if (h < 0f) h += 360f;
                    } else if (max == g) {
                        h = 60f * (((b - r) / 255f) / delta + 2f);
                    } else {
                        h = 60f * (((r - g) / 255f) / delta + 4f);
                    }
                    int hBin = Math.min(11, Math.max(0, (int) (h / 30f)));
                    int sBin = s < 0.50f ? 0 : 1;
                    int vBin = v < 0.50f ? 0 : 1;
                    hist[hBin * 4 + sBin * 2 + vBin] += 1f;
                }
                count++;
            }
        }
        if (count > 0) {
            float inv = 1f / count;
            for (int i = 0; i < hist.length; i++) hist[i] *= inv;
        }
        return hist;
    }

    static float histogramIntersection(float[] a, int aOffset, float[] b, int bOffset, int bins) {
        double sum = 0d;
        for (int i = 0; i < bins; i++) {
            float va = Math.max(0f, a[aOffset + i]);
            float vb = Math.max(0f, b[bOffset + i]);
            sum += Math.min(va, vb);
        }
        return clamp01((float) sum);
    }

    static float combinedScore(float visual, float color, boolean includeColor) {
        float safeV = clamp01(visual);
        if (!includeColor) return safeV;
        return clamp01(DEFAULT_VISUAL_WEIGHT * safeV + DEFAULT_COLOR_WEIGHT * clamp01(color));
    }

    static float boxIoU(Box a, Box b) {
        float interL = Math.max(a.left, b.left);
        float interT = Math.max(a.top, b.top);
        float interR = Math.min(a.right, b.right);
        float interB = Math.min(a.bottom, b.bottom);
        float interW = Math.max(0f, interR - interL);
        float interH = Math.max(0f, interB - interT);
        float inter = interW * interH;
        float union = a.area() + b.area() - inter;
        return union <= 1e-7f ? 0f : inter / union;
    }

    /**
     * Generates an upper-body torso bounding box from MediaPipe 33-keypoint pose landmarks:
     * 0 = nose, 11 = left_shoulder, 12 = right_shoulder, 23 = left_hip, 24 = right_hip.
     * Enforces strict visibility AND presence + anatomical head-above-shoulders / shoulder-above-hips
     * checks so illustrations, trees, aquariums, and bottles are rejected.
     */
    static TorsoCandidate torsoFromLandmarks(Landmark[] landmarks, float posePresence) {
        if (landmarks == null || landmarks.length < 25 || posePresence < 0.62f) return null;
        Landmark nose = landmarks[0];
        Landmark ls = landmarks[11];
        Landmark rs = landmarks[12];
        Landmark lh = landmarks[23];
        Landmark rh = landmarks[24];
        if (!isReliable(ls, 0.58f) || !isReliable(rs, 0.58f)) {
            return null;
        }
        float shoulderW = (float) Math.hypot(ls.x - rs.x, ls.y - rs.y);
        if (shoulderW < 0.055f || shoulderW > 0.92f) {
            return null;
        }
        // Require shoulders not absurdly tilted (> 50 deg) and at least one facial landmark above shoulders
        float shoulderTilt = Math.abs(ls.y - rs.y) / Math.max(1e-4f, Math.abs(ls.x - rs.x));
        if (shoulderTilt > 1.25f) return null;

        boolean hasHead = isReliable(nose, 0.50f)
                || (landmarks.length > 8 && (isReliable(landmarks[2], 0.50f) || isReliable(landmarks[5], 0.50f)));
        float minShoulderX = Math.min(ls.x, rs.x);
        float maxShoulderX = Math.max(ls.x, rs.x);
        float minShoulderY = Math.min(ls.y, rs.y);
        float maxShoulderY = Math.max(ls.y, rs.y);
        float avgShoulderY = (ls.y + rs.y) * 0.5f;
        if (hasHead && isReliable(nose, 0.50f)) {
            // Nose must be above shoulders (within normal upright range)
            if (nose.y > maxShoulderY + shoulderW * 0.15f) return null;
        }

        boolean leftHipOk = isReliable(lh, 0.50f) && lh.y > avgShoulderY + shoulderW * 0.25f;
        boolean rightHipOk = isReliable(rh, 0.50f) && rh.y > avgShoulderY + shoulderW * 0.25f;
        // If neither hips nor head are reliably visible, reject hallucinated pose
        if (!hasHead && !(leftHipOk && rightHipOk)) return null;

        float rawL, rawT, rawR, rawB;
        boolean halfBody = false;
        if (leftHipOk && rightHipOk) {
            rawL = Math.min(minShoulderX, Math.min(lh.x, rh.x));
            rawR = Math.max(maxShoulderX, Math.max(lh.x, rh.x));
            rawT = minShoulderY;
            rawB = Math.max(lh.y, rh.y);
            if (rawB - rawT < shoulderW * 0.45f) {
                halfBody = true;
                rawB = maxShoulderY + shoulderW * 1.15f;
            }
        } else if (leftHipOk || rightHipOk) {
            Landmark hip = leftHipOk ? lh : rh;
            rawL = Math.min(minShoulderX, hip.x);
            rawR = Math.max(maxShoulderX, hip.x);
            rawT = minShoulderY;
            rawB = Math.max(hip.y, maxShoulderY + shoulderW * 0.95f);
            halfBody = true;
        } else {
            // Half-body portrait: shoulders visible near bottom of frame; reject face-only close-ups
            if (minShoulderY > 0.90f) return null;
            halfBody = true;
            rawL = minShoulderX;
            rawR = maxShoulderX;
            rawT = minShoulderY;
            rawB = maxShoulderY + shoulderW * 1.15f;
        }

        float torsoH = Math.max(0.04f, rawB - rawT);
        float expandX = shoulderW * 0.15f;
        float expandTop = torsoH * 0.10f;
        float expandBottom = torsoH * 0.05f;
        Box box = new Box(
                clamp01(rawL - expandX),
                clamp01(rawT - expandTop),
                clamp01(rawR + expandX),
                clamp01(rawB + expandBottom));

        if (box.width() < 0.06f || box.height() < 0.06f) {
            return null;
        }
        float conf = Math.min(posePresence, Math.min(ls.visibility, rs.visibility));
        if (halfBody) {
            return new TorsoCandidate(box, "low_confidence", conf * 0.80f, "半身照按肩宽估算");
        }
        return new TorsoCandidate(box, "ok", conf, "自动躯干检测");
    }

    private static boolean isReliable(Landmark lm, float minScore) {
        if (lm == null) return false;
        if (Float.isNaN(lm.x) || Float.isNaN(lm.y)) return false;
        if (lm.x < -0.05f || lm.x > 1.05f || lm.y < -0.05f || lm.y > 1.05f) return false;
        return lm.visibility >= minScore && lm.presence >= minScore;
    }

    /** Flag heavy overlap (> 0.65 IoU) between multiple detected torsos in a group photo. */
    static List<TorsoCandidate> markOverlappingTorsos(List<TorsoCandidate> raw) {
        if (raw == null || raw.size() <= 1) return raw == null ? Collections.<TorsoCandidate>emptyList() : raw;
        List<TorsoCandidate> out = new ArrayList<TorsoCandidate>(raw.size());
        for (int i = 0; i < raw.size(); i++) {
            TorsoCandidate c = raw.get(i);
            boolean heavyOverlap = false;
            for (int j = 0; j < raw.size(); j++) {
                if (i == j) continue;
                if (boxIoU(c.box, raw.get(j).box) > 0.65f) {
                    heavyOverlap = true;
                    break;
                }
            }
            if (heavyOverlap && "ok".equals(c.quality)) {
                out.add(new TorsoCandidate(c.box, "needs_review", c.confidence, "多人躯干重叠严重"));
            } else {
                out.add(c);
            }
        }
        return out;
    }

    /** Exact BlazePose 224x224 SSD 2254 anchors (strides [8, 16, 32, 32, 32], 2 anchors per cell). */
    static float[][] generateBlazePose2254Anchors() {
        int[] strides = new int[] { 8, 16, 32, 32, 32 };
        int inputSize = 224;
        List<float[]> anchors = new ArrayList<float[]>(2254);
        int layer = 0;
        while (layer < strides.length) {
            int sameStrideCount = 0;
            while (layer + sameStrideCount < strides.length && strides[layer + sameStrideCount] == strides[layer]) {
                sameStrideCount++;
            }
            int stride = strides[layer];
            int grid = (int) Math.ceil((double) inputSize / stride);
            int anchorsPerCell = sameStrideCount * 2;
            for (int y = 0; y < grid; y++) {
                float yCenter = (y + 0.5f) / grid;
                for (int x = 0; x < grid; x++) {
                    float xCenter = (x + 0.5f) / grid;
                    for (int k = 0; k < anchorsPerCell; k++) {
                        anchors.add(new float[] { xCenter, yCenter });
                    }
                }
            }
            layer += sameStrideCount;
        }
        return anchors.toArray(new float[anchors.size()][]);
    }

    /**
     * Exact BlazeFace Full-Range 192x192 SSD 2304 anchors:
     * num_layers=1, stride=4 -> 48x48 grid, 1 anchor per cell (interpolated_scale_aspect_ratio=0.0).
     */
    static float[][] generateBlazeFace2304Anchors() {
        int grid = 48; // 192 / 4
        float[][] anchors = new float[grid * grid][2];
        int idx = 0;
        for (int y = 0; y < grid; y++) {
            float cy = (y + 0.5f) / grid;
            for (int x = 0; x < grid; x++) {
                anchors[idx][0] = (x + 0.5f) / grid;
                anchors[idx][1] = cy;
                idx++;
            }
        }
        return anchors;
    }

    static final class FaceSample {
        final String faceId;
        final String photoId;
        final float[] embedding; // L2-normalized
        final float confidence;
        final String manualClusterId; // non-null if manually locked to a cluster

        FaceSample(String faceId, String photoId, float[] embedding, float confidence, String manualClusterId) {
            this.faceId = faceId;
            this.photoId = photoId;
            this.embedding = embedding;
            this.confidence = confidence;
            this.manualClusterId = manualClusterId;
        }
    }

    static final class FaceClusterResult {
        final String clusterId;
        final List<String> faceIds;
        final float[] centroid;
        final boolean manualSeed;

        FaceClusterResult(String clusterId, List<String> faceIds, float[] centroid, boolean manualSeed) {
            this.clusterId = clusterId;
            this.faceIds = faceIds;
            this.centroid = centroid;
            this.manualSeed = manualSeed;
        }
    }

    private static final class MutableFaceCluster {
        final String clusterId;
        final List<String> faceIds = new ArrayList<String>();
        final Set<String> photoIds = new HashSet<String>();
        final float[] sum;
        float[] centroid;
        final boolean manualSeed;

        MutableFaceCluster(String clusterId, int dim, boolean manualSeed) {
            this.clusterId = clusterId;
            this.sum = new float[dim];
            this.centroid = new float[dim];
            this.manualSeed = manualSeed;
        }

        void add(FaceSample s) {
            faceIds.add(s.faceId);
            photoIds.add(s.photoId);
            for (int i = 0; i < sum.length; i++) sum[i] += s.embedding[i];
            recomputeCentroid();
        }

        void absorb(MutableFaceCluster other) {
            faceIds.addAll(other.faceIds);
            photoIds.addAll(other.photoIds);
            for (int i = 0; i < sum.length; i++) sum[i] += other.sum[i];
            recomputeCentroid();
        }

        void recomputeCentroid() {
            double normSq = 0d;
            for (int i = 0; i < sum.length; i++) normSq += (double) sum[i] * (double) sum[i];
            double norm = Math.sqrt(normSq);
            if (norm <= 1e-12d) return;
            for (int i = 0; i < sum.length; i++) centroid[i] = (float) (sum[i] / norm);
        }
    }

    /**
     * Offline centroid-verified face clustering:
     * - Preserves manually assigned / named clusters as fixed seeds.
     * - Enforces same-photo mutual exclusion (two faces in one photo are never the same person).
     * - Merges compatible auto clusters whose centroids exceed mergeThreshold.
     */
    static List<FaceClusterResult> clusterFaceSamples(
            List<FaceSample> samples,
            float assignThreshold,
            float mergeThreshold) {
        if (samples == null || samples.isEmpty()) return Collections.emptyList();
        int dim = 0;
        List<FaceSample> valid = new ArrayList<FaceSample>(samples.size());
        for (FaceSample s : samples) {
            if (s == null || s.embedding == null || s.embedding.length == 0) continue;
            if (dim == 0) dim = s.embedding.length;
            if (s.embedding.length != dim) continue;
            valid.add(s);
        }
        if (valid.isEmpty() || dim == 0) return Collections.emptyList();

        Map<String, MutableFaceCluster> manualMap = new LinkedHashMap<String, MutableFaceCluster>();
        List<FaceSample> autoSamples = new ArrayList<FaceSample>();
        for (FaceSample s : valid) {
            if (s.manualClusterId != null && !s.manualClusterId.isEmpty()) {
                MutableFaceCluster c = manualMap.get(s.manualClusterId);
                if (c == null) {
                    c = new MutableFaceCluster(s.manualClusterId, dim, true);
                    manualMap.put(s.manualClusterId, c);
                }
                c.add(s);
            } else {
                autoSamples.add(s);
            }
        }

        Collections.sort(autoSamples, new Comparator<FaceSample>() {
            @Override public int compare(FaceSample a, FaceSample b) {
                int cmp = Float.compare(b.confidence, a.confidence);
                return cmp != 0 ? cmp : a.faceId.compareTo(b.faceId);
            }
        });

        List<MutableFaceCluster> clusters = new ArrayList<MutableFaceCluster>(manualMap.values());
        int seq = 1;
        for (FaceSample s : autoSamples) {
            MutableFaceCluster best = null;
            float bestSim = assignThreshold;
            for (MutableFaceCluster c : clusters) {
                if (c.photoIds.contains(s.photoId)) continue;
                float sim = dotProduct(s.embedding, 0, c.centroid, 0, dim);
                if (sim > bestSim) {
                    bestSim = sim;
                    best = c;
                }
            }
            if (best != null) {
                best.add(s);
            } else {
                MutableFaceCluster nc = new MutableFaceCluster("auto_" + (seq++), dim, false);
                nc.add(s);
                clusters.add(nc);
            }
        }

        boolean merged = true;
        int mergeGuard = 0;
        while (merged && mergeGuard++ < 4000) {
            merged = false;
            int bestI = -1;
            int bestJ = -1;
            float bestSim = mergeThreshold;
            int n = clusters.size();
            for (int i = 0; i < n; i++) {
                MutableFaceCluster a = clusters.get(i);
                for (int j = i + 1; j < n; j++) {
                    MutableFaceCluster b = clusters.get(j);
                    if (a.manualSeed && b.manualSeed) continue;
                    boolean overlap = false;
                    for (String pid : b.photoIds) {
                        if (a.photoIds.contains(pid)) {
                            overlap = true;
                            break;
                        }
                    }
                    if (overlap) continue;
                    float sim = dotProduct(a.centroid, 0, b.centroid, 0, dim);
                    if (sim > bestSim) {
                        bestSim = sim;
                        bestI = i;
                        bestJ = j;
                    }
                }
            }
            if (bestI >= 0 && bestJ >= 0) {
                MutableFaceCluster keep = clusters.get(bestI);
                MutableFaceCluster drop = clusters.get(bestJ);
                if (!keep.manualSeed && drop.manualSeed) {
                    keep = clusters.get(bestJ);
                    drop = clusters.get(bestI);
                    clusters.remove(bestI);
                } else {
                    clusters.remove(bestJ);
                }
                keep.absorb(drop);
                merged = true;
            }
        }

        Collections.sort(clusters, new Comparator<MutableFaceCluster>() {
            @Override public int compare(MutableFaceCluster a, MutableFaceCluster b) {
                int cmp = Integer.compare(b.faceIds.size(), a.faceIds.size());
                return cmp != 0 ? cmp : a.clusterId.compareTo(b.clusterId);
            }
        });

        List<FaceClusterResult> results = new ArrayList<FaceClusterResult>(clusters.size());
        for (MutableFaceCluster c : clusters) {
            results.add(new FaceClusterResult(c.clusterId, c.faceIds, c.centroid, c.manualSeed));
        }
        return results;
    }

    /** Softmax over 6 semantic classes: 0=bg, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=others. */
    static void softmax6(float[] logits, int offset, float[] outProbs) {
        float max = logits[offset];
        for (int c = 1; c < 6; c++) {
            if (logits[offset + c] > max) max = logits[offset + c];
        }
        float sum = 0f;
        for (int c = 0; c < 6; c++) {
            float e = (float) Math.exp(Math.max(-60f, Math.min(60f, logits[offset + c] - max)));
            outProbs[c] = e;
            sum += e;
        }
        float inv = sum > 1e-12f ? (1f / sum) : (1f / 6f);
        for (int c = 0; c < 6; c++) outProbs[c] *= inv;
    }

    /**
     * Retains only the connected component(s) of a binary mask that touch or lie closest to the
     * target anchor point (ax, ay) in [0..w-1, 0..h-1], preventing neighboring people's garments
     * in group photos from leaking into the cutout.
     */
    static byte[] keepTargetComponent(byte[] mask, int w, int h, int seedX, int seedY, int minPixels) {
        byte[] out = new byte[w * h];
        if (mask == null || mask.length < w * h || w <= 0 || h <= 0) return out;
        int sx = Math.max(0, Math.min(w - 1, seedX));
        int sy = Math.max(0, Math.min(h - 1, seedY));

        int[] labels = new int[w * h];
        int[] queue = new int[w * h];
        int bestLabel = 0;
        double bestScore = Double.MAX_VALUE;
        int bestSize = 0;
        int curLabel = 0;

        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int idx = y * w + x;
                if (mask[idx] == 0 || labels[idx] != 0) continue;
                curLabel++;
                int head = 0;
                int tail = 0;
                queue[tail++] = idx;
                labels[idx] = curLabel;
                int count = 0;
                double minDistSq = Double.MAX_VALUE;
                while (head < tail) {
                    int p = queue[head++];
                    int px = p % w;
                    int py = p / w;
                    count++;
                    double dsq = (double) (px - sx) * (px - sx) + (double) (py - sy) * (py - sy);
                    if (dsq < minDistSq) minDistSq = dsq;
                    if (px > 0 && mask[p - 1] != 0 && labels[p - 1] == 0) { labels[p - 1] = curLabel; queue[tail++] = p - 1; }
                    if (px + 1 < w && mask[p + 1] != 0 && labels[p + 1] == 0) { labels[p + 1] = curLabel; queue[tail++] = p + 1; }
                    if (py > 0 && mask[p - w] != 0 && labels[p - w] == 0) { labels[p - w] = curLabel; queue[tail++] = p - w; }
                    if (py + 1 < h && mask[p + w] != 0 && labels[p + w] == 0) { labels[p + w] = curLabel; queue[tail++] = p + w; }
                }
                if (count < minPixels) continue;
                // Prefer component touching the seed (minDistSq == 0) and larger size
                double score = Math.sqrt(minDistSq) - Math.min(20.0, Math.sqrt(count) * 0.25);
                if (score < bestScore) {
                    bestScore = score;
                    bestLabel = curLabel;
                    bestSize = count;
                }
            }
        }
        if (bestLabel == 0 || bestSize < minPixels) return out;
        for (int i = 0; i < w * h; i++) {
            if (labels[i] == bestLabel) out[i] = 1;
        }
        return out;
    }
}

