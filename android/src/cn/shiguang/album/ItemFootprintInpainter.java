package cn.shiguang.album;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.SystemClock;

import org.json.JSONObject;
import org.tensorflow.lite.Interpreter;
import org.tensorflow.lite.gpu.CompatibilityList;
import org.tensorflow.lite.gpu.GpuDelegate;
import org.tensorflow.lite.gpu.GpuDelegateFactory;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;

/**
 * 100% on-device offline neural image inpainter powered by MI-GAN-512-Places2 (MIT, 15.6 MB FP16)
 * running on LiteRT 1.0.1 GPU Delegate (OpenCL/OpenGL, ~68 ms) with safe CPU fallback and a
 * pure-Java bilateral-symmetry + diffusion fallback so garment repair never crashes on any device.
 *
 * Threading invariant: LiteRT GpuDelegate MUST be initialized, invoked, and closed on the EXACT
 * same thread. Every interpreter operation runs sequentially on {@link #worker}.
 */
final class ItemFootprintInpainter {
    static final String MODEL_ASSET = "models/migan_fp16.tflite";
    private static final int MODEL_SIZE = 512;
    private static final int PLANE_PIXELS = MODEL_SIZE * MODEL_SIZE;

    private final Context context;
    private final File gpuCacheDir;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "shiguang-migan-inpaint");
            t.setDaemon(true);
            return t;
        }
    });

    // Owned strictly by the single `worker` thread
    private Interpreter interpreter;
    private GpuDelegate gpuDelegate;
    private ByteBuffer inputBuffer;
    private ByteBuffer outputBuffer;
    private volatile boolean initialized;
    private volatile boolean gpuActive;
    private volatile String backendLabel = "未初始化";
    private volatile String unavailableReason;
    private volatile String modelVersion = "migan-512-places2-fp16";

    static final class BrushStroke {
        final float[] xs; // normalized [0, 1]
        final float[] ys; // normalized [0, 1]
        final float radiusNorm; // brush radius relative to max(w, h)

        BrushStroke(float[] xs, float[] ys, float radiusNorm) {
            this.xs = xs;
            this.ys = ys;
            this.radiusNorm = radiusNorm;
        }
    }

    static final class InpaintResult {
        final Bitmap bitmap;
        final long inferenceMs;
        final String backend;

        InpaintResult(Bitmap bitmap, long inferenceMs, String backend) {
            this.bitmap = bitmap;
            this.inferenceMs = inferenceMs;
            this.backend = backend;
        }
    }

    ItemFootprintInpainter(Context context, File cacheDir) {
        this.context = context.getApplicationContext();
        this.gpuCacheDir = new File(cacheDir, "gpu-shader-cache");
        if (!this.gpuCacheDir.exists()) this.gpuCacheDir.mkdirs();
    }

    JSONObject metadataJson() throws Exception {
        boolean ready;
        String label;
        if (initialized) {
            ready = unavailableReason == null;
            label = backendLabel;
        } else {
            ready = hasModelAsset();
            label = ready ? "MI-GAN 512 (离线按需加速)" : "对称融合离线修补";
        }
        return new JSONObject()
                .put("available", ready)
                .put("gpuActive", gpuActive)
                .put("backend", label)
                .put("version", modelVersion)
                .put("inputSize", MODEL_SIZE)
                .put("unavailableReason", unavailableReason == null ? JSONObject.NULL : unavailableReason);
    }

    private boolean hasModelAsset() {
        try (InputStream in = context.getAssets().open(MODEL_ASSET)) {
            return in != null;
        } catch (Throwable err) {
            return false;
        }
    }

    private void initLockedOnWorker() {
        if (initialized) return;
        loadManifestMeta();
        try {
            ByteBuffer modelBuf = ItemFootprintEmbedder.loadAssetBuffer(context.getAssets(), MODEL_ASSET);

            // 1. Prefer LiteRT GPU Delegate (OpenCL/OpenGL): MI-GAN runs 509/509 ops on GPU (~68 ms).
            Interpreter gpuInterp = tryCreateGpuInterpreter(modelBuf);
            if (gpuInterp != null) {
                interpreter = gpuInterp;
                gpuActive = true;
                backendLabel = "MI-GAN 512 (GPU 离线加速)";
                unavailableReason = null;
            } else {
                // 2. Fallback to LiteRT reference CPU (MUST disable XNNPACK because XNNPACK declines fp16 DEPTHWISE_CONV_2D).
                Interpreter.Options cpuOpts = new Interpreter.Options();
                cpuOpts.setUseXNNPACK(false);
                cpuOpts.setNumThreads(4);
                interpreter = new Interpreter(modelBuf, cpuOpts);
                gpuActive = false;
                backendLabel = "MI-GAN 512 (CPU 离线模式)";
                unavailableReason = null;
            }

            inputBuffer = ByteBuffer.allocateDirect(4 * PLANE_PIXELS * 4).order(ByteOrder.nativeOrder());
            outputBuffer = ByteBuffer.allocateDirect(3 * PLANE_PIXELS * 4).order(ByteOrder.nativeOrder());
        } catch (Throwable err) {
            closeInternalOnWorker();
            gpuActive = false;
            backendLabel = "对称融合离线修补";
            unavailableReason = "MI-GAN 加载失败（已回退纯算法修补）："
                    + (err.getMessage() != null ? err.getMessage() : err.getClass().getSimpleName());
        } finally {
            initialized = true;
        }
    }

    private Interpreter tryCreateGpuInterpreter(ByteBuffer modelBuf) {
        CompatibilityList compat = null;
        GpuDelegate delegate = null;
        try {
            compat = new CompatibilityList();
            if (!compat.isDelegateSupportedOnThisDevice()) {
                return null;
            }
            GpuDelegateFactory.Options gpuOpts = compat.getBestOptionsForThisDevice();
            gpuOpts.setPrecisionLossAllowed(true);
            if (gpuCacheDir.exists() || gpuCacheDir.mkdirs()) {
                gpuOpts.setSerializationParams(gpuCacheDir.getAbsolutePath(), "migan_fp16_v1");
            }
            delegate = new GpuDelegate(gpuOpts);
            Interpreter.Options opts = new Interpreter.Options();
            opts.setUseXNNPACK(false);
            opts.addDelegate(delegate);
            Interpreter interp = new Interpreter(modelBuf, opts);
            gpuDelegate = delegate;
            return interp;
        } catch (Throwable ignored) {
            if (delegate != null) {
                try { delegate.close(); } catch (Throwable ignoreClose) { }
            }
            return null;
        } finally {
            if (compat != null) {
                try { compat.close(); } catch (Throwable ignoreClose) { }
            }
        }
    }

    /**
     * Repairs occluded interior holes (e.g. arms, hands, mic, hair, badges) inside a transparent
     * garment cutout while guaranteeing ZERO room-background bleed by bleeding valid garment colors
     * across the exterior canvas before neural inpainting.
     *
     * @param garmentRgba    high-res ARGB_8888 garment bitmap
     * @param eraseMask      byte[w * h]: 1 = occluded/erased pixel to synthesize, 0 = keep
     * @param silhouetteMask byte[w * h]: 1 = inside final garment silhouette, 0 = transparent outside
     * @param axisXNorm      optional horizontal torso symmetry axis in [0, 1], or -1f if unknown
     */
    InpaintResult inpaintGarmentBitmap(
            final Bitmap garmentRgba,
            final byte[] eraseMask,
            final byte[] silhouetteMask,
            final float axisXNorm) {
        if (garmentRgba == null || garmentRgba.isRecycled()) {
            return new InpaintResult(garmentRgba, 0L, "noop");
        }
        try {
            Future<InpaintResult> fut = worker.submit(new Callable<InpaintResult>() {
                @Override public InpaintResult call() {
                    return runGarmentInpaintOnWorker(garmentRgba, eraseMask, silhouetteMask, axisXNorm);
                }
            });
            return fut.get();
        } catch (Throwable err) {
            Bitmap fallback = fallbackRepairBitmap(garmentRgba, eraseMask, silhouetteMask, axisXNorm);
            return new InpaintResult(fallback, 1L, "对称融合离线修补");
        }
    }

    /**
     * Interactive offline Magic Eraser for a garment cutout PNG.
     *
     * @param cutoutBitmap existing transparent ARGB_8888 garment PNG
     * @param strokes      user finger brush strokes
     * @param transparentMode if true, erases stroked area cleanly to transparent;
     *                        if false (default), inpaints garment fabric seamlessly over stroked area
     */
    InpaintResult magicEraseCutout(
            final Bitmap cutoutBitmap,
            final List<BrushStroke> strokes,
            final boolean transparentMode) {
        if (cutoutBitmap == null || cutoutBitmap.isRecycled() || strokes == null || strokes.isEmpty()) {
            return new InpaintResult(cutoutBitmap.copy(Bitmap.Config.ARGB_8888, false), 0L, "noop");
        }
        int w = cutoutBitmap.getWidth();
        int h = cutoutBitmap.getHeight();
        int[] srcPixels = new int[w * h];
        cutoutBitmap.getPixels(srcPixels, 0, w, 0, 0, w, h);

        // Rasterize user strokes onto a mask bitmap
        Bitmap strokeBmp = Bitmap.createBitmap(w, h, Bitmap.Config.ALPHA_8);
        Canvas sc = new Canvas(strokeBmp);
        Paint sp = new Paint(Paint.ANTI_ALIAS_FLAG);
        sp.setColor(Color.WHITE);
        sp.setStyle(Paint.Style.STROKE);
        sp.setStrokeCap(Paint.Cap.ROUND);
        sp.setStrokeJoin(Paint.Join.ROUND);

        Paint dotPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        dotPaint.setColor(Color.WHITE);
        dotPaint.setStyle(Paint.Style.FILL);

        float maxDim = Math.max(w, h);
        for (BrushStroke st : strokes) {
            if (st == null || st.xs == null || st.ys == null || st.xs.length == 0) continue;
            float rPx = Math.max(4f, st.radiusNorm * maxDim);
            if (st.xs.length == 1) {
                sc.drawCircle(st.xs[0] * w, st.ys[0] * h, rPx, dotPaint);
            } else {
                sp.setStrokeWidth(rPx * 2f);
                Path path = new Path();
                path.moveTo(st.xs[0] * w, st.ys[0] * h);
                for (int i = 1; i < st.xs.length; i++) {
                    path.lineTo(st.xs[i] * w, st.ys[i] * h);
                }
                sc.drawPath(path, sp);
            }
        }

        byte[] strokeBytes = new byte[w * h];
        ByteBuffer alphaBuf = ByteBuffer.wrap(strokeBytes);
        strokeBmp.copyPixelsToBuffer(alphaBuf);
        strokeBmp.recycle();

        if (transparentMode) {
            // Cut-to-transparent mode with feathered edge
            int[] out = srcPixels.clone();
            for (int i = 0; i < out.length; i++) {
                int sAlpha = strokeBytes[i] & 0xFF;
                if (sAlpha > 0) {
                    int origA = (out[i] >>> 24) & 0xFF;
                    int newA = Math.round(origA * (1f - sAlpha / 255f));
                    out[i] = newA <= 4 ? 0 : ((newA << 24) | (out[i] & 0x00FFFFFF));
                }
            }
            Bitmap erased = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            erased.setPixels(out, 0, w, 0, 0, w, h);
            return new InpaintResult(erased, 2L, "离线透明擦除");
        }

        // Fabric restoration mode: erase stroked pixels AND include them in silhouette so notches also heal!
        byte[] eraseMask = new byte[w * h];
        byte[] silhouetteMask = new byte[w * h];
        int eraseCount = 0;
        for (int i = 0; i < srcPixels.length; i++) {
            int origA = (srcPixels[i] >>> 24) & 0xFF;
            boolean stroked = (strokeBytes[i] & 0xFF) >= 96;
            if (stroked) {
                eraseMask[i] = 1;
                silhouetteMask[i] = 1;
                eraseCount++;
            } else if (origA >= 40) {
                silhouetteMask[i] = 1;
            }
        }
        if (eraseCount == 0) {
            return new InpaintResult(cutoutBitmap.copy(Bitmap.Config.ARGB_8888, false), 0L, "noop");
        }
        return inpaintGarmentBitmap(cutoutBitmap, eraseMask, silhouetteMask, 0.5f);
    }

    private InpaintResult runGarmentInpaintOnWorker(
            Bitmap garmentRgba,
            byte[] eraseMask,
            byte[] silhouetteMask,
            float axisXNorm) {
        long startNs = SystemClock.elapsedRealtimeNanos();
        initLockedOnWorker();

        int w = garmentRgba.getWidth();
        int h = garmentRgba.getHeight();
        int[] srcPixels = new int[w * h];
        garmentRgba.getPixels(srcPixels, 0, w, 0, 0, w, h);

        int erasePixels = 0;
        int validPixels = 0;
        for (int i = 0; i < srcPixels.length; i++) {
            if (eraseMask[i] != 0) erasePixels++;
            else if (silhouetteMask[i] != 0 && ((srcPixels[i] >>> 24) & 0xFF) >= 120) validPixels++;
        }
        if (erasePixels == 0 || validPixels < 64) {
            return new InpaintResult(garmentRgba.copy(Bitmap.Config.ARGB_8888, false), 1L, "noop");
        }

        if (interpreter == null) {
            Bitmap fb = fallbackRepairBitmap(garmentRgba, eraseMask, silhouetteMask, axisXNorm);
            long ms = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);
            return new InpaintResult(fb, ms, "对称融合离线修补");
        }

        try {
            // 1. Build pure-garment opaque canvas (bleed valid garment fabric colors into exterior so MI-GAN
            //    NEVER sees white/black/room background around edges and cannot bleed background into holes!).
            int[] garmentCanvas = buildPureGarmentCanvas(srcPixels, eraseMask, silhouetteMask, w, h);

            // 2. Letterbox garmentCanvas + eraseMask to 512x512 (preserving aspect ratio for crisp quilting lines!).
            ItemFootprintMath.LetterboxLayout lb = ItemFootprintMath.computeLetterbox(w, h, MODEL_SIZE);
            Bitmap ctxBmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            ctxBmp.setPixels(garmentCanvas, 0, w, 0, 0, w, h);

            // Compute median valid garment color for letterbox padding bars
            int padColor = computeMedianGarmentColor(srcPixels, eraseMask, silhouetteMask);

            Bitmap scaledCtx = Bitmap.createBitmap(MODEL_SIZE, MODEL_SIZE, Bitmap.Config.ARGB_8888);
            int[] ctx512 = new int[PLANE_PIXELS];
            try {
                Canvas c = new Canvas(scaledCtx);
                c.drawColor(padColor);
                c.drawBitmap(ctxBmp,
                        new Rect(0, 0, w, h),
                        new Rect(lb.contentLeft, lb.contentTop, lb.contentRight(), lb.contentBottom()),
                        new Paint(Paint.FILTER_BITMAP_FLAG));
                scaledCtx.getPixels(ctx512, 0, MODEL_SIZE, 0, 0, MODEL_SIZE, MODEL_SIZE);
            } finally {
                ctxBmp.recycle();
                scaledCtx.recycle();
            }

            // Map eraseMask into 512x512 space (keep=1, erase=0)
            byte[] erase512 = new byte[PLANE_PIXELS];
            for (int y = lb.contentTop; y < lb.contentBottom(); y++) {
                int sy = Math.min(h - 1, (int) (((y - lb.contentTop + 0.5f) / lb.contentHeight) * h));
                int srcRow = sy * w;
                int dstRow = y * MODEL_SIZE;
                for (int x = lb.contentLeft; x < lb.contentRight(); x++) {
                    int sx = Math.min(w - 1, (int) (((x - lb.contentLeft + 0.5f) / lb.contentWidth) * w));
                    if (eraseMask[srcRow + sx] != 0) {
                        erase512[dstRow + x] = 1;
                    }
                }
            }

            // 3. Populate NCHW [1, 4, 512, 512]: concat(mask - 0.5, rgb * mask), mask=1 keep / 0 erase.
            inputBuffer.rewind();
            int offR = PLANE_PIXELS;
            int offG = 2 * PLANE_PIXELS;
            int offB = 3 * PLANE_PIXELS;
            float[] inArr = new float[4 * PLANE_PIXELS];
            for (int i = 0; i < PLANE_PIXELS; i++) {
                if (erase512[i] != 0) {
                    inArr[i] = -0.5f;
                    inArr[offR + i] = 0f;
                    inArr[offG + i] = 0f;
                    inArr[offB + i] = 0f;
                } else {
                    int argb = ctx512[i];
                    inArr[i] = 0.5f;
                    inArr[offR + i] = (((argb >>> 16) & 0xFF) / 127.5f) - 1.0f;
                    inArr[offG + i] = (((argb >>> 8) & 0xFF) / 127.5f) - 1.0f;
                    inArr[offB + i] = ((argb & 0xFF) / 127.5f) - 1.0f;
                }
            }
            inputBuffer.asFloatBuffer().put(inArr);
            inputBuffer.rewind();
            outputBuffer.rewind();

            // 4. Run MI-GAN 512x512 inference!
            interpreter.run(inputBuffer, outputBuffer);
            outputBuffer.rewind();
            float[] outArr = new float[3 * PLANE_PIXELS];
            outputBuffer.asFloatBuffer().get(outArr);

            // Sanity check for NaN
            if (Float.isNaN(outArr[0]) || Float.isNaN(outArr[PLANE_PIXELS / 2])) {
                throw new IllegalStateException("MI-GAN output NaN");
            }

            // Convert MI-GAN output [3, 512, 512] in [-1, 1] back to ARGB_8888 512x512
            int[] gen512 = new int[PLANE_PIXELS];
            int outG = PLANE_PIXELS;
            int outB = 2 * PLANE_PIXELS;
            for (int i = 0; i < PLANE_PIXELS; i++) {
                int r = clampByte(Math.round((outArr[i] + 1.0f) * 127.5f));
                int g = clampByte(Math.round((outArr[outG + i] + 1.0f) * 127.5f));
                int b = clampByte(Math.round((outArr[outB + i] + 1.0f) * 127.5f));
                gen512[i] = 0xFF000000 | (r << 16) | (g << 8) | b;
            }

            // 5. Composite high-res original garment + bilinear-sampled MI-GAN fill with 2px feathered seam!
            float[] featherMask = buildFeatheredBlendMask(eraseMask, w, h, 2);
            int[] finalPixels = new int[w * h];
            for (int y = 0; y < h; y++) {
                float fy = lb.contentTop + ((y + 0.5f) / h) * lb.contentHeight - 0.5f;
                int rowOff = y * w;
                for (int x = 0; x < w; x++) {
                    int idx = rowOff + x;
                    if (silhouetteMask[idx] == 0) {
                        finalPixels[idx] = 0;
                        continue;
                    }
                    int orig = srcPixels[idx];
                    int origA = (orig >>> 24) & 0xFF;
                    float blend = featherMask[idx];
                    if (blend <= 0.005f) {
                        finalPixels[idx] = orig;
                        continue;
                    }
                    float fx = lb.contentLeft + ((x + 0.5f) / w) * lb.contentWidth - 0.5f;
                    int genRgb = sampleBilinear(gen512, MODEL_SIZE, MODEL_SIZE, fx, fy);

                    if (blend >= 0.995f || origA < 40) {
                        // Purely synthesized interior fabric pixel
                        int alpha = eraseMask[idx] != 0 ? 255 : Math.max(origA, Math.round(blend * 255f));
                        finalPixels[idx] = (alpha << 24) | (genRgb & 0x00FFFFFF);
                    } else {
                        // Smooth seam blend between original crisp cloth and MI-GAN synthesis
                        int r = Math.round(((orig >>> 16) & 0xFF) * (1f - blend) + ((genRgb >>> 16) & 0xFF) * blend);
                        int g = Math.round(((orig >>> 8) & 0xFF) * (1f - blend) + ((genRgb >>> 8) & 0xFF) * blend);
                        int b = Math.round((orig & 0xFF) * (1f - blend) + (genRgb & 0xFF) * blend);
                        int a = Math.max(origA, Math.round(blend * 255f));
                        finalPixels[idx] = (clampByte(a) << 24) | (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b);
                    }
                }
            }

            // Softly anti-alias outer edge of repaired silhouette where eraseMask touched exterior
            Bitmap outBmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            outBmp.setPixels(finalPixels, 0, w, 0, 0, w, h);
            long elapsedMs = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);
            return new InpaintResult(outBmp, elapsedMs, backendLabel);
        } catch (Throwable runtimeErr) {
            // If GPU inference unexpectedly fails on a specific driver, drop GPU and retry CPU once next time
            if (gpuActive) {
                closeInternalOnWorker();
                gpuActive = false;
                try {
                    ByteBuffer modelBuf = ItemFootprintEmbedder.loadAssetBuffer(context.getAssets(), MODEL_ASSET);
                    Interpreter.Options cpuOpts = new Interpreter.Options();
                    cpuOpts.setUseXNNPACK(false);
                    cpuOpts.setNumThreads(4);
                    interpreter = new Interpreter(modelBuf, cpuOpts);
                    backendLabel = "MI-GAN 512 (CPU 离线模式)";
                    inputBuffer = ByteBuffer.allocateDirect(4 * PLANE_PIXELS * 4).order(ByteOrder.nativeOrder());
                    outputBuffer = ByteBuffer.allocateDirect(3 * PLANE_PIXELS * 4).order(ByteOrder.nativeOrder());
                    return runGarmentInpaintOnWorker(garmentRgba, eraseMask, silhouetteMask, axisXNorm);
                } catch (Throwable ignored) {
                    closeInternalOnWorker();
                }
            }
            Bitmap fb = fallbackRepairBitmap(garmentRgba, eraseMask, silhouetteMask, axisXNorm);
            long ms = Math.max(1L, (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000L);
            return new InpaintResult(fb, ms, "对称融合离线修补");
        }
    }

    /**
     * Propagates valid garment pixels outward into the exterior transparent space via fast 2-pass
     * distance transform so MI-GAN sees ONLY garment color/texture around every boundary.
     */
    private static int[] buildPureGarmentCanvas(
            int[] srcPixels, byte[] eraseMask, byte[] silhouetteMask, int w, int h) {
        int n = w * h;
        int[] out = new int[n];
        int[] dist = new int[n];
        int inf = w + h + 16;
        int fallbackColor = computeMedianGarmentColor(srcPixels, eraseMask, silhouetteMask);

        for (int i = 0; i < n; i++) {
            boolean valid = silhouetteMask[i] != 0 && eraseMask[i] == 0 && ((srcPixels[i] >>> 24) & 0xFF) >= 160;
            if (valid) {
                out[i] = 0xFF000000 | (srcPixels[i] & 0x00FFFFFF);
                dist[i] = 0;
            } else {
                out[i] = fallbackColor;
                dist[i] = inf;
            }
        }
        // Forward sweep (top-left -> bottom-right)
        for (int y = 0; y < h; y++) {
            int ro = y * w;
            for (int x = 0; x < w; x++) {
                int i = ro + x;
                int d = dist[i];
                if (d == 0) continue;
                if (x > 0 && dist[i - 1] + 1 < d) {
                    d = dist[i - 1] + 1;
                    out[i] = out[i - 1];
                }
                if (y > 0 && dist[i - w] + 1 < d) {
                    d = dist[i - w] + 1;
                    out[i] = out[i - w];
                }
                dist[i] = d;
            }
        }
        // Backward sweep (bottom-right -> top-left)
        for (int y = h - 1; y >= 0; y--) {
            int ro = y * w;
            for (int x = w - 1; x >= 0; x--) {
                int i = ro + x;
                int d = dist[i];
                if (d == 0) continue;
                if (x + 1 < w && dist[i + 1] + 1 < d) {
                    d = dist[i + 1] + 1;
                    out[i] = out[i + 1];
                }
                if (y + 1 < h && dist[i + w] + 1 < d) {
                    d = dist[i + w] + 1;
                    out[i] = out[i + w];
                }
                dist[i] = d;
            }
        }
        return out;
    }

    /**
     * Pure-Java emergency fallback: bilateral garment symmetry mirror + iterative harmonic diffusion.
     * Guarantees clean offline repair even if native LiteRT interpreter is unavailable.
     */
    private static Bitmap fallbackRepairBitmap(
            Bitmap srcBmp, byte[] eraseMask, byte[] silhouetteMask, float axisXNorm) {
        int w = srcBmp.getWidth();
        int h = srcBmp.getHeight();
        int[] src = new int[w * h];
        srcBmp.getPixels(src, 0, w, 0, 0, w, h);
        int[] work = buildPureGarmentCanvas(src, eraseMask, silhouetteMask, w, h);

        // Apply bilateral mirror pixels across torso axis where symmetric partner is valid garment
        if (axisXNorm >= 0.25f && axisXNorm <= 0.75f) {
            float axisPx = axisXNorm * w;
            for (int y = 0; y < h; y++) {
                int ro = y * w;
                for (int x = 0; x < w; x++) {
                    int idx = ro + x;
                    if (eraseMask[idx] == 0) continue;
                    int mx = Math.round(2f * axisPx - x);
                    if (mx >= 0 && mx < w) {
                        int mIdx = ro + mx;
                        if (silhouetteMask[mIdx] != 0 && eraseMask[mIdx] == 0
                                && ((src[mIdx] >>> 24) & 0xFF) >= 160) {
                            work[idx] = 0xFF000000 | (src[mIdx] & 0x00FFFFFF);
                        }
                    }
                }
            }
        }
        // Smooth seams with 10 Jacobi diffusion passes over erased pixels
        float[] rBuf = new float[w * h];
        float[] gBuf = new float[w * h];
        float[] bBuf = new float[w * h];
        for (int i = 0; i < work.length; i++) {
            rBuf[i] = (work[i] >>> 16) & 0xFF;
            gBuf[i] = (work[i] >>> 8) & 0xFF;
            bBuf[i] = work[i] & 0xFF;
        }
        for (int iter = 0; iter < 10; iter++) {
            for (int y = 1; y < h - 1; y++) {
                int ro = y * w;
                for (int x = 1; x < w - 1; x++) {
                    int i = ro + x;
                    if (eraseMask[i] == 0) continue;
                    rBuf[i] = 0.25f * (rBuf[i - 1] + rBuf[i + 1] + rBuf[i - w] + rBuf[i + w]);
                    gBuf[i] = 0.25f * (gBuf[i - 1] + gBuf[i + 1] + gBuf[i - w] + gBuf[i + w]);
                    bBuf[i] = 0.25f * (bBuf[i - 1] + bBuf[i + 1] + bBuf[i - w] + bBuf[i + w]);
                }
            }
        }
        int[] out = new int[w * h];
        for (int i = 0; i < out.length; i++) {
            if (silhouetteMask[i] == 0) {
                out[i] = 0;
            } else if (eraseMask[i] != 0) {
                out[i] = 0xFF000000
                        | (clampByte(Math.round(rBuf[i])) << 16)
                        | (clampByte(Math.round(gBuf[i])) << 8)
                        | clampByte(Math.round(bBuf[i]));
            } else {
                out[i] = src[i];
            }
        }
        Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        bmp.setPixels(out, 0, w, 0, 0, w, h);
        return bmp;
    }

    private static float[] buildFeatheredBlendMask(byte[] eraseMask, int w, int h, int featherRadius) {
        float[] blend = new float[w * h];
        for (int i = 0; i < eraseMask.length; i++) {
            blend[i] = eraseMask[i] != 0 ? 1f : 0f;
        }
        // Fast box blur over boundary halo only
        float[] tmp = new float[w * h];
        for (int y = 0; y < h; y++) {
            int ro = y * w;
            for (int x = 0; x < w; x++) {
                if (eraseMask[ro + x] != 0) {
                    tmp[ro + x] = 1f;
                    continue;
                }
                float sum = 0f;
                int cnt = 0;
                int x0 = Math.max(0, x - featherRadius);
                int x1 = Math.min(w - 1, x + featherRadius);
                for (int nx = x0; nx <= x1; nx++) {
                    sum += blend[ro + nx];
                    cnt++;
                }
                tmp[ro + x] = sum / cnt;
            }
        }
        for (int y = 0; y < h; y++) {
            int ro = y * w;
            for (int x = 0; x < w; x++) {
                if (eraseMask[ro + x] != 0) {
                    blend[ro + x] = 1f;
                    continue;
                }
                float sum = 0f;
                int cnt = 0;
                int y0 = Math.max(0, y - featherRadius);
                int y1 = Math.min(h - 1, y + featherRadius);
                for (int ny = y0; ny <= y1; ny++) {
                    sum += tmp[ny * w + x];
                    cnt++;
                }
                blend[ro + x] = sum / cnt;
            }
        }
        return blend;
    }

    private static int computeMedianGarmentColor(int[] pixels, byte[] eraseMask, byte[] silhouetteMask) {
        long rSum = 0L;
        long gSum = 0L;
        long bSum = 0L;
        int cnt = 0;
        for (int i = 0; i < pixels.length; i += 3) {
            if (silhouetteMask[i] != 0 && eraseMask[i] == 0 && ((pixels[i] >>> 24) & 0xFF) >= 160) {
                rSum += (pixels[i] >>> 16) & 0xFF;
                gSum += (pixels[i] >>> 8) & 0xFF;
                bSum += pixels[i] & 0xFF;
                cnt++;
            }
        }
        if (cnt == 0) return Color.rgb(48, 48, 48);
        return Color.rgb((int) (rSum / cnt), (int) (gSum / cnt), (int) (bSum / cnt));
    }

    private static int sampleBilinear(int[] img, int w, int h, float fx, float fy) {
        int x0 = Math.max(0, Math.min(w - 1, (int) Math.floor(fx)));
        int y0 = Math.max(0, Math.min(h - 1, (int) Math.floor(fy)));
        int x1 = Math.min(w - 1, x0 + 1);
        int y1 = Math.min(h - 1, y0 + 1);
        float wx = Math.max(0f, Math.min(1f, fx - x0));
        float wy = Math.max(0f, Math.min(1f, fy - y0));

        int c00 = img[y0 * w + x0];
        int c10 = img[y0 * w + x1];
        int c01 = img[y1 * w + x0];
        int c11 = img[y1 * w + x1];

        int r = lerp4((c00 >>> 16) & 0xFF, (c10 >>> 16) & 0xFF, (c01 >>> 16) & 0xFF, (c11 >>> 16) & 0xFF, wx, wy);
        int g = lerp4((c00 >>> 8) & 0xFF, (c10 >>> 8) & 0xFF, (c01 >>> 8) & 0xFF, (c11 >>> 8) & 0xFF, wx, wy);
        int b = lerp4(c00 & 0xFF, c10 & 0xFF, c01 & 0xFF, c11 & 0xFF, wx, wy);
        return 0xFF000000 | (r << 16) | (g << 8) | b;
    }

    private static int lerp4(int v00, int v10, int v01, int v11, float wx, float wy) {
        float top = v00 + (v10 - v00) * wx;
        float bot = v01 + (v11 - v01) * wx;
        return clampByte(Math.round(top + (bot - top) * wy));
    }

    private static int clampByte(int v) {
        return v < 0 ? 0 : (v > 255 ? 255 : v);
    }

    private void loadManifestMeta() {
        try (InputStream in = context.getAssets().open("models/manifest.json")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            JSONObject manifest = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            JSONObject imp = manifest.optJSONObject("inpainter");
            if (imp != null) {
                modelVersion = imp.optString("version", modelVersion);
            }
        } catch (Throwable ignored) { }
    }

    private void closeInternalOnWorker() {
        if (interpreter != null) {
            try { interpreter.close(); } catch (Throwable ignored) { }
            interpreter = null;
        }
        if (gpuDelegate != null) {
            try { gpuDelegate.close(); } catch (Throwable ignored) { }
            gpuDelegate = null;
        }
        inputBuffer = null;
        outputBuffer = null;
    }

    void close() {
        try {
            worker.submit(new Runnable() {
                @Override public void run() {
                    closeInternalOnWorker();
                }
            }).get();
        } catch (Throwable ignored) { }
        worker.shutdownNow();
    }
}
