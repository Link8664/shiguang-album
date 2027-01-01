package cn.shiguang.album;

import android.graphics.SurfaceTexture;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLExt;
import android.opengl.EGLSurface;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.os.Build;
import android.view.Surface;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.Locale;

/**
 * Normalizes WebView MediaRecorder video exports into standard non-fragmented H.264 MP4 files
 * that WeChat and Android gallery pickers reliably accept and play.
 */
final class Mp4CompatibilityFixer {
    private static final int BOX_SCAN_LIMIT_BYTES = 16 * 1024 * 1024;
    private static final long MIN_FRAME_STEP_US = 1_000L;
    private static final long DEFAULT_FRAME_STEP_US = 41_667L; // ~24 fps fallback
    private static final int EGL_RECORDABLE_ANDROID = 0x3142;

    static final class NormalizedVideo {
        final File file;
        final String mime;
        final boolean replaced;
        final long durationMs;
        final int width;
        final int height;

        NormalizedVideo(File file, String mime, boolean replaced, long durationMs, int width, int height) {
            this.file = file;
            this.mime = mime;
            this.replaced = replaced;
            this.durationMs = durationMs;
            this.width = width;
            this.height = height;
        }
    }

    static final class VideoProbe {
        final long durationMs;
        final int width;
        final int height;

        VideoProbe(long durationMs, int width, int height) {
            this.durationMs = durationMs;
            this.width = width;
            this.height = height;
        }
    }

    private Mp4CompatibilityFixer() { }

    static VideoProbe probe(File file) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(file.getAbsolutePath());
            long duration = parsePositiveLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            int width = (int) parsePositiveLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            int height = (int) parsePositiveLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            int rotation = (int) parsePositiveLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION));
            if (rotation == 90 || rotation == 270) {
                int tmp = width;
                width = height;
                height = tmp;
            }
            return new VideoProbe(duration, width, height);
        } catch (RuntimeException ignored) {
            return new VideoProbe(0L, 0, 0);
        } finally {
            try { retriever.release(); } catch (RuntimeException | IOException ignored) { }
        }
    }

    /**
     * Ensures an exported video is a standard non-fragmented MP4 with a valid moov header and
     * H.264 (AVC) video track. If the input is already a valid standard H.264 MP4, returns it as-is.
     */
    static NormalizedVideo normalize(File source, String mime, File workingDir) {
        if (source == null || !source.isFile() || mime == null || !mime.startsWith("video/")) {
            return new NormalizedVideo(source, mime, false, 0L, 0, 0);
        }
        MediaExtractor extractor = new MediaExtractor();
        int videoTrack = -1;
        int audioTrack = -1;
        String videoMime = null;
        String audioMime = null;
        int sourceWidth = 0;
        int sourceHeight = 0;
        int frameRate = 24;
        try {
            extractor.setDataSource(source.getAbsolutePath());
            int trackCount = extractor.getTrackCount();
            for (int i = 0; i < trackCount; i++) {
                MediaFormat fmt = extractor.getTrackFormat(i);
                String trackMime = fmt.getString(MediaFormat.KEY_MIME);
                if (trackMime == null) continue;
                String lower = trackMime.toLowerCase(Locale.ROOT);
                if (videoTrack < 0 && lower.startsWith("video/")) {
                    videoTrack = i;
                    videoMime = lower;
                    if (fmt.containsKey(MediaFormat.KEY_WIDTH)) sourceWidth = fmt.getInteger(MediaFormat.KEY_WIDTH);
                    if (fmt.containsKey(MediaFormat.KEY_HEIGHT)) sourceHeight = fmt.getInteger(MediaFormat.KEY_HEIGHT);
                    if (fmt.containsKey(MediaFormat.KEY_FRAME_RATE)) {
                        try { frameRate = Math.max(10, Math.min(30, fmt.getInteger(MediaFormat.KEY_FRAME_RATE))); }
                        catch (ClassCastException ignored) {
                            try { frameRate = Math.max(10, Math.min(30, Math.round(fmt.getFloat(MediaFormat.KEY_FRAME_RATE)))); }
                            catch (RuntimeException ignored2) { }
                        }
                    }
                } else if (audioTrack < 0 && lower.startsWith("audio/")) {
                    audioTrack = i;
                    audioMime = lower;
                }
            }
        } catch (IOException | RuntimeException ignored) {
            extractor.release();
            VideoProbe fallback = probe(source);
            return new NormalizedVideo(source, mime, false, fallback.durationMs, fallback.width, fallback.height);
        } finally {
            try { extractor.release(); } catch (RuntimeException ignored) { }
        }

        boolean isMp4 = "video/mp4".equals(mime);
        boolean isAvc = MediaFormat.MIMETYPE_VIDEO_AVC.equals(videoMime);
        boolean audioCompatible = audioTrack < 0
                || MediaFormat.MIMETYPE_AUDIO_AAC.equals(audioMime);
        boolean fragmented = isMp4 && isFragmentedMp4(source);
        boolean evenDimensions = sourceWidth > 0 && sourceHeight > 0
                && (sourceWidth % 2 == 0) && (sourceHeight % 2 == 0);
        VideoProbe initialProbe = probe(source);

        if (isMp4 && isAvc && audioCompatible && !fragmented && evenDimensions && initialProbe.durationMs > 0L) {
            return new NormalizedVideo(source, "video/mp4", false,
                    initialProbe.durationMs, initialProbe.width, initialProbe.height);
        }

        if (!workingDir.isDirectory() && !workingDir.mkdirs()) {
            return new NormalizedVideo(source, mime, false, initialProbe.durationMs, initialProbe.width, initialProbe.height);
        }

        // Fast path: H.264 stream inside fMP4 or WebM -> lossless remux into standard non-fragmented MP4.
        if (videoTrack >= 0 && isAvc && evenDimensions) {
            File remuxed = null;
            try {
                remuxed = File.createTempFile("poster-remux-", ".mp4", workingDir);
                remuxToStandardMp4(source, remuxed, videoTrack, audioCompatible ? audioTrack : -1);
                VideoProbe remuxProbe = probe(remuxed);
                if (remuxed.isFile() && remuxed.length() > 1024 && remuxProbe.durationMs > 0L
                        && !isFragmentedMp4(remuxed)) {
                    return new NormalizedVideo(remuxed, "video/mp4", true,
                            remuxProbe.durationMs,
                            remuxProbe.width > 0 ? remuxProbe.width : sourceWidth,
                            remuxProbe.height > 0 ? remuxProbe.height : sourceHeight);
                }
                remuxed.delete();
            } catch (IOException | RuntimeException ignored) {
                if (remuxed != null) remuxed.delete();
            }
        }

        // Fallback path: non-AVC codec (e.g. VP8/VP9/AV1 in MP4/WebM), odd dimensions, or remux failure ->
        // hardware transcode to baseline/main H.264 standard MP4 so WeChat always accepts it.
        if (videoTrack >= 0) {
            File transcoded = null;
            try {
                transcoded = File.createTempFile("poster-h264-", ".mp4", workingDir);
                transcodeToStandardAvcMp4(source, transcoded, videoTrack, frameRate);
                VideoProbe transcodedProbe = probe(transcoded);
                if (transcoded.isFile() && transcoded.length() > 1024 && transcodedProbe.durationMs > 0L) {
                    return new NormalizedVideo(transcoded, "video/mp4", true,
                            transcodedProbe.durationMs,
                            transcodedProbe.width > 0 ? transcodedProbe.width : even(sourceWidth),
                            transcodedProbe.height > 0 ? transcodedProbe.height : even(sourceHeight));
                }
                transcoded.delete();
            } catch (IOException | RuntimeException ignored) {
                if (transcoded != null) transcoded.delete();
            }
        }

        return new NormalizedVideo(source, mime, false, initialProbe.durationMs, initialProbe.width, initialProbe.height);
    }

    /**
     * Scans top-level ISO BMFF boxes for 'moof' or 'mvex' (fragmented MP4 produced by Chromium MediaRecorder)
     * or missing 'moov'.
     */
    static boolean isFragmentedMp4(File file) {
        long fileLength = file.length();
        if (fileLength < 16) return true;
        boolean sawMoov = false;
        long offset = 0L;
        byte[] header = new byte[16];
        try (FileInputStream input = new FileInputStream(file)) {
            int boxes = 0;
            while (offset + 8 <= fileLength && boxes < 512) {
                boxes++;
                int read = readFully(input, header, 8);
                if (read < 8) break;
                long size = readUInt32(header, 0);
                String type = new String(header, 4, 4, java.nio.charset.StandardCharsets.US_ASCII);
                long headerSize = 8L;
                if (size == 1L) {
                    if (readFully(input, header, 8) < 8) break;
                    size = readUInt64(header, 0);
                    headerSize = 16L;
                } else if (size == 0L) {
                    size = fileLength - offset;
                }
                if ("moof".equals(type) || "sidx".equals(type)) return true;
                if ("moov".equals(type)) {
                    sawMoov = true;
                    // Check if moov contains mvex (movie extends box, definitive sign of fMP4).
                    long payloadSize = size - headerSize;
                    if (payloadSize > 0 && payloadSize <= BOX_SCAN_LIMIT_BYTES) {
                        byte[] moovData = new byte[(int) payloadSize];
                        if (readFully(input, moovData, moovData.length) == moovData.length) {
                            if (containsChildBox(moovData, "mvex")) return true;
                        }
                        offset += size;
                        continue;
                    }
                }
                if (size < headerSize || offset + size > fileLength) break;
                long toSkip = size - headerSize;
                if (!skipFully(input, toSkip)) break;
                offset += size;
            }
        } catch (IOException ignored) {
            return true;
        }
        return !sawMoov;
    }

    private static boolean containsChildBox(byte[] parentPayload, String targetType) {
        int pos = 0;
        int len = parentPayload.length;
        while (pos + 8 <= len) {
            long size = readUInt32(parentPayload, pos);
            int headerLen = 8;
            if (size == 1L && pos + 16 <= len) {
                size = readUInt64(parentPayload, pos + 8);
                headerLen = 16;
            } else if (size == 0L) {
                size = len - pos;
            }
            if (parentPayload[pos + 4] == targetType.charAt(0)
                    && parentPayload[pos + 5] == targetType.charAt(1)
                    && parentPayload[pos + 6] == targetType.charAt(2)
                    && parentPayload[pos + 7] == targetType.charAt(3)) {
                return true;
            }
            if (size < headerLen || pos + size > len) break;
            pos += (int) size;
        }
        return false;
    }

    private static void remuxToStandardMp4(File source, File target, int videoTrackIndex, int audioTrackIndex)
            throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        MediaMuxer muxer = null;
        boolean muxerStarted = false;
        try {
            extractor.setDataSource(source.getAbsolutePath());
            MediaFormat videoFormat = extractor.getTrackFormat(videoTrackIndex);
            muxer = new MediaMuxer(target.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int muxVideoTrack = muxer.addTrack(videoFormat);
            int muxAudioTrack = -1;
            if (audioTrackIndex >= 0) {
                try {
                    muxAudioTrack = muxer.addTrack(extractor.getTrackFormat(audioTrackIndex));
                } catch (RuntimeException ignored) {
                    audioTrackIndex = -1;
                }
            }
            if (videoFormat.containsKey(MediaFormat.KEY_ROTATION)) {
                muxer.setOrientationHint(videoFormat.getInteger(MediaFormat.KEY_ROTATION));
            }
            muxer.start();
            muxerStarted = true;

            int bufferSize = 2 * 1024 * 1024;
            if (videoFormat.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                bufferSize = Math.max(bufferSize, videoFormat.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
            }
            ByteBuffer buffer = ByteBuffer.allocateDirect(bufferSize);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

            int videoSamples = copyTrack(extractor, videoTrackIndex, muxer, muxVideoTrack, buffer, info);
            if (videoSamples <= 0) throw new IOException("No video samples extracted");
            if (audioTrackIndex >= 0 && muxAudioTrack >= 0) {
                copyTrack(extractor, audioTrackIndex, muxer, muxAudioTrack, buffer, info);
            }
            muxer.stop();
            muxerStarted = false;
        } finally {
            try { extractor.release(); } catch (RuntimeException ignored) { }
            if (muxer != null) {
                if (muxerStarted) try { muxer.stop(); } catch (RuntimeException ignored) { }
                try { muxer.release(); } catch (RuntimeException ignored) { }
            }
        }
    }

    private static int copyTrack(MediaExtractor extractor, int srcTrack, MediaMuxer muxer, int dstTrack,
            ByteBuffer buffer, MediaCodec.BufferInfo info) {
        extractor.selectTrack(srcTrack);
        extractor.seekTo(0, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
        long firstPts = -1L;
        long lastWrittenPts = -1L;
        int samples = 0;
        while (true) {
            buffer.clear();
            int size = extractor.readSampleData(buffer, 0);
            if (size < 0) break;
            long rawPts = extractor.getSampleTime();
            if (rawPts < 0L) rawPts = lastWrittenPts < 0L ? 0L : lastWrittenPts + DEFAULT_FRAME_STEP_US;
            if (firstPts < 0L) firstPts = rawPts;
            long normalizedPts = Math.max(0L, rawPts - firstPts);
            if (lastWrittenPts >= 0L && normalizedPts <= lastWrittenPts) {
                normalizedPts = lastWrittenPts + MIN_FRAME_STEP_US;
            }
            int sampleFlags = extractor.getSampleFlags();
            int codecFlags = 0;
            if ((sampleFlags & MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                codecFlags |= MediaCodec.BUFFER_FLAG_KEY_FRAME;
            }
            if ((sampleFlags & MediaExtractor.SAMPLE_FLAG_PARTIAL_FRAME) != 0) {
                codecFlags |= MediaCodec.BUFFER_FLAG_PARTIAL_FRAME;
            }
            info.offset = 0;
            info.size = size;
            info.presentationTimeUs = normalizedPts;
            info.flags = codecFlags;
            buffer.position(0).limit(size);
            muxer.writeSampleData(dstTrack, buffer, info);
            lastWrittenPts = normalizedPts;
            samples++;
            if (!extractor.advance()) break;
        }
        extractor.unselectTrack(srcTrack);
        return samples;
    }

    private static void transcodeToStandardAvcMp4(File source, File target, int videoTrackIndex, int fps)
            throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec decoder = null;
        MediaCodec encoder = null;
        MediaMuxer muxer = null;
        Surface encoderSurface = null;
        Surface decoderSurface = null;
        OesTranscodeSurface oesSurface = null;
        boolean decoderStarted = false;
        boolean encoderStarted = false;
        boolean muxerStarted = false;
        try {
            extractor.setDataSource(source.getAbsolutePath());
            MediaFormat inputFormat = extractor.getTrackFormat(videoTrackIndex);
            String inputMime = inputFormat.getString(MediaFormat.KEY_MIME);
            if (inputMime == null) throw new IOException("Missing video MIME");
            int inWidth = inputFormat.getInteger(MediaFormat.KEY_WIDTH);
            int inHeight = inputFormat.getInteger(MediaFormat.KEY_HEIGHT);
            int outWidth = even(Math.max(2, Math.min(1440, inWidth)));
            int outHeight = even(Math.max(2, Math.min(2560, inHeight)));
            int safeFps = Math.max(12, Math.min(30, fps));

            MediaFormat outputFormat = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, outWidth, outHeight);
            outputFormat.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            outputFormat.setInteger(MediaFormat.KEY_FRAME_RATE, safeFps);
            outputFormat.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
            int bitRate = Math.max(1_200_000, Math.min(8_000_000, outWidth * outHeight * 4));
            outputFormat.setInteger(MediaFormat.KEY_BIT_RATE, bitRate);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                outputFormat.setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileMain);
                outputFormat.setInteger(MediaFormat.KEY_LEVEL, MediaCodecInfo.CodecProfileLevel.AVCLevel41);
            }

            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
            try {
                encoder.configure(outputFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            } catch (RuntimeException profileRejected) {
                // Retry without explicit profile/level for broader device encoder compatibility.
                MediaFormat fallbackFormat = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, outWidth, outHeight);
                fallbackFormat.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
                fallbackFormat.setInteger(MediaFormat.KEY_FRAME_RATE, safeFps);
                fallbackFormat.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
                fallbackFormat.setInteger(MediaFormat.KEY_BIT_RATE, bitRate);
                encoder.reset();
                encoder.configure(fallbackFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            }
            encoderSurface = encoder.createInputSurface();
            encoder.start();
            encoderStarted = true;

            oesSurface = new OesTranscodeSurface(encoderSurface, outWidth, outHeight);
            decoderSurface = oesSurface.decoderSurface();

            decoder = MediaCodec.createDecoderByType(inputMime);
            decoder.configure(inputFormat, decoderSurface, null, 0);
            decoder.start();
            decoderStarted = true;

            muxer = new MediaMuxer(target.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            if (inputFormat.containsKey(MediaFormat.KEY_ROTATION)) {
                muxer.setOrientationHint(inputFormat.getInteger(MediaFormat.KEY_ROTATION));
            }
            extractor.selectTrack(videoTrackIndex);

            MediaCodec.BufferInfo decInfo = new MediaCodec.BufferInfo();
            MediaCodec.BufferInfo encInfo = new MediaCodec.BufferInfo();
            boolean inputDone = false;
            boolean decoderDone = false;
            boolean encoderDone = false;
            int muxTrack = -1;
            int encodedSamples = 0;
            long firstPtsUs = -1L;
            long lastPtsUs = -1L;
            long deadlineMs = System.currentTimeMillis() + 45_000L;

            while (!encoderDone && System.currentTimeMillis() < deadlineMs) {
                if (!inputDone) {
                    int inIndex = decoder.dequeueInputBuffer(10_000);
                    if (inIndex >= 0) {
                        ByteBuffer inBuf = decoder.getInputBuffer(inIndex);
                        if (inBuf == null) throw new IOException("Decoder input buffer unavailable");
                        inBuf.clear();
                        int sampleSize = extractor.readSampleData(inBuf, 0);
                        if (sampleSize < 0) {
                            decoder.queueInputBuffer(inIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            long pts = Math.max(0L, extractor.getSampleTime());
                            decoder.queueInputBuffer(inIndex, 0, sampleSize, pts, 0);
                            extractor.advance();
                        }
                    }
                }

                if (!decoderDone) {
                    int decStatus = decoder.dequeueOutputBuffer(decInfo, 10_000);
                    if (decStatus >= 0) {
                        boolean render = decInfo.size > 0;
                        boolean eos = (decInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                        long ptsUs = Math.max(0L, decInfo.presentationTimeUs);
                        decoder.releaseOutputBuffer(decStatus, render);
                        if (render) {
                            if (firstPtsUs < 0L) firstPtsUs = ptsUs;
                            long normUs = Math.max(0L, ptsUs - firstPtsUs);
                            if (lastPtsUs >= 0L && normUs <= lastPtsUs) normUs = lastPtsUs + MIN_FRAME_STEP_US;
                            lastPtsUs = normUs;
                            if (oesSurface.awaitNewImage(2_500)) {
                                oesSurface.drawFrame(normUs * 1_000L);
                            }
                        }
                        if (eos) {
                            decoderDone = true;
                            encoder.signalEndOfInputStream();
                        }
                    }
                }

                while (true) {
                    int encStatus = encoder.dequeueOutputBuffer(encInfo, decoderDone ? 10_000 : 0);
                    if (encStatus == MediaCodec.INFO_TRY_AGAIN_LATER) {
                        break;
                    } else if (encStatus == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        if (muxTrack >= 0) throw new IOException("Encoder output format changed twice");
                        muxTrack = muxer.addTrack(encoder.getOutputFormat());
                        muxer.start();
                        muxerStarted = true;
                    } else if (encStatus >= 0) {
                        try {
                            if (encInfo.size > 0 && (encInfo.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
                                ByteBuffer outBuf = encoder.getOutputBuffer(encStatus);
                                if (outBuf != null && muxTrack >= 0) {
                                    outBuf.position(encInfo.offset).limit(encInfo.offset + encInfo.size);
                                    muxer.writeSampleData(muxTrack, outBuf, encInfo);
                                    encodedSamples++;
                                }
                            }
                        } finally {
                            encoder.releaseOutputBuffer(encStatus, false);
                        }
                        if ((encInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            encoderDone = true;
                            break;
                        }
                    }
                }
            }

            if (encodedSamples <= 0 || !muxerStarted) throw new IOException("Transcode produced no frames");
            muxer.stop();
            muxerStarted = false;
        } finally {
            try { extractor.release(); } catch (RuntimeException ignored) { }
            if (decoder != null) {
                if (decoderStarted) try { decoder.stop(); } catch (RuntimeException ignored) { }
                try { decoder.release(); } catch (RuntimeException ignored) { }
            }
            if (encoder != null) {
                if (encoderStarted) try { encoder.stop(); } catch (RuntimeException ignored) { }
                try { encoder.release(); } catch (RuntimeException ignored) { }
            }
            if (oesSurface != null) oesSurface.release();
            if (decoderSurface != null) try { decoderSurface.release(); } catch (RuntimeException ignored) { }
            if (encoderSurface != null) try { encoderSurface.release(); } catch (RuntimeException ignored) { }
            if (muxer != null) {
                if (muxerStarted) try { muxer.stop(); } catch (RuntimeException ignored) { }
                try { muxer.release(); } catch (RuntimeException ignored) { }
            }
        }
    }

    /** Minimal OpenGL ES 2.0 SurfaceTexture -> MediaCodec encoder Surface renderer. */
    private static final class OesTranscodeSurface implements SurfaceTexture.OnFrameAvailableListener {
        private static final float[] QUAD = {
                -1f, -1f, 0f, 0f,
                 1f, -1f, 1f, 0f,
                -1f,  1f, 0f, 1f,
                 1f,  1f, 1f, 1f,
        };
        private final Object frameLock = new Object();
        private final float[] stMatrix = new float[16];
        private final FloatBuffer vertices;
        private final int width;
        private final int height;
        private EGLDisplay display = EGL14.EGL_NO_DISPLAY;
        private EGLContext context = EGL14.EGL_NO_CONTEXT;
        private EGLSurface surface = EGL14.EGL_NO_SURFACE;
        private int program;
        private int textureId;
        private int uStMatrix;
        private SurfaceTexture surfaceTexture;
        private android.os.HandlerThread callbackThread;
        private Surface decoderSurface;
        private boolean frameAvailable;

        OesTranscodeSurface(Surface encoderSurface, int width, int height) throws IOException {
            this.width = width;
            this.height = height;
            this.vertices = ByteBuffer.allocateDirect(QUAD.length * Float.BYTES)
                    .order(ByteOrder.nativeOrder()).asFloatBuffer();
            this.vertices.put(QUAD).position(0);
            try {
                display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
                int[] version = new int[2];
                if (display == EGL14.EGL_NO_DISPLAY || !EGL14.eglInitialize(display, version, 0, version, 1)) {
                    throw new IOException("EGL init failed");
                }
                int[] attrs = {
                        EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
                        EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                        EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
                        EGL_RECORDABLE_ANDROID, 1,
                        EGL14.EGL_NONE
                };
                EGLConfig[] configs = new EGLConfig[1];
                int[] num = new int[1];
                if (!EGL14.eglChooseConfig(display, attrs, 0, configs, 0, 1, num, 0) || num[0] == 0) {
                    throw new IOException("EGL config unavailable");
                }
                context = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT,
                        new int[]{EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE}, 0);
                surface = EGL14.eglCreateWindowSurface(display, configs[0], encoderSurface,
                        new int[]{EGL14.EGL_NONE}, 0);
                if (context == EGL14.EGL_NO_CONTEXT || surface == EGL14.EGL_NO_SURFACE
                        || !EGL14.eglMakeCurrent(display, surface, surface, context)) {
                    throw new IOException("EGL makeCurrent failed");
                }

                String vs = "uniform mat4 uSTMatrix;\n"
                        + "attribute vec2 aPos;\n"
                        + "attribute vec2 aTex;\n"
                        + "varying vec2 vTex;\n"
                        + "void main() {\n"
                        + "  gl_Position = vec4(aPos, 0.0, 1.0);\n"
                        + "  vTex = (uSTMatrix * vec4(aTex, 0.0, 1.0)).xy;\n"
                        + "}\n";
                String fs = "#extension GL_OES_EGL_image_external : require\n"
                        + "precision mediump float;\n"
                        + "varying vec2 vTex;\n"
                        + "uniform samplerExternalOES sTex;\n"
                        + "void main() { gl_FragColor = texture2D(sTex, vTex); }\n";
                int vShader = compile(GLES20.GL_VERTEX_SHADER, vs);
                int fShader = compile(GLES20.GL_FRAGMENT_SHADER, fs);
                program = GLES20.glCreateProgram();
                GLES20.glAttachShader(program, vShader);
                GLES20.glAttachShader(program, fShader);
                GLES20.glLinkProgram(program);
                GLES20.glDeleteShader(vShader);
                GLES20.glDeleteShader(fShader);
                int[] linked = new int[1];
                GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, linked, 0);
                if (linked[0] == 0) throw new IOException("OES shader link failed");

                uStMatrix = GLES20.glGetUniformLocation(program, "uSTMatrix");
                int[] tex = new int[1];
                GLES20.glGenTextures(1, tex, 0);
                textureId = tex[0];
                GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId);
                GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
                GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
                GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
                GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);

                callbackThread = new android.os.HandlerThread("poster-transcode-st");
                callbackThread.start();
                surfaceTexture = new SurfaceTexture(textureId);
                surfaceTexture.setOnFrameAvailableListener(this, new android.os.Handler(callbackThread.getLooper()));
                decoderSurface = new Surface(surfaceTexture);
            } catch (IOException | RuntimeException failure) {
                release();
                throw failure;
            }
        }

        Surface decoderSurface() {
            return decoderSurface;
        }

        @Override public void onFrameAvailable(SurfaceTexture st) {
            synchronized (frameLock) {
                frameAvailable = true;
                frameLock.notifyAll();
            }
        }

        boolean awaitNewImage(long timeoutMs) {
            long deadline = System.currentTimeMillis() + timeoutMs;
            synchronized (frameLock) {
                while (!frameAvailable) {
                    long remaining = deadline - System.currentTimeMillis();
                    if (remaining <= 0L) return false;
                    try { frameLock.wait(remaining); } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        return false;
                    }
                }
                frameAvailable = false;
            }
            surfaceTexture.updateTexImage();
            return true;
        }

        void drawFrame(long presentationNs) throws IOException {
            surfaceTexture.getTransformMatrix(stMatrix);
            GLES20.glViewport(0, 0, width, height);
            GLES20.glClearColor(0f, 0f, 0f, 1f);
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
            GLES20.glUseProgram(program);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId);
            GLES20.glUniformMatrix4fv(uStMatrix, 1, false, stMatrix, 0);
            int aPos = GLES20.glGetAttribLocation(program, "aPos");
            int aTex = GLES20.glGetAttribLocation(program, "aTex");
            vertices.position(0);
            GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 4 * Float.BYTES, vertices);
            GLES20.glEnableVertexAttribArray(aPos);
            vertices.position(2);
            GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 4 * Float.BYTES, vertices);
            GLES20.glEnableVertexAttribArray(aTex);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            if (!EGLExt.eglPresentationTimeANDROID(display, surface, presentationNs)
                    || !EGL14.eglSwapBuffers(display, surface)) {
                throw new IOException("EGL swapBuffers failed");
            }
        }

        void release() {
            if (surfaceTexture != null) {
                try { surfaceTexture.release(); } catch (RuntimeException ignored) { }
                surfaceTexture = null;
            }
            if (callbackThread != null) {
                try { callbackThread.quitSafely(); } catch (RuntimeException ignored) { }
                callbackThread = null;
            }
            if (display != EGL14.EGL_NO_DISPLAY) {
                EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
                if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface);
                if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context);
                EGL14.eglReleaseThread();
                EGL14.eglTerminate(display);
                display = EGL14.EGL_NO_DISPLAY;
            }
        }

        private static int compile(int type, String src) throws IOException {
            int shader = GLES20.glCreateShader(type);
            GLES20.glShaderSource(shader, src);
            GLES20.glCompileShader(shader);
            int[] ok = new int[1];
            GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, ok, 0);
            if (ok[0] == 0) throw new IOException("OES shader compile failed");
            return shader;
        }
    }

    private static int even(int value) {
        return Math.max(2, value & ~1);
    }

    private static long parsePositiveLong(String value) {
        if (value == null) return 0L;
        try {
            long parsed = Long.parseLong(value.trim());
            return parsed > 0L ? parsed : 0L;
        } catch (NumberFormatException ignored) {
            return 0L;
        }
    }

    private static int readFully(FileInputStream input, byte[] buffer, int length) throws IOException {
        int total = 0;
        while (total < length) {
            int n = input.read(buffer, total, length - total);
            if (n < 0) break;
            total += n;
        }
        return total;
    }

    private static boolean skipFully(FileInputStream input, long bytes) throws IOException {
        long remaining = bytes;
        while (remaining > 0L) {
            long skipped = input.skip(remaining);
            if (skipped <= 0L) {
                if (input.read() < 0) return false;
                remaining--;
            } else {
                remaining -= skipped;
            }
        }
        return true;
    }

    private static long readUInt32(byte[] b, int offset) {
        return ((b[offset] & 0xffL) << 24)
                | ((b[offset + 1] & 0xffL) << 16)
                | ((b[offset + 2] & 0xffL) << 8)
                | (b[offset + 3] & 0xffL);
    }

    private static long readUInt64(byte[] b, int offset) {
        return (readUInt32(b, offset) << 32) | readUInt32(b, offset + 4);
    }
}
