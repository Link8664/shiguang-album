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
     * 11 = left_shoulder, 12 = right_shoulder, 23 = left_hip, 24 = right_hip.
     * Rules per design doc Section 3.2:
     * - Full torso: expand left/right by 15% of shoulder width, top by 10% of torso height, bottom by 5%.
     * - Half-body (hips missing/unreliable): estimate downward 1.2x shoulder width, mark low_confidence.
     * - Unreliable shoulders or tiny box: return null (or needs_review).
     */
    static TorsoCandidate torsoFromLandmarks(Landmark[] landmarks, float posePresence) {
        if (landmarks == null || landmarks.length < 25 || posePresence < 0.45f) return null;
        Landmark ls = landmarks[11];
        Landmark rs = landmarks[12];
        Landmark lh = landmarks[23];
        Landmark rh = landmarks[24];
        if (!isReliable(ls, 0.45f) || !isReliable(rs, 0.45f)) {
            return null;
        }
        float shoulderW = (float) Math.hypot(ls.x - rs.x, ls.y - rs.y);
        if (shoulderW < 0.03f) {
            return null;
        }
        boolean leftHipOk = isReliable(lh, 0.40f);
        boolean rightHipOk = isReliable(rh, 0.40f);
        float minShoulderX = Math.min(ls.x, rs.x);
        float maxShoulderX = Math.max(ls.x, rs.x);
        float minShoulderY = Math.min(ls.y, rs.y);
        float maxShoulderY = Math.max(ls.y, rs.y);

        float rawL, rawT, rawR, rawB;
        boolean halfBody = false;
        if (leftHipOk && rightHipOk) {
            rawL = Math.min(minShoulderX, Math.min(lh.x, rh.x));
            rawR = Math.max(maxShoulderX, Math.max(lh.x, rh.x));
            rawT = Math.min(minShoulderY, Math.min(lh.y, rh.y));
            rawB = Math.max(maxShoulderY, Math.max(lh.y, rh.y));
            if (rawB - rawT < shoulderW * 0.35f) {
                halfBody = true;
                rawB = maxShoulderY + shoulderW * 1.2f;
            }
        } else if (leftHipOk || rightHipOk) {
            Landmark hip = leftHipOk ? lh : rh;
            rawL = Math.min(minShoulderX, hip.x);
            rawR = Math.max(maxShoulderX, hip.x);
            rawT = minShoulderY;
            rawB = Math.max(hip.y, maxShoulderY + shoulderW * 0.9f);
            halfBody = true;
        } else {
            // Half-body photo: estimate torso box downward ~1.2x shoulder width, flagged low_confidence.
            halfBody = true;
            rawL = minShoulderX;
            rawR = maxShoulderX;
            rawT = minShoulderY;
            rawB = maxShoulderY + shoulderW * 1.2f;
        }

        float torsoH = Math.max(0.03f, rawB - rawT);
        float expandX = shoulderW * 0.15f;
        float expandTop = torsoH * 0.10f;
        float expandBottom = torsoH * 0.05f;
        Box box = new Box(
                clamp01(rawL - expandX),
                clamp01(rawT - expandTop),
                clamp01(rawR + expandX),
                clamp01(rawB + expandBottom));

        if (box.width() < 0.045f || box.height() < 0.045f) {
            return new TorsoCandidate(box, "needs_review", posePresence, "检测框过小，请手工微调");
        }
        float conf = Math.min(posePresence, (ls.visibility + rs.visibility) * 0.5f);
        if (halfBody) {
            return new TorsoCandidate(box, "low_confidence", conf * 0.75f, "半身照按肩宽估算，确认前不计入足迹");
        }
        return new TorsoCandidate(box, "ok", conf, "自动躯干检测");
    }

    private static boolean isReliable(Landmark lm, float minScore) {
        if (lm == null) return false;
        if (Float.isNaN(lm.x) || Float.isNaN(lm.y)) return false;
        if (lm.x < -0.1f || lm.x > 1.1f || lm.y < -0.1f || lm.y > 1.1f) return false;
        return Math.max(lm.visibility, lm.presence) >= minScore;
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
                out.add(new TorsoCandidate(c.box, "needs_review", c.confidence, "多人躯干重叠严重，建议核对框选"));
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
}
