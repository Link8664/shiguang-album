package cn.shiguang.album;

import android.graphics.Bitmap;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLExt;
import android.opengl.EGLSurface;
import android.opengl.GLES20;
import android.opengl.GLUtils;
import android.os.SystemClock;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;

/** A silent H.264 track written from the app window, with caller-supplied timestamps. */
final class ReplayVideoEncoder implements AutoCloseable {
    private static final String MIME = MediaFormat.MIMETYPE_VIDEO_AVC;
    private static final int EGL_RECORDABLE_ANDROID = 0x3142;
    private static final float[] QUAD = {-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0};
    private final FloatBuffer vertices = ByteBuffer.allocateDirect(QUAD.length * Float.BYTES)
            .order(ByteOrder.nativeOrder()).asFloatBuffer();
    private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    private final int width, height;
    private MediaCodec codec;
    private android.view.Surface input;
    private MediaMuxer muxer;
    private EGLDisplay display = EGL14.EGL_NO_DISPLAY;
    private EGLContext context = EGL14.EGL_NO_CONTEXT;
    private EGLSurface surface = EGL14.EGL_NO_SURFACE;
    private int texture;
    private int textureWidth, textureHeight;
    private int track = -1;
    private int samples;
    private boolean codecStarted;

    ReplayVideoEncoder(File file, int width, int height, int framesPerSecond) throws IOException {
        this.width = width;
        this.height = height;
        vertices.put(QUAD).position(0);
        try {
            codec = MediaCodec.createEncoderByType(MIME);
            MediaFormat format = MediaFormat.createVideoFormat(MIME, width, height);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            format.setInteger(MediaFormat.KEY_FRAME_RATE, framesPerSecond);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
            format.setInteger(MediaFormat.KEY_BIT_RATE, Math.max(750_000, width * height * 5));
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            input = codec.createInputSurface();
            codec.start();
            codecStarted = true;
            muxer = new MediaMuxer(file.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            initializeGraphics();
        } catch (IOException | RuntimeException failure) {
            close();
            throw failure;
        }
    }

    private void initializeGraphics() throws IOException {
        display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
        int[] version = new int[2];
        if (display == EGL14.EGL_NO_DISPLAY || !EGL14.eglInitialize(display, version, 0, version, 1)) throw new IOException("EGL initialization failed");
        int[] attributes = {EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
                EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
                EGL_RECORDABLE_ANDROID, 1, EGL14.EGL_NONE};
        EGLConfig[] config = new EGLConfig[1];
        int[] count = new int[1];
        if (!EGL14.eglChooseConfig(display, attributes, 0, config, 0, 1, count, 0) || count[0] == 0) throw new IOException("Recordable EGL surface unavailable");
        context = EGL14.eglCreateContext(display, config[0], EGL14.EGL_NO_CONTEXT,
                new int[]{EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE}, 0);
        surface = EGL14.eglCreateWindowSurface(display, config[0], input, new int[]{EGL14.EGL_NONE}, 0);
        if (context == EGL14.EGL_NO_CONTEXT || surface == EGL14.EGL_NO_SURFACE
                || !EGL14.eglMakeCurrent(display, surface, surface, context)) throw new IOException("Encoder surface unavailable");

        int vertex = shader(GLES20.GL_VERTEX_SHADER, "attribute vec2 position; attribute vec2 uv; varying vec2 tex;"
                + "void main(){ gl_Position=vec4(position,0.0,1.0); tex=uv; }");
        int fragment = shader(GLES20.GL_FRAGMENT_SHADER, "precision mediump float; varying vec2 tex; uniform sampler2D scene;"
                + "void main(){ gl_FragColor=texture2D(scene,tex); }");
        int program = GLES20.glCreateProgram();
        GLES20.glAttachShader(program, vertex);
        GLES20.glAttachShader(program, fragment);
        GLES20.glLinkProgram(program);
        GLES20.glDeleteShader(vertex);
        GLES20.glDeleteShader(fragment);
        int[] linked = new int[1];
        GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, linked, 0);
        if (linked[0] == 0) throw new IOException("Unable to link replay graphics");
        GLES20.glUseProgram(program);
        attribute(program, "position", 0);
        attribute(program, "uv", 2);
        int[] textures = new int[1];
        GLES20.glGenTextures(1, textures, 0);
        texture = textures[0];
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glUniform1i(GLES20.glGetUniformLocation(program, "scene"), 0);
        GLES20.glClearColor(0, 0, 0, 1);
    }

    private static int shader(int type, String source) throws IOException {
        int shader = GLES20.glCreateShader(type);
        GLES20.glShaderSource(shader, source);
        GLES20.glCompileShader(shader);
        int[] status = new int[1];
        GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, status, 0);
        if (status[0] == 0) throw new IOException("Unable to compile replay graphics");
        return shader;
    }

    private void attribute(int program, String name, int offset) {
        int index = GLES20.glGetAttribLocation(program, name);
        vertices.position(offset);
        GLES20.glVertexAttribPointer(index, 2, GLES20.GL_FLOAT, false, 4 * Float.BYTES, vertices);
        GLES20.glEnableVertexAttribArray(index);
    }

    void frame(Bitmap bitmap, long presentationNs) throws IOException {
        drain(false);
        int w = bitmap.getWidth(), h = bitmap.getHeight();
        if (w != textureWidth || h != textureHeight) {
            GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bitmap, 0);
            textureWidth = w;
            textureHeight = h;
        } else GLUtils.texSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, bitmap);
        float scale = Math.min((float) width / w, (float) height / h);
        int targetWidth = Math.round(w * scale), targetHeight = Math.round(h * scale);
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        GLES20.glViewport((width - targetWidth) / 2, (height - targetHeight) / 2, targetWidth, targetHeight);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
        if (!EGLExt.eglPresentationTimeANDROID(display, surface, presentationNs)
                || !EGL14.eglSwapBuffers(display, surface)) throw new IOException("Unable to encode replay frame");
        drain(false);
    }

    void finish() throws IOException {
        codec.signalEndOfInputStream();
        drain(true);
        if (samples == 0 || track < 0) throw new IOException("Replay has no frames");
        muxer.stop();
        track = -1;
    }

    private void drain(boolean finishing) throws IOException {
        long deadline = SystemClock.elapsedRealtime() + 6000;
        do {
            int index = codec.dequeueOutputBuffer(info, finishing ? 10_000 : 0);
            if (index == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!finishing) return;
            } else if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                if (track >= 0) throw new IOException("Replay encoder changed format twice");
                track = muxer.addTrack(codec.getOutputFormat());
                muxer.start();
            } else if (index >= 0) {
                try {
                    if (info.size > 0 && (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
                        ByteBuffer data = codec.getOutputBuffer(index);
                        if (data == null || track < 0) throw new IOException("Replay codec output unavailable");
                        data.position(info.offset).limit(info.offset + info.size);
                        muxer.writeSampleData(track, data, info);
                        samples++;
                    }
                } finally { codec.releaseOutputBuffer(index, false); }
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return;
            }
        } while (SystemClock.elapsedRealtime() < deadline);
        throw new IOException("Replay encoder timed out");
    }

    @Override public void close() {
        if (display != EGL14.EGL_NO_DISPLAY) {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
            if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface);
            if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context);
            EGL14.eglReleaseThread();
            EGL14.eglTerminate(display);
            display = EGL14.EGL_NO_DISPLAY;
        }
        if (codec != null) {
            if (codecStarted) try { codec.stop(); } catch (RuntimeException ignored) { }
            try { codec.release(); } catch (RuntimeException ignored) { }
            codec = null;
        }
        if (input != null) { input.release(); input = null; }
        if (muxer != null) {
            if (track >= 0) try { muxer.stop(); } catch (RuntimeException ignored) { }
            try { muxer.release(); } catch (RuntimeException ignored) { }
            muxer = null;
        }
    }
}
