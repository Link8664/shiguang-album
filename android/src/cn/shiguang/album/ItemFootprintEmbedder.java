package cn.shiguang.album;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.SystemClock;

import org.json.JSONObject;
import org.tensorflow.lite.DataType;
import org.tensorflow.lite.Interpreter;
import org.tensorflow.lite.Tensor;

import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Offline LiteRT image embedder (MobileNetV3 Small).
 * Strictly local: loads pre-bundled TFLite model from APK assets with zero network calls,
 * dynamically reads input/output tensor shapes, applies exact metadata normalization [0, 1],
 * performs neutral-gray aspect-preserving letterboxing, computes an HSV+grayscale histogram
 * excluding padding pixels, and L2-normalizes the real neural embedding.
 */
final class ItemFootprintEmbedder {
    static final String MODEL_ASSET = "models/mobilenet_v3_small.tflite";
    static final String MANIFEST_ASSET = "models/manifest.json";

    private final Context context;
    private final Object lock = new Object();

    private Interpreter interpreter;
    private int inputWidth = 224;
    private int inputHeight = 224;
    private int outputDim = 0;
    private float normMean = 0.0f;
    private float normStd = 255.0f;
    private ByteBuffer inputBuffer;
    private int[] pixelScratch;
    private String runtimeVersion = "com.google.ai.edge.litert:1.0.1";
    private String modelVersion = "mediapipe-mobilenet_v3_small-float32";
    private String modelLicense = "Apache-2.0";
    private String modelSource = "";
    private String modelSha256 = "";
    private String pipelineVersion = "";
    private String unavailableReason;
    private boolean initialized;

    static final class EmbeddingResult {
        final float[] vector;
        final float[] histogram;
        final int dim;
        final long inferenceMs;

        EmbeddingResult(float[] vector, float[] histogram, int dim, long inferenceMs) {
            this.vector = vector;
            this.histogram = histogram;
            this.dim = dim;
            this.inferenceMs = inferenceMs;
        }
    }

    ItemFootprintEmbedder(Context context) {
        this.context = context.getApplicationContext();
    }

    void ensureLoaded() {
        synchronized (lock) {
            if (initialized) return;
            initialized = true;
            loadManifestLocked();
            try {
                ByteBuffer modelBuffer = loadAssetBuffer(context.getAssets(), MODEL_ASSET);
                if (modelSha256.isEmpty()) {
                    modelSha256 = sha256OfBuffer(modelBuffer);
                }
                Interpreter.Options options = new Interpreter.Options();
                options.setNumThreads(4);
                options.setUseXNNPACK(true);
                Interpreter interp = new Interpreter(modelBuffer, options);
                Tensor inTensor = interp.getInputTensor(0);
                Tensor outTensor = interp.getOutputTensor(0);
                int[] inShape = inTensor.shape();
                int[] outShape = outTensor.shape();
                if (inShape == null || inShape.length != 4 || inShape[3] != 3) {
                    interp.close();
                    unavailableReason = "视觉模型输入张量规格不受支持";
                    return;
                }
                if (inTensor.dataType() != DataType.FLOAT32) {
                    interp.close();
                    unavailableReason = "视觉模型输入类型非 FLOAT32：" + inTensor.dataType();
                    return;
                }
                int dim = 1;
                if (outShape != null) {
                    for (int s : outShape) dim *= Math.max(1, s);
                }
                if (dim <= 0) {
                    interp.close();
                    unavailableReason = "视觉模型输出维度无效";
                    return;
                }
                inputHeight = inShape[1];
                inputWidth = inShape[2];
                outputDim = dim;
                inputBuffer = ByteBuffer.allocateDirect(inputWidth * inputHeight * 3 * 4)
                        .order(ByteOrder.nativeOrder());
                pixelScratch = new int[inputWidth * inputHeight];
                interpreter = interp;
                String shortSha = modelSha256.length() >= 12 ? modelSha256.substring(0, 12) : modelSha256;
                pipelineVersion = "emb:" + shortSha + ":exp5:gray128:" + inputWidth + "x" + inputHeight
                        + ":m" + formatFloat(normMean) + "s" + formatFloat(normStd) + ":d" + outputDim + ":hsv64v1";
                unavailableReason = null;
            } catch (Throwable error) {
                interpreter = null;
                unavailableReason = "离线视觉模型加载失败（未预置或文件损坏，严禁联网回退）："
                        + (error.getMessage() != null ? error.getMessage() : error.getClass().getSimpleName());
                if (pipelineVersion.isEmpty()) {
                    pipelineVersion = "emb:unavailable";
                }
            }
        }
    }

    boolean isAvailable() {
        ensureLoaded();
        synchronized (lock) {
            return interpreter != null && unavailableReason == null;
        }
    }

    String unavailableReason() {
        ensureLoaded();
        synchronized (lock) {
            return unavailableReason;
        }
    }

    String pipelineVersion() {
        ensureLoaded();
        synchronized (lock) {
            return pipelineVersion;
        }
    }

    int outputDim() {
        ensureLoaded();
        synchronized (lock) {
            return outputDim;
        }
    }

    JSONObject metadataJson() throws Exception {
        ensureLoaded();
        synchronized (lock) {
            return new JSONObject()
                    .put("available", interpreter != null && unavailableReason == null)
                    .put("unavailableReason", unavailableReason == null ? JSONObject.NULL : unavailableReason)
                    .put("runtime", runtimeVersion)
                    .put("modelVersion", modelVersion)
                    .put("license", modelLicense)
                    .put("source", modelSource)
                    .put("sha256", modelSha256)
                    .put("inputWidth", inputWidth)
                    .put("inputHeight", inputHeight)
                    .put("outputDim", outputDim)
                    .put("normMean", normMean)
                    .put("normStd", normStd)
                    .put("pipelineVersion", pipelineVersion);
        }
    }

    EmbeddingResult embedRegion(Bitmap uprightBitmap, ItemFootprintMath.Box box) {
        ensureLoaded();
        synchronized (lock) {
            if (interpreter == null || unavailableReason != null) {
                throw new IllegalStateException(unavailableReason != null ? unavailableReason : "离线视觉模型不可用");
            }
            if (uprightBitmap == null || uprightBitmap.isRecycled()) {
                throw new IllegalArgumentException("输入位图无效");
            }
            ItemFootprintMath.Box expanded = ItemFootprintMath.expandBox(box, ItemFootprintMath.DEFAULT_EXPAND_RATIO);
            ItemFootprintMath.PixelRect srcRect = ItemFootprintMath.toPixelRect(
                    expanded, uprightBitmap.getWidth(), uprightBitmap.getHeight());
            ItemFootprintMath.LetterboxLayout layout = ItemFootprintMath.computeLetterbox(
                    srcRect.width(), srcRect.height(), Math.min(inputWidth, inputHeight));

            Bitmap canvasBmp = Bitmap.createBitmap(inputWidth, inputHeight, Bitmap.Config.ARGB_8888);
            try {
                Canvas canvas = new Canvas(canvasBmp);
                canvas.drawColor(Color.rgb(ItemFootprintMath.NEUTRAL_GRAY,
                        ItemFootprintMath.NEUTRAL_GRAY, ItemFootprintMath.NEUTRAL_GRAY));
                Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.DITHER_FLAG);
                Rect src = new Rect(srcRect.left, srcRect.top, srcRect.right, srcRect.bottom);
                Rect dst = new Rect(layout.contentLeft, layout.contentTop,
                        layout.contentRight(), layout.contentBottom());
                canvas.drawBitmap(uprightBitmap, src, dst, paint);

                canvasBmp.getPixels(pixelScratch, 0, inputWidth, 0, 0, inputWidth, inputHeight);
            } finally {
                canvasBmp.recycle();
            }

            // Compute color histogram strictly over unpadded content pixels.
            float[] histogram = ItemFootprintMath.computeHsvHistogramFromArgb(
                    pixelScratch, inputWidth,
                    layout.contentLeft, layout.contentTop,
                    layout.contentRight(), layout.contentBottom());

            inputBuffer.rewind();
            float invStd = 1.0f / normStd;
            for (int i = 0; i < pixelScratch.length; i++) {
                int argb = pixelScratch[i];
                inputBuffer.putFloat((((argb >>> 16) & 0xFF) - normMean) * invStd);
                inputBuffer.putFloat((((argb >>> 8) & 0xFF) - normMean) * invStd);
                inputBuffer.putFloat(((argb & 0xFF) - normMean) * invStd);
            }
            inputBuffer.rewind();

            float[][] rawOutput = new float[1][outputDim];
            long startNs = SystemClock.elapsedRealtimeNanos();
            interpreter.run(inputBuffer, rawOutput);
            long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);

            float[] unit = ItemFootprintMath.l2Normalize(rawOutput[0]);
            return new EmbeddingResult(unit, histogram, outputDim, elapsedMs);
        }
    }

    /**
     * Embeds a transparent-background garment PNG cutout by compositing onto clean neutral gray
     * (removing background distraction) and computing HSV color histogram strictly over opaque
     * garment pixels (alpha >= 128).
     */
    EmbeddingResult embedCutoutBitmap(Bitmap transparentCutout) {
        ensureLoaded();
        synchronized (lock) {
            if (interpreter == null || unavailableReason != null) {
                throw new IllegalStateException(unavailableReason != null ? unavailableReason : "离线视觉模型不可用");
            }
            if (transparentCutout == null || transparentCutout.isRecycled()) {
                throw new IllegalArgumentException("输入抠图位图无效");
            }
            int w = transparentCutout.getWidth();
            int h = transparentCutout.getHeight();
            ItemFootprintMath.LetterboxLayout layout = ItemFootprintMath.computeLetterbox(
                    w, h, Math.min(inputWidth, inputHeight));

            // 1. Render cutout scaled onto transparent scratch to isolate opaque garment pixels for HSV.
            int[] alphaScratch = new int[inputWidth * inputHeight];
            Bitmap alphaBmp = Bitmap.createBitmap(inputWidth, inputHeight, Bitmap.Config.ARGB_8888);
            try {
                Canvas ac = new Canvas(alphaBmp);
                Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.DITHER_FLAG);
                ac.drawBitmap(transparentCutout,
                        new Rect(0, 0, w, h),
                        new Rect(layout.contentLeft, layout.contentTop, layout.contentRight(), layout.contentBottom()),
                        paint);
                alphaBmp.getPixels(alphaScratch, 0, inputWidth, 0, 0, inputWidth, inputHeight);
            } finally {
                alphaBmp.recycle();
            }

            // 2. Composite onto neutral gray (128) for clean neural embedding + collect opaque HSV.
            float[] hist = new float[ItemFootprintMath.HISTOGRAM_BINS];
            int opaqueCount = 0;
            inputBuffer.rewind();
            float invStd = 1.0f / normStd;
            for (int i = 0; i < alphaScratch.length; i++) {
                int argb = alphaScratch[i];
                int a = (argb >>> 24) & 0xFF;
                int r, g, b;
                if (a >= 250) {
                    r = (argb >>> 16) & 0xFF;
                    g = (argb >>> 8) & 0xFF;
                    b = argb & 0xFF;
                } else if (a <= 5) {
                    r = ItemFootprintMath.NEUTRAL_GRAY;
                    g = ItemFootprintMath.NEUTRAL_GRAY;
                    b = ItemFootprintMath.NEUTRAL_GRAY;
                } else {
                    float fa = a / 255f;
                    float invA = 1f - fa;
                    r = Math.round(((argb >>> 16) & 0xFF) * fa + ItemFootprintMath.NEUTRAL_GRAY * invA);
                    g = Math.round(((argb >>> 8) & 0xFF) * fa + ItemFootprintMath.NEUTRAL_GRAY * invA);
                    b = Math.round((argb & 0xFF) * fa + ItemFootprintMath.NEUTRAL_GRAY * invA);
                }
                inputBuffer.putFloat((r - normMean) * invStd);
                inputBuffer.putFloat((g - normMean) * invStd);
                inputBuffer.putFloat((b - normMean) * invStd);

                if (a >= 128) {
                    int max = Math.max(r, Math.max(g, b));
                    int min = Math.min(r, Math.min(g, b));
                    float v = max / 255f;
                    float delta = (max - min) / 255f;
                    float s = max == 0 ? 0f : delta / v;
                    if (s < 0.16f) {
                        hist[48 + Math.min(15, (int) (v * 16f))] += 1f;
                    } else {
                        float hue;
                        if (max == r) {
                            hue = 60f * (((g - b) / 255f) / delta);
                            if (hue < 0f) hue += 360f;
                        } else if (max == g) {
                            hue = 60f * (((b - r) / 255f) / delta + 2f);
                        } else {
                            hue = 60f * (((r - g) / 255f) / delta + 4f);
                        }
                        int hBin = Math.min(11, Math.max(0, (int) (hue / 30f)));
                        int sBin = s < 0.50f ? 0 : 1;
                        int vBin = v < 0.50f ? 0 : 1;
                        hist[hBin * 4 + sBin * 2 + vBin] += 1f;
                    }
                    opaqueCount++;
                }
            }
            if (opaqueCount > 0) {
                float inv = 1f / opaqueCount;
                for (int i = 0; i < hist.length; i++) hist[i] *= inv;
            }
            inputBuffer.rewind();

            float[][] rawOutput = new float[1][outputDim];
            long startNs = SystemClock.elapsedRealtimeNanos();
            interpreter.run(inputBuffer, rawOutput);
            long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);

            float[] unit = ItemFootprintMath.l2Normalize(rawOutput[0]);
            return new EmbeddingResult(unit, hist, outputDim, elapsedMs);
        }
    }

    void close() {
        synchronized (lock) {
            if (interpreter != null) {
                try { interpreter.close(); } catch (RuntimeException ignored) { }
                interpreter = null;
            }
            initialized = false;
        }
    }

    private void loadManifestLocked() {
        try (InputStream in = context.getAssets().open(MANIFEST_ASSET)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            JSONObject root = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            runtimeVersion = root.optString("runtime", runtimeVersion);
            JSONObject emb = root.optJSONObject("embedder");
            if (emb != null) {
                modelVersion = emb.optString("version", modelVersion);
                modelSha256 = emb.optString("sha256", "");
                modelSource = emb.optString("source", "");
                modelLicense = emb.optString("license", modelLicense);
                normMean = (float) emb.optDouble("normMean", 0.0d);
                normStd = (float) emb.optDouble("normStd", 255.0d);
                if (normStd <= 0f) normStd = 255.0f;
            }
        } catch (Exception ignored) {
            // Fall back to verified MobileNetV3 Small metadata defaults.
        }
    }

    static ByteBuffer loadAssetBuffer(AssetManager assets, String assetPath) throws IOException {
        try {
            AssetFileDescriptor afd = assets.openFd(assetPath);
            try (FileInputStream fis = new FileInputStream(afd.getFileDescriptor());
                 FileChannel channel = fis.getChannel()) {
                return channel.map(FileChannel.MapMode.READ_ONLY, afd.getStartOffset(), afd.getDeclaredLength());
            } finally {
                afd.close();
            }
        } catch (IOException compressedFallback) {
            try (InputStream in = assets.open(assetPath);
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] chunk = new byte[16384];
                int n;
                while ((n = in.read(chunk)) >= 0) out.write(chunk, 0, n);
                byte[] bytes = out.toByteArray();
                ByteBuffer direct = ByteBuffer.allocateDirect(bytes.length).order(ByteOrder.nativeOrder());
                direct.put(bytes);
                direct.rewind();
                return direct;
            }
        }
    }

    private static String sha256OfBuffer(ByteBuffer buf) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            ByteBuffer dup = buf.asReadOnlyBuffer();
            dup.rewind();
            byte[] chunk = new byte[16384];
            while (dup.hasRemaining()) {
                int len = Math.min(chunk.length, dup.remaining());
                dup.get(chunk, 0, len);
                md.update(chunk, 0, len);
            }
            byte[] digest = md.digest();
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) sb.append(String.format("%02x", b & 0xFF));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static String formatFloat(float v) {
        if (Math.abs(v - Math.round(v)) < 1e-4f) return Integer.toString(Math.round(v));
        return Float.toString(v);
    }
}
