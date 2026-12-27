package cn.shiguang.album;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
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
import java.util.List;

/**
 * 100% offline clothing semantic segmenter using Google MediaPipe Selfie Multiclass (256x256).
 * Classes: 0=background, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=others (accessories).
 * Anchors tightly to a specific target person's face/pose to extract crisp transparent-background
 * PNG garment cutouts (upper / lower / accessory) with zero bystander bleed.
 */
final class ItemFootprintGarmentSegmenter {
    static final String MODEL_ASSET = "models/selfie_multiclass_256x256.tflite";
    private static final int SEG_SIZE = 256;
    private static final int NUM_CLASSES = 6;
    private static final int MAX_CUTOUT_EDGE = 520;

    private final Context context;
    private final Object lock = new Object();

    private Interpreter interpreter;
    private ByteBuffer inputBuffer;
    private int[] pixelScratch;
    private float[][][][] outputScratch;
    private boolean initialized;
    private String unavailableReason;
    private String modelVersion = "mediapipe-selfie_multiclass_256x256-float32";

    static final class ExtractedCutout {
        final String category; // "upper", "lower", "accessory"
        final ItemFootprintMath.Box box; // normalized [0, 1] on full upright photo
        final Bitmap cutoutBitmap; // ARGB_8888 transparent background PNG
        final float maskCoverage;
        final float confidence;

        ExtractedCutout(String category, ItemFootprintMath.Box box, Bitmap cutoutBitmap,
                float maskCoverage, float confidence) {
            this.category = category;
            this.box = box;
            this.cutoutBitmap = cutoutBitmap;
            this.maskCoverage = maskCoverage;
            this.confidence = confidence;
        }
    }

    static final class ExtractionResult {
        final List<ExtractedCutout> cutouts;
        final long inferenceMs;

        ExtractionResult(List<ExtractedCutout> cutouts, long inferenceMs) {
            this.cutouts = cutouts;
            this.inferenceMs = inferenceMs;
        }
    }

    ItemFootprintGarmentSegmenter(Context context) {
        this.context = context.getApplicationContext();
    }

    void ensureLoaded() {
        synchronized (lock) {
            if (initialized) return;
            initialized = true;
            loadManifestLocked();
            try {
                ByteBuffer buf = ItemFootprintEmbedder.loadAssetBuffer(context.getAssets(), MODEL_ASSET);
                Interpreter.Options opts = new Interpreter.Options();
                opts.setNumThreads(4);
                opts.setUseXNNPACK(true);
                Interpreter interp = new Interpreter(buf, opts);
                inputBuffer = ByteBuffer.allocateDirect(SEG_SIZE * SEG_SIZE * 3 * 4).order(ByteOrder.nativeOrder());
                pixelScratch = new int[SEG_SIZE * SEG_SIZE];
                outputScratch = new float[1][SEG_SIZE][SEG_SIZE][NUM_CLASSES];
                interpreter = interp;
                unavailableReason = null;
            } catch (Throwable error) {
                closeInternalLocked();
                unavailableReason = "离线服饰分割模型加载失败："
                        + (error.getMessage() != null ? error.getMessage() : error.getClass().getSimpleName());
            }
        }
    }

    boolean isAvailable() {
        ensureLoaded();
        synchronized (lock) {
            return interpreter != null && unavailableReason == null;
        }
    }

    JSONObject metadataJson() throws Exception {
        ensureLoaded();
        synchronized (lock) {
            return new JSONObject()
                    .put("available", interpreter != null && unavailableReason == null)
                    .put("unavailableReason", unavailableReason == null ? JSONObject.NULL : unavailableReason)
                    .put("version", modelVersion)
                    .put("inputSize", SEG_SIZE);
        }
    }

    /**
     * Extracts clean transparent PNG cutouts (upper / lower / accessory) for ONE specific person
     * anchored by their detected faceBox and optional 33-point pose landmarks.
     */
    ExtractionResult extractForPerson(
            Bitmap uprightBitmap,
            ItemFootprintMath.Box faceBox,
            ItemFootprintMath.Landmark[] poseLandmarks) {
        return extractForPerson(uprightBitmap, faceBox, null, poseLandmarks, null);
    }

    ExtractionResult extractForPerson(
            Bitmap uprightBitmap,
            ItemFootprintMath.Box faceBox,
            List<ItemFootprintMath.Box> otherFaces,
            ItemFootprintMath.Landmark[] poseLandmarks) {
        return extractForPerson(uprightBitmap, faceBox, otherFaces, poseLandmarks, null);
    }

    /**
     * Extracts clean transparent PNG cutouts (upper / lower / accessory) for ONE specific person
     * anchored by their detected faceBox, other faces in the same photo (for hard Voronoi separation),
     * optional 33-point pose landmarks, and optional offline MI-GAN inpainter to heal arm/hand/mic holes.
     */
    ExtractionResult extractForPerson(
            Bitmap uprightBitmap,
            ItemFootprintMath.Box faceBox,
            List<ItemFootprintMath.Box> otherFaces,
            ItemFootprintMath.Landmark[] poseLandmarks,
            ItemFootprintInpainter inpainter) {
        ensureLoaded();
        synchronized (lock) {
            if (interpreter == null || unavailableReason != null) {
                throw new IllegalStateException(unavailableReason != null ? unavailableReason : "服饰分割模型不可用");
            }
            if (uprightBitmap == null || uprightBitmap.isRecycled()) {
                return new ExtractionResult(Collections.<ExtractedCutout>emptyList(), 1L);
            }
            long startNs = SystemClock.elapsedRealtimeNanos();
            int imgW = uprightBitmap.getWidth();
            int imgH = uprightBitmap.getHeight();

            // 1. Compute focused person crop box so group-photo bystanders are mostly outside ROI.
            ItemFootprintMath.Box roiNorm = computePersonRoi(faceBox, poseLandmarks);
            ItemFootprintMath.PixelRect roiPx = ItemFootprintMath.toPixelRect(roiNorm, imgW, imgH);
            if (roiPx.width() < 48 || roiPx.height() < 48) {
                return new ExtractionResult(Collections.<ExtractedCutout>emptyList(), 1L);
            }

            // 2. Letterbox person ROI to 256x256, normalize to [-1, 1].
            ItemFootprintMath.LetterboxLayout lb = ItemFootprintMath.computeLetterbox(roiPx.width(), roiPx.height(), SEG_SIZE);
            Bitmap segBmp = Bitmap.createBitmap(SEG_SIZE, SEG_SIZE, Bitmap.Config.ARGB_8888);
            try {
                Canvas canvas = new Canvas(segBmp);
                canvas.drawColor(Color.BLACK);
                Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
                canvas.drawBitmap(uprightBitmap,
                        new Rect(roiPx.left, roiPx.top, roiPx.right, roiPx.bottom),
                        new Rect(lb.contentLeft, lb.contentTop, lb.contentRight(), lb.contentBottom()),
                        paint);
                segBmp.getPixels(pixelScratch, 0, SEG_SIZE, 0, 0, SEG_SIZE, SEG_SIZE);
            } finally {
                segBmp.recycle();
            }

            inputBuffer.rewind();
            for (int i = 0; i < pixelScratch.length; i++) {
                int argb = pixelScratch[i];
                inputBuffer.putFloat((((argb >>> 16) & 0xFF) - 127.5f) / 127.5f);
                inputBuffer.putFloat((((argb >>> 8) & 0xFF) - 127.5f) / 127.5f);
                inputBuffer.putFloat(((argb & 0xFF) - 127.5f) / 127.5f);
            }
            inputBuffer.rewind();

            interpreter.run(inputBuffer, outputScratch);

            // 3. Convert logits to soft probabilities for all relevant semantic classes:
            //    0=bg, 1=hair, 2=body-skin (hands/arms), 3=face-skin, 4=clothes, 5=others (mic/paper/accessories).
            float[] hairProb = new float[SEG_SIZE * SEG_SIZE];
            float[] bodySkinProb = new float[SEG_SIZE * SEG_SIZE];
            float[] clothesProb = new float[SEG_SIZE * SEG_SIZE];
            float[] accProb = new float[SEG_SIZE * SEG_SIZE];
            byte[] clothesBin = new byte[SEG_SIZE * SEG_SIZE];
            byte[] accBin = new byte[SEG_SIZE * SEG_SIZE];
            float[] probs = new float[NUM_CLASSES];

            int cL = lb.contentLeft;
            int cT = lb.contentTop;
            int cR = lb.contentRight();
            int cB = lb.contentBottom();
            int contentArea = Math.max(1, lb.contentWidth * lb.contentHeight);

            for (int y = cT; y < cB; y++) {
                float[][] row = outputScratch[0][y];
                int rowOff = y * SEG_SIZE;
                for (int x = cL; x < cR; x++) {
                    ItemFootprintMath.softmax6(row[x], 0, probs);
                    float cp = probs[4];
                    float ap = probs[5];
                    hairProb[rowOff + x] = probs[1];
                    bodySkinProb[rowOff + x] = probs[2];
                    clothesProb[rowOff + x] = cp;
                    accProb[rowOff + x] = ap;
                    if (cp >= 0.44f && cp >= probs[0] && cp >= probs[1]) {
                        clothesBin[rowOff + x] = 1;
                    }
                    if (ap >= 0.52f && ap >= probs[0] && ap >= cp) {
                        accBin[rowOff + x] = 1;
                    }
                }
            }

            // 4. Compute torso seed, symmetry axis, hip split, and STRICT horizontal person bounds (with neighbor Voronoi walls!).
            boolean hasNeighbors = otherFaces != null && !otherFaces.isEmpty();
            float seedNormX;
            float seedNormY;
            float torsoAxisNormX;
            float hipNormY = -1f;
            float personMinX = roiNorm.left;
            float personMaxX = roiNorm.right;

            if (poseLandmarks != null && poseLandmarks.length >= 25
                    && isReliableLm(poseLandmarks[11], 0.45f) && isReliableLm(poseLandmarks[12], 0.45f)) {
                float lsx = poseLandmarks[11].x;
                float lsy = poseLandmarks[11].y;
                float rsx = poseLandmarks[12].x;
                float rsy = poseLandmarks[12].y;
                float shMidX = (lsx + rsx) * 0.5f;
                float shMidY = (lsy + rsy) * 0.5f;
                float shW = (float) Math.hypot(lsx - rsx, lsy - rsy);
                torsoAxisNormX = shMidX;
                boolean lhOk = isReliableLm(poseLandmarks[23], 0.45f) && poseLandmarks[23].y > shMidY + shW * 0.25f;
                boolean rhOk = isReliableLm(poseLandmarks[24], 0.45f) && poseLandmarks[24].y > shMidY + shW * 0.25f;
                if (lhOk && rhOk) {
                    hipNormY = (poseLandmarks[23].y + poseLandmarks[24].y) * 0.5f;
                    seedNormX = (shMidX + (poseLandmarks[23].x + poseLandmarks[24].x) * 0.5f) * 0.5f;
                    seedNormY = (shMidY + hipNormY) * 0.5f;
                    torsoAxisNormX = seedNormX;
                } else {
                    seedNormX = shMidX;
                    seedNormY = Math.min(0.95f, shMidY + shW * 0.60f);
                }
                float reach = hasNeighbors ? 0.68f : 0.90f;
                personMinX = Math.max(roiNorm.left, Math.min(lsx, rsx) - shW * reach);
                personMaxX = Math.min(roiNorm.right, Math.max(lsx, rsx) + shW * reach);
            } else if (faceBox != null) {
                float fcx = (faceBox.left + faceBox.right) * 0.5f;
                float fw = faceBox.width();
                float fh = faceBox.height();
                seedNormX = fcx;
                torsoAxisNormX = fcx;
                seedNormY = Math.min(0.95f, faceBox.bottom + fh * 1.15f);
                float reach = hasNeighbors ? 1.65f : 2.15f;
                personMinX = Math.max(roiNorm.left, fcx - fw * reach);
                personMaxX = Math.min(roiNorm.right, fcx + fw * reach);
            } else {
                seedNormX = (roiNorm.left + roiNorm.right) * 0.5f;
                torsoAxisNormX = seedNormX;
                seedNormY = (roiNorm.top + roiNorm.bottom) * 0.5f;
            }

            // Hard Voronoi vertical walls separating target person from every neighboring face in group photos
            if (faceBox != null && hasNeighbors) {
                float targetCx = (faceBox.left + faceBox.right) * 0.5f;
                float targetCy = (faceBox.top + faceBox.bottom) * 0.5f;
                float targetFh = Math.max(0.02f, faceBox.height());
                for (ItemFootprintMath.Box other : otherFaces) {
                    if (other == null) continue;
                    float otherCx = (other.left + other.right) * 0.5f;
                    float otherCy = (other.top + other.bottom) * 0.5f;
                    float otherFh = Math.max(0.02f, other.height());
                    if (Math.abs(otherCy - targetCy) > Math.max(targetFh, otherFh) * 4.0f) continue;
                    float wallX = (targetCx + otherCx) * 0.5f;
                    if (otherCx > targetCx + 0.005f) {
                        personMaxX = Math.min(personMaxX, wallX);
                    } else if (otherCx < targetCx - 0.005f) {
                        personMinX = Math.max(personMinX, wallX);
                    }
                }
            }

            int pMinSegX = Math.max(cL, normToSegX(personMinX, roiNorm, lb));
            int pMaxSegX = Math.min(cR - 1, normToSegX(personMaxX, roiNorm, lb));
            if (pMaxSegX <= pMinSegX + 6) {
                long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);
                return new ExtractionResult(Collections.<ExtractedCutout>emptyList(), elapsedMs);
            }

            // Apply horizontal person wall BEFORE connected-component flood fill so shoulder-to-shoulder neighbors NEVER fuse!
            for (int y = cT; y < cB; y++) {
                int rowOff = y * SEG_SIZE;
                for (int x = cL; x < cR; x++) {
                    if (x < pMinSegX || x > pMaxSegX) {
                        clothesBin[rowOff + x] = 0;
                    }
                }
            }

            int seedX = Math.max(pMinSegX, Math.min(pMaxSegX, normToSegX(seedNormX, roiNorm, lb)));
            int seedY = normToSegY(seedNormY, roiNorm, lb);
            int minClothesPixels = Math.max(150, (int) (contentArea * 0.020f));

            byte[] isolatedClothes = ItemFootprintMath.keepTargetComponent(
                    clothesBin, SEG_SIZE, SEG_SIZE, seedX, seedY, minClothesPixels);

            List<ExtractedCutout> cutouts = new ArrayList<ExtractedCutout>();

            // 5. Split clothes into upper (上装) and optional lower (下装) around hip line.
            int hipSegY = hipNormY > 0f ? normToSegY(hipNormY, roiNorm, lb) : -1;
            int minUpperY = faceBox != null
                    ? Math.max(cT, normToSegY(Math.max(0f, faceBox.bottom - faceBox.height() * 0.25f), roiNorm, lb))
                    : cT;
            int maxUpperY = hipSegY > 0
                    ? Math.min(cB, hipSegY + 8)
                    : (faceBox != null ? Math.min(cB, normToSegY(Math.min(1f, faceBox.bottom + faceBox.height() * 3.8f), roiNorm, lb)) : cB);

            byte[] upperMask = new byte[SEG_SIZE * SEG_SIZE];
            byte[] lowerMask = new byte[SEG_SIZE * SEG_SIZE];
            int upperCount = 0;
            int lowerCount = 0;
            for (int y = cT; y < cB; y++) {
                int rowOff = y * SEG_SIZE;
                for (int x = cL; x < cR; x++) {
                    if (isolatedClothes[rowOff + x] == 0) continue;
                    if (y >= minUpperY && y <= maxUpperY) {
                        upperMask[rowOff + x] = 1;
                        upperCount++;
                    }
                    if (hipSegY > 0 && y >= hipSegY - 3) {
                        lowerMask[rowOff + x] = 1;
                        lowerCount++;
                    }
                }
            }

            if (upperCount >= minClothesPixels) {
                int collarSegY = faceBox != null
                        ? Math.max(minUpperY + 2, normToSegY(Math.min(0.98f, faceBox.bottom + faceBox.height() * 0.14f), roiNorm, lb))
                        : minUpperY + 8;
                int axisSegX = normToSegX(torsoAxisNormX, roiNorm, lb);
                byte[] upperHoleMask = detectUpperOcclusionHoles(
                        upperMask, bodySkinProb, accProb, hairProb,
                        pMinSegX, pMaxSegX, minUpperY, collarSegY, maxUpperY, axisSegX, lb);

                int holePixels = 0;
                for (int i = 0; i < upperHoleMask.length; i++) {
                    if (upperHoleMask[i] != 0) holePixels++;
                }
                // Reject severely occluded/split torsos where >48% is blocked by a front bystander/head
                boolean severelyOccluded = holePixels > upperCount * 0.92f;
                if (!severelyOccluded) {
                    ExtractedCutout upper = renderTransparentCutout(
                            "upper", uprightBitmap, roiNorm, roiPx, lb,
                            upperMask, holePixels >= 30 ? upperHoleMask : null,
                            clothesProb, contentArea, faceBox, torsoAxisNormX, inpainter);
                    if (upper != null) cutouts.add(upper);
                }
            }
            int minLowerPixels = Math.max(220, (int) (contentArea * 0.028f));
            if (hipSegY > 0 && lowerCount >= minLowerPixels && lowerCount < contentArea * 0.68f) {
                ExtractedCutout lower = renderTransparentCutout(
                        "lower", uprightBitmap, roiNorm, roiPx, lb,
                        lowerMask, null, clothesProb, contentArea, faceBox, torsoAxisNormX, null);
                if (lower != null) cutouts.add(lower);
            }

            // 6. Accessories ONLY in the head/face/neck zone (hats, glasses, scarves) — NEVER paper/phones/mics held in hands!
            if (faceBox != null) {
                int headMinY = Math.max(cT, normToSegY(Math.max(0f, faceBox.top - faceBox.height() * 0.75f), roiNorm, lb));
                int headMaxY = Math.min(cB, normToSegY(Math.min(1f, faceBox.bottom + faceBox.height() * 0.55f), roiNorm, lb));
                int headMinX = Math.max(pMinSegX, normToSegX(Math.max(0f, faceBox.left - faceBox.width() * 0.65f), roiNorm, lb));
                int headMaxX = Math.min(pMaxSegX, normToSegX(Math.min(1f, faceBox.right + faceBox.width() * 0.65f), roiNorm, lb));
                byte[] headAccMask = new byte[SEG_SIZE * SEG_SIZE];
                for (int y = headMinY; y < headMaxY; y++) {
                    int rowOff = y * SEG_SIZE;
                    for (int x = headMinX; x <= headMaxX; x++) {
                        if (accBin[rowOff + x] != 0) headAccMask[rowOff + x] = 1;
                    }
                }
                int accSeedX = normToSegX((faceBox.left + faceBox.right) * 0.5f, roiNorm, lb);
                int accSeedY = normToSegY(faceBox.top + faceBox.height() * 0.25f, roiNorm, lb);
                int minAccPixels = Math.max(120, (int) (contentArea * 0.015f));
                byte[] isolatedAcc = ItemFootprintMath.keepTargetComponent(
                        headAccMask, SEG_SIZE, SEG_SIZE, accSeedX, accSeedY, minAccPixels);
                int accCount = 0;
                for (byte b : isolatedAcc) if (b != 0) accCount++;
                if (accCount >= minAccPixels) {
                    ExtractedCutout acc = renderTransparentCutout(
                            "accessory", uprightBitmap, roiNorm, roiPx, lb,
                            isolatedAcc, null, accProb, contentArea, faceBox, torsoAxisNormX, null);
                    if (acc != null) cutouts.add(acc);
                }
            }

            long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);
            return new ExtractionResult(cutouts, elapsedMs);
        }
    }

    /**
     * Detects occluded holes inside an upper garment silhouette (arms, hands, fingers, microphones,
     * lanyards, long hair) even when an arm connects to the neck opening!
     */
    private static byte[] detectUpperOcclusionHoles(
            byte[] upperMask,
            float[] bodySkinProb,
            float[] othersProb,
            float[] hairProb,
            int pMinSegX,
            int pMaxSegX,
            int minUpperY,
            int collarSegY,
            int maxUpperY,
            int axisSegX,
            ItemFootprintMath.LetterboxLayout lb) {
        int cL = lb.contentLeft;
        int cT = lb.contentTop;
        int cR = lb.contentRight();
        int cB = lb.contentBottom();

        // 1. Row-wise horizontal extent of real garment pixels
        int[] rowMinX = new int[SEG_SIZE];
        int[] rowMaxX = new int[SEG_SIZE];
        int maxRowSpan = 0;
        int garmentBottomY = minUpperY;
        for (int y = 0; y < SEG_SIZE; y++) {
            rowMinX[y] = -1;
            rowMaxX[y] = -1;
        }
        for (int y = Math.max(cT, minUpperY); y < Math.min(cB, maxUpperY); y++) {
            int ro = y * SEG_SIZE;
            int rMin = SEG_SIZE;
            int rMax = -1;
            for (int x = pMinSegX; x <= pMaxSegX; x++) {
                if (upperMask[ro + x] != 0) {
                    if (x < rMin) rMin = x;
                    if (x > rMax) rMax = x;
                }
            }
            if (rMax > rMin + 4) {
                rowMinX[y] = rMin;
                rowMaxX[y] = rMax;
                int span = rMax - rMin;
                if (span > maxRowSpan) maxRowSpan = span;
                if (y > garmentBottomY) garmentBottomY = y;
            }
        }

        // 2. Flood-fill exterior background from the 4 content borders to catch strictly enclosed holes
        byte[] outsideBg = new byte[SEG_SIZE * SEG_SIZE];
        int[] queue = new int[SEG_SIZE * SEG_SIZE];
        int head = 0;
        int tail = 0;
        for (int x = cL; x < cR; x++) {
            int topIdx = cT * SEG_SIZE + x;
            if (upperMask[topIdx] == 0 && outsideBg[topIdx] == 0) { outsideBg[topIdx] = 1; queue[tail++] = topIdx; }
            int botIdx = (cB - 1) * SEG_SIZE + x;
            if (upperMask[botIdx] == 0 && outsideBg[botIdx] == 0) { outsideBg[botIdx] = 1; queue[tail++] = botIdx; }
        }
        for (int y = cT; y < cB; y++) {
            int lIdx = y * SEG_SIZE + cL;
            if (upperMask[lIdx] == 0 && outsideBg[lIdx] == 0) { outsideBg[lIdx] = 1; queue[tail++] = lIdx; }
            int rIdx = y * SEG_SIZE + (cR - 1);
            if (upperMask[rIdx] == 0 && outsideBg[rIdx] == 0) { outsideBg[rIdx] = 1; queue[tail++] = rIdx; }
        }
        while (head < tail) {
            int cur = queue[head++];
            int cy = cur / SEG_SIZE;
            int cx = cur - cy * SEG_SIZE;
            if (cx > cL) {
                int n = cur - 1;
                if (upperMask[n] == 0 && outsideBg[n] == 0) { outsideBg[n] = 1; queue[tail++] = n; }
            }
            if (cx + 1 < cR) {
                int n = cur + 1;
                if (upperMask[n] == 0 && outsideBg[n] == 0) { outsideBg[n] = 1; queue[tail++] = n; }
            }
            if (cy > cT) {
                int n = cur - SEG_SIZE;
                if (upperMask[n] == 0 && outsideBg[n] == 0) { outsideBg[n] = 1; queue[tail++] = n; }
            }
            if (cy + 1 < cB) {
                int n = cur + SEG_SIZE;
                if (upperMask[n] == 0 && outsideBg[n] == 0) { outsideBg[n] = 1; queue[tail++] = n; }
            }
        }

        // 3. Collect all interior occlusion holes (enclosed + chest-corridor arms/hands/mics/hair + torso core symmetry)
        byte[] rawHole = new byte[SEG_SIZE * SEG_SIZE];
        int coreHalfW = Math.min(46, Math.max(12, Math.round(maxRowSpan * 0.40f)));
        int yStart = Math.max(cT, collarSegY);
        int yEnd = Math.min(cB, Math.min(maxUpperY, garmentBottomY + 1));

        for (int y = yStart; y < yEnd; y++) {
            int ro = y * SEG_SIZE;
            int rMin = rowMinX[y];
            int rMax = rowMaxX[y];
            for (int x = pMinSegX; x <= pMaxSegX; x++) {
                int idx = ro + x;
                if (upperMask[idx] != 0) continue;

                // Rule A: Strictly enclosed interior hole (arm across chest, badge/gap completely surrounded by garment)
                if (outsideBg[idx] == 0) {
                    rawHole[idx] = 1;
                    continue;
                }
                // Rule B: Foreground occluder (hand/arm skin, mic/paper/lanyard, hair) strictly inside row garment span
                //         Catches arm holes that connect upward into the neck opening!
                boolean isOccluder = bodySkinProb[idx] >= 0.22f || othersProb[idx] >= 0.24f || hairProb[idx] >= 0.38f;
                if (isOccluder && rMin >= 0 && x >= rMin + 2 && x <= rMax - 2) {
                    rawHole[idx] = 1;
                    continue;
                }
                // Rule C: Bilateral torso core occlusion (e.g. sticker/balloon/arm clipping one side of the torso)
                if (isOccluder && y >= yStart + 4 && Math.abs(x - axisSegX) <= coreHalfW) {
                    int mx = 2 * axisSegX - x;
                    if (mx >= pMinSegX && mx <= pMaxSegX && upperMask[ro + mx] != 0) {
                        rawHole[idx] = 1;
                    }
                }
            }
        }

        // Dilate hole mask by 2px inside torso bounds so skin/occluder edge halos get cleanly repainted as fabric
        byte[] dilated = dilateMask(rawHole, SEG_SIZE, SEG_SIZE, 2);
        byte[] cleanHole = new byte[SEG_SIZE * SEG_SIZE];
        for (int y = yStart; y < yEnd; y++) {
            int ro = y * SEG_SIZE;
            for (int x = pMinSegX; x <= pMaxSegX; x++) {
                int idx = ro + x;
                if (dilated[idx] != 0) {
                    cleanHole[idx] = 1;
                }
            }
        }
        return cleanHole;
    }

    /**
     * Renders a crisp, anti-aliased transparent-background PNG bitmap cropped tightly to the
     * segmented garment mask from the high-res upright source image, optionally repairing occluded
     * interior holes via offline MI-GAN-512 inpainting, and rejecting blank/sliver fragments.
     */
    private ExtractedCutout renderTransparentCutout(
            String category,
            Bitmap uprightBitmap,
            ItemFootprintMath.Box roiNorm,
            ItemFootprintMath.PixelRect roiPx,
            ItemFootprintMath.LetterboxLayout lb,
            byte[] componentMask,
            byte[] holeMask,
            float[] classProb,
            int contentArea,
            ItemFootprintMath.Box faceBox,
            float torsoAxisNormX,
            ItemFootprintInpainter inpainter) {
        byte[] combinedMask = componentMask;
        if (holeMask != null) {
            combinedMask = new byte[SEG_SIZE * SEG_SIZE];
            for (int i = 0; i < combinedMask.length; i++) {
                if (componentMask[i] != 0 || holeMask[i] != 0) combinedMask[i] = 1;
            }
        }

        int minX = SEG_SIZE;
        int minY = SEG_SIZE;
        int maxX = -1;
        int maxY = -1;
        int pixCount = 0;
        double probSum = 0.0;
        for (int y = lb.contentTop; y < lb.contentBottom(); y++) {
            int rowOff = y * SEG_SIZE;
            for (int x = lb.contentLeft; x < lb.contentRight(); x++) {
                if (combinedMask[rowOff + x] != 0) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                    if (componentMask[rowOff + x] != 0) {
                        pixCount++;
                        probSum += classProb[rowOff + x];
                    }
                }
            }
        }
        if (maxX <= minX + 6 || maxY <= minY + 6 || pixCount < 100) return null;

        // Dilate component by 2px in 256x256 space so soft-alpha edges stay smooth & crisp.
        byte[] dilated = dilateMask(combinedMask, SEG_SIZE, SEG_SIZE, 2);

        // Add subtle 3px padding inside content bounds.
        int padMinX = Math.max(lb.contentLeft, minX - 3);
        int padMinY = Math.max(lb.contentTop, minY - 3);
        int padMaxX = Math.min(lb.contentRight() - 1, maxX + 3);
        int padMaxY = Math.min(lb.contentBottom() - 1, maxY + 3);

        // Map mask bbox back to full upright image normalized coordinates.
        float relL = (float) (padMinX - lb.contentLeft) / Math.max(1, lb.contentWidth);
        float relT = (float) (padMinY - lb.contentTop) / Math.max(1, lb.contentHeight);
        float relR = (float) (padMaxX + 1 - lb.contentLeft) / Math.max(1, lb.contentWidth);
        float relB = (float) (padMaxY + 1 - lb.contentTop) / Math.max(1, lb.contentHeight);

        float fullL = ItemFootprintMath.clamp01(roiNorm.left + relL * roiNorm.width());
        float fullT = ItemFootprintMath.clamp01(roiNorm.top + relT * roiNorm.height());
        float fullR = ItemFootprintMath.clamp01(roiNorm.left + relR * roiNorm.width());
        float fullB = ItemFootprintMath.clamp01(roiNorm.top + relB * roiNorm.height());
        if (fullR - fullL < 0.045f || fullB - fullT < 0.045f) return null;

        // Reject tiny collar slivers that are shorter than a person's face!
        if ("upper".equals(category)) {
            float minUpperHeight = faceBox != null ? Math.max(0.11f, faceBox.height() * 1.15f) : 0.11f;
            if ((fullB - fullT) < minUpperHeight) return null;
        }
        if ("lower".equals(category) && (fullB - fullT) < 0.085f) return null;

        ItemFootprintMath.Box box = new ItemFootprintMath.Box(fullL, fullT, fullR, fullB);
        int imgW = uprightBitmap.getWidth();
        int imgH = uprightBitmap.getHeight();
        ItemFootprintMath.PixelRect srcRect = ItemFootprintMath.toPixelRect(box, imgW, imgH);

        int outW = srcRect.width();
        int outH = srcRect.height();
        int maxEdge = Math.max(outW, outH);
        if (maxEdge > MAX_CUTOUT_EDGE) {
            float s = (float) MAX_CUTOUT_EDGE / maxEdge;
            outW = Math.max(24, Math.round(outW * s));
            outH = Math.max(24, Math.round(outH * s));
        }
        if (outW < 40 || outH < 40) return null;

        // Crop & scale source garment patch, then apply smoothstep bilinear soft alpha mask!
        Bitmap patch = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(patch);
        c.drawBitmap(uprightBitmap,
                new Rect(srcRect.left, srcRect.top, srcRect.right, srcRect.bottom),
                new Rect(0, 0, outW, outH),
                new Paint(Paint.FILTER_BITMAP_FLAG));

        int[] pixels = new int[outW * outH];
        patch.getPixels(pixels, 0, outW, 0, 0, outW, outH);

        byte[] eraseHighRes = holeMask != null ? new byte[outW * outH] : null;
        byte[] silHighRes = holeMask != null ? new byte[outW * outH] : null;
        int highResHoleCount = 0;

        float segSpanX = (padMaxX + 1) - padMinX;
        float segSpanY = (padMaxY + 1) - padMinY;
        int opaqueCount = 0;
        int solidMinX = outW;
        int solidMinY = outH;
        int solidMaxX = -1;
        int solidMaxY = -1;

        for (int y = 0; y < outH; y++) {
            float fy = padMinY + ((y + 0.5f) / outH) * segSpanY - 0.5f;
            int y0 = Math.max(0, Math.min(SEG_SIZE - 1, (int) Math.floor(fy)));
            int y1 = Math.min(SEG_SIZE - 1, y0 + 1);
            int yNear = Math.max(0, Math.min(SEG_SIZE - 1, Math.round(fy)));
            float wy = fy - y0;
            if (wy < 0f) wy = 0f; else if (wy > 1f) wy = 1f;
            int rowOff = y * outW;
            for (int x = 0; x < outW; x++) {
                float fx = padMinX + ((x + 0.5f) / outW) * segSpanX - 0.5f;
                int x0 = Math.max(0, Math.min(SEG_SIZE - 1, (int) Math.floor(fx)));
                int x1 = Math.min(SEG_SIZE - 1, x0 + 1);
                int xNear = Math.max(0, Math.min(SEG_SIZE - 1, Math.round(fx)));
                float wx = fx - x0;
                if (wx < 0f) wx = 0f; else if (wx > 1f) wx = 1f;

                int i00 = y0 * SEG_SIZE + x0;
                int i10 = y0 * SEG_SIZE + x1;
                int i01 = y1 * SEG_SIZE + x0;
                int i11 = y1 * SEG_SIZE + x1;

                boolean inHole = holeMask != null && holeMask[yNear * SEG_SIZE + xNear] != 0;
                if (inHole) {
                    eraseHighRes[rowOff + x] = 1;
                    silHighRes[rowOff + x] = 1;
                    highResHoleCount++;
                    pixels[rowOff + x] = 0; // will be synthesized by MI-GAN
                    opaqueCount++;
                    if (x < solidMinX) solidMinX = x;
                    if (x > solidMaxX) solidMaxX = x;
                    if (y < solidMinY) solidMinY = y;
                    if (y > solidMaxY) solidMaxY = y;
                    continue;
                }

                // Soft probability gated by dilated target component (kills any neighboring person!)
                float p00 = dilated[i00] != 0 ? (holeMask != null && holeMask[i00] != 0 ? 1f : classProb[i00]) : 0f;
                float p10 = dilated[i10] != 0 ? (holeMask != null && holeMask[i10] != 0 ? 1f : classProb[i10]) : 0f;
                float p01 = dilated[i01] != 0 ? (holeMask != null && holeMask[i01] != 0 ? 1f : classProb[i01]) : 0f;
                float p11 = dilated[i11] != 0 ? (holeMask != null && holeMask[i11] != 0 ? 1f : classProb[i11]) : 0f;

                float topVal = p00 + (p10 - p00) * wx;
                float botVal = p01 + (p11 - p01) * wx;
                float prob = topVal + (botVal - topVal) * wy;

                float t = (prob - 0.40f) / 0.24f;
                if (t <= 0.01f) {
                    pixels[rowOff + x] = 0;
                } else {
                    if (t > 1f) t = 1f;
                    float smooth = t * t * (3f - 2f * t);
                    int alpha = Math.round(smooth * 255f);
                    pixels[rowOff + x] = (alpha << 24) | (pixels[rowOff + x] & 0x00FFFFFF);
                    if (silHighRes != null && alpha >= 16) silHighRes[rowOff + x] = 1;
                    if (alpha >= 140) {
                        opaqueCount++;
                        if (x < solidMinX) solidMinX = x;
                        if (x > solidMaxX) solidMaxX = x;
                        if (y < solidMinY) solidMinY = y;
                        if (y > solidMaxY) solidMaxY = y;
                    }
                }
            }
        }
        if (opaqueCount < 1100 || solidMaxX <= solidMinX + 24 || solidMaxY <= solidMinY + 24) {
            patch.recycle();
            return null;
        }
        patch.setPixels(pixels, 0, outW, 0, 0, outW, outH);

        // Run offline MI-GAN-512 inpainting to seamlessly heal arm/hand/mic/hair occlusion holes!
        if (inpainter != null && eraseHighRes != null && highResHoleCount >= 180) {
            float localAxisX = (torsoAxisNormX - fullL) / Math.max(1e-4f, fullR - fullL);
            ItemFootprintInpainter.InpaintResult healed =
                    inpainter.inpaintGarmentBitmap(patch, eraseHighRes, silHighRes, localAxisX);
            if (healed != null && healed.bitmap != null && healed.bitmap != patch) {
                patch.recycle();
                patch = healed.bitmap;
            }
        }

        // Tightly trim transparent border around solid garment pixels
        int trimL = Math.max(0, solidMinX - 2);
        int trimT = Math.max(0, solidMinY - 2);
        int trimR = Math.min(outW, solidMaxX + 3);
        int trimB = Math.min(outH, solidMaxY + 3);
        int trimW = trimR - trimL;
        int trimH = trimB - trimT;
        float solidRatio = (float) opaqueCount / Math.max(1, trimW * trimH);
        if (trimW < 40 || trimH < 40 || solidRatio < 0.16f) {
            patch.recycle();
            return null;
        }
        // Reject skinny collar strips (aspect ratio too flat for a real shirt/jacket!)
        if ("upper".equals(category) && trimH < trimW * 0.48f) {
            patch.recycle();
            return null;
        }
        if ("lower".equals(category) && trimH < 48) {
            patch.recycle();
            return null;
        }

        Bitmap finalBmp = patch;
        if (trimL > 0 || trimT > 0 || trimW < outW || trimH < outH) {
            finalBmp = Bitmap.createBitmap(patch, trimL, trimT, trimW, trimH);
            patch.recycle();
        }
        float coverage = (float) pixCount / Math.max(1, contentArea);
        float avgConf = (float) (probSum / Math.max(1, pixCount));
        return new ExtractedCutout(category, box, finalBmp, coverage, avgConf);
    }

    private static byte[] dilateMask(byte[] mask, int w, int h, int radius) {
        byte[] out = new byte[w * h];
        for (int y = 0; y < h; y++) {
            int yMin = Math.max(0, y - radius);
            int yMax = Math.min(h - 1, y + radius);
            for (int x = 0; x < w; x++) {
                if (mask[y * w + x] == 0) continue;
                int xMin = Math.max(0, x - radius);
                int xMax = Math.min(w - 1, x + radius);
                for (int ny = yMin; ny <= yMax; ny++) {
                    int ro = ny * w;
                    for (int nx = xMin; nx <= xMax; nx++) {
                        out[ro + nx] = 1;
                    }
                }
            }
        }
        return out;
    }

    private static ItemFootprintMath.Box computePersonRoi(
            ItemFootprintMath.Box faceBox,
            ItemFootprintMath.Landmark[] lms) {
        if (lms != null && lms.length >= 25
                && isReliableLm(lms[11], 0.45f) && isReliableLm(lms[12], 0.45f)) {
            float minX = Math.min(lms[11].x, lms[12].x);
            float maxX = Math.max(lms[11].x, lms[12].x);
            float minY = Math.min(lms[11].y, lms[12].y);
            float maxY = Math.max(lms[11].y, lms[12].y);
            int[] bodyIndices = new int[] { 0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28 };
            for (int idx : bodyIndices) {
                if (idx < lms.length && isReliableLm(lms[idx], 0.40f)) {
                    minX = Math.min(minX, lms[idx].x);
                    maxX = Math.max(maxX, lms[idx].x);
                    minY = Math.min(minY, lms[idx].y);
                    maxY = Math.max(maxY, lms[idx].y);
                }
            }
            if (faceBox != null) {
                minX = Math.min(minX, faceBox.left);
                maxX = Math.max(maxX, faceBox.right);
                minY = Math.min(minY, faceBox.top);
                maxY = Math.max(maxY, faceBox.bottom);
            }
            float w = Math.max(0.18f, maxX - minX);
            float h = Math.max(0.25f, maxY - minY);
            return new ItemFootprintMath.Box(
                    ItemFootprintMath.clamp01(minX - w * 0.35f),
                    ItemFootprintMath.clamp01(minY - h * 0.15f),
                    ItemFootprintMath.clamp01(maxX + w * 0.35f),
                    ItemFootprintMath.clamp01(maxY + h * 0.18f));
        }
        if (faceBox != null) {
            float fcx = (faceBox.left + faceBox.right) * 0.5f;
            float fw = Math.max(0.06f, faceBox.width());
            float fh = Math.max(0.06f, faceBox.height());
            return new ItemFootprintMath.Box(
                    ItemFootprintMath.clamp01(fcx - fw * 2.5f),
                    ItemFootprintMath.clamp01(faceBox.top - fh * 0.55f),
                    ItemFootprintMath.clamp01(fcx + fw * 2.5f),
                    ItemFootprintMath.clamp01(faceBox.bottom + fh * 5.8f));
        }
        return new ItemFootprintMath.Box(0f, 0f, 1f, 1f);
    }

    private static boolean isReliableLm(ItemFootprintMath.Landmark lm, float minScore) {
        return lm != null && lm.visibility >= minScore && lm.presence >= minScore
                && lm.x >= -0.05f && lm.x <= 1.05f && lm.y >= -0.05f && lm.y <= 1.05f;
    }

    private static int normToSegX(float normX, ItemFootprintMath.Box roiNorm, ItemFootprintMath.LetterboxLayout lb) {
        float rel = (normX - roiNorm.left) / Math.max(1e-5f, roiNorm.width());
        return Math.max(lb.contentLeft, Math.min(lb.contentRight() - 1,
                Math.round(lb.contentLeft + rel * lb.contentWidth)));
    }

    private static int normToSegY(float normY, ItemFootprintMath.Box roiNorm, ItemFootprintMath.LetterboxLayout lb) {
        float rel = (normY - roiNorm.top) / Math.max(1e-5f, roiNorm.height());
        return Math.max(lb.contentTop, Math.min(lb.contentBottom() - 1,
                Math.round(lb.contentTop + rel * lb.contentHeight)));
    }

    private void loadManifestLocked() {
        try (InputStream in = context.getAssets().open(ItemFootprintEmbedder.MANIFEST_ASSET)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            JSONObject root = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            JSONObject seg = root.optJSONObject("segmenter");
            if (seg != null) {
                modelVersion = seg.optString("version", modelVersion);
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
        if (interpreter != null) {
            try { interpreter.close(); } catch (RuntimeException ignored) { }
            interpreter = null;
        }
        outputScratch = null;
    }
}
