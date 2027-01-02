package cn.shiguang.album;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Outline;
import android.graphics.SurfaceTexture;
import android.media.AudioAttributes;
import android.media.MediaMetadataRetriever;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Hardware-accelerated native video player mounted beneath the WebView.
 * Uses Android MediaPlayer + TextureView directly against MediaStore content URIs so
 * HEVC/H.265, 10-bit HDR, Dolby Vision, 4K60, and rotated camera videos play smoothly
 * even when Android System WebView cannot decode the video track.
 */
final class NativeVideoPlayer {
    interface Callbacks {
        void onEvent(String json);
        void onTransparentOverlayChanged(boolean transparent);
    }

    private static final long PROGRESS_INTERVAL_MS = 120L;

    private final Activity activity;
    private final FrameLayout hostContainer;
    private final Callbacks callbacks;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService mediaWorker = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "shiguang-native-video");
        thread.setDaemon(true);
        return thread;
    });

    private final FrameLayout root;
    private final FrameLayout clipFrame;
    private final TextureView textureView;

    // UI-thread state
    private volatile long currentToken = 0L;
    private volatile boolean destroyed = false;
    private volatile boolean activityResumed = true;
    private volatile boolean transparentActive = false;

    private String currentVideoId = "";
    private Uri currentUri;
    private boolean userPaused = false;
    private boolean muted = false;
    private boolean looping = true;
    private String fitMode = "contain";
    private int stageLeft = 0;
    private int stageTop = 0;
    private int stageWidth = 0;
    private int stageHeight = 0;
    private float cornerRadiusPx = 0f;
    private float translateX = 0f;
    private float translateY = 0f;
    private boolean layoutVisible = true;
    private int videoWidth = 0;
    private int videoHeight = 0;
    private long knownDurationMs = 0L;
    private boolean firstFrameShown = false;
    private long startedPlayingAtMs = 0L;
    private boolean preparedReady = false;
    private boolean playbackRunning = false;
    private boolean pendingStartAfterSurface = false;
    private boolean wasPlayingBeforePause = false;

    // Surface owned by TextureView callbacks on UI thread, read by mediaWorker
    private volatile Surface activeSurface;

    // MediaPlayer strictly thread-confined to mediaWorker
    private MediaPlayer workerPlayer;
    private long workerToken = 0L;

    private final Runnable progressTick = new Runnable() {
        @Override public void run() {
            if (destroyed || !playbackRunning) return;
            final long token = currentToken;
            final String id = currentVideoId;
            if (token <= 0L || id.isEmpty()) return;
            mediaWorker.execute(() -> pollWorkerProgress(token, id));
            ui.postDelayed(this, PROGRESS_INTERVAL_MS);
        }
    };

    NativeVideoPlayer(Activity activity, FrameLayout hostContainer, Callbacks callbacks) {
        this.activity = activity;
        this.hostContainer = hostContainer;
        this.callbacks = callbacks;

        root = new FrameLayout(activity);
        root.setBackgroundColor(0xFF060709);
        root.setVisibility(View.GONE);
        root.setClickable(false);
        root.setFocusable(false);

        clipFrame = new FrameLayout(activity);
        clipFrame.setBackgroundColor(Color.BLACK);
        clipFrame.setAlpha(0f);
        clipFrame.setClipToOutline(true);
        clipFrame.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View view, Outline outline) {
                int w = view.getWidth();
                int h = view.getHeight();
                if (w <= 0 || h <= 0) {
                    outline.setEmpty();
                    return;
                }
                if (cornerRadiusPx > 0.5f) {
                    outline.setRoundRect(0, 0, w, h, cornerRadiusPx);
                } else {
                    outline.setRect(0, 0, w, h);
                }
            }
        });

        textureView = new TextureView(activity);
        textureView.setOpaque(false);
        textureView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override public void onSurfaceTextureAvailable(SurfaceTexture surfaceTexture, int width, int height) {
                if (destroyed) return;
                Surface previous = activeSurface;
                activeSurface = new Surface(surfaceTexture);
                if (previous != null) {
                    try { previous.release(); } catch (RuntimeException ignored) { }
                }
                applyTransformOnly();
                if (pendingStartAfterSurface && currentUri != null && currentToken > 0L) {
                    pendingStartAfterSurface = false;
                    launchWorkerPrepare(currentToken, currentVideoId, currentUri, muted, looping, userPaused);
                }
            }

            @Override public void onSurfaceTextureSizeChanged(SurfaceTexture surfaceTexture, int width, int height) {
                applyTransformOnly();
            }

            @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture surfaceTexture) {
                Surface previous = activeSurface;
                activeSurface = null;
                final long dropToken = currentToken;
                mediaWorker.execute(() -> {
                    if (workerPlayer != null && (destroyed || dropToken == workerToken)) {
                        try { workerPlayer.setSurface(null); } catch (RuntimeException ignored) { }
                    }
                    if (previous != null) {
                        try { previous.release(); } catch (RuntimeException ignored) { }
                    }
                });
                return true;
            }

            @Override public void onSurfaceTextureUpdated(SurfaceTexture surfaceTexture) {
                if (!firstFrameShown && preparedReady && playbackRunning && currentToken > 0L) {
                    if (SystemClock.elapsedRealtime() - startedPlayingAtMs >= 40L) {
                        revealFirstFrameOnUi(currentToken, currentVideoId);
                    }
                }
            }
        });

        clipFrame.addView(textureView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        root.addView(clipFrame, new FrameLayout.LayoutParams(1, 1, Gravity.TOP | Gravity.LEFT));
        hostContainer.addView(root, 0, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    boolean isTransparentOverlayActive() {
        return transparentActive;
    }

    void play(long token, String id, Uri uri, JSONObject options) {
        ui.post(() -> {
            if (destroyed || token <= 0L || id == null || uri == null) return;
            currentToken = token;
            currentVideoId = id;
            currentUri = uri;
            firstFrameShown = false;
            preparedReady = false;
            playbackRunning = false;
            wasPlayingBeforePause = false;
            startedPlayingAtMs = 0L;
            videoWidth = 0;
            videoHeight = 0;
            knownDurationMs = 0L;
            ui.removeCallbacks(progressTick);

            muted = options.optBoolean("muted", false);
            looping = options.optBoolean("loop", true);
            userPaused = options.optBoolean("paused", false);
            fitMode = normalizeFit(options.optString("fit", "contain"));
            stageLeft = options.optInt("left", 0);
            stageTop = options.optInt("top", 0);
            stageWidth = Math.max(1, options.optInt("width", hostContainer.getWidth()));
            stageHeight = Math.max(1, options.optInt("height", hostContainer.getHeight()));
            cornerRadiusPx = Math.max(0f, (float) options.optDouble("cornerRadius", 0d));
            translateX = (float) options.optDouble("translateX", 0d);
            translateY = (float) options.optDouble("translateY", 0d);
            layoutVisible = options.optBoolean("visible", true);
            applyBackdropColor(options.optString("backdrop", ""));

            // Keep WebView opaque & poster visible until the first decoded video frame arrives.
            setTransparentOverlay(false);
            clipFrame.setAlpha(0f);
            root.setKeepScreenOn(false);
            root.setVisibility(View.VISIBLE);
            applyLayoutAndTransform();

            emitState(token, id, "loading", false, false, 0L, 0L, 0, 0, null);

            if (activeSurface != null && activeSurface.isValid()) {
                pendingStartAfterSurface = false;
                launchWorkerPrepare(token, id, uri, muted, looping, userPaused);
            } else {
                pendingStartAfterSurface = true;
            }
        });
    }

    void updateLayout(long token, JSONObject layout) {
        ui.post(() -> {
            if (destroyed || token != currentToken || currentToken <= 0L) return;
            if (layout.has("fit")) fitMode = normalizeFit(layout.optString("fit", fitMode));
            if (layout.has("left")) stageLeft = layout.optInt("left", stageLeft);
            if (layout.has("top")) stageTop = layout.optInt("top", stageTop);
            if (layout.has("width")) stageWidth = Math.max(1, layout.optInt("width", stageWidth));
            if (layout.has("height")) stageHeight = Math.max(1, layout.optInt("height", stageHeight));
            if (layout.has("cornerRadius")) {
                cornerRadiusPx = Math.max(0f, (float) layout.optDouble("cornerRadius", cornerRadiusPx));
            }
            if (layout.has("translateX")) translateX = (float) layout.optDouble("translateX", translateX);
            if (layout.has("translateY")) translateY = (float) layout.optDouble("translateY", translateY);
            if (layout.has("visible")) layoutVisible = layout.optBoolean("visible", layoutVisible);
            if (layout.has("backdrop")) applyBackdropColor(layout.optString("backdrop", ""));

            applyLayoutAndTransform();
            if (firstFrameShown) {
                clipFrame.setAlpha(layoutVisible ? 1f : 0f);
                setTransparentOverlay(layoutVisible);
            }
        });
    }

    void setPaused(long token, boolean paused) {
        ui.post(() -> {
            if (destroyed || token != currentToken || currentToken <= 0L) return;
            userPaused = paused;
            wasPlayingBeforePause = false;
            final String id = currentVideoId;
            mediaWorker.execute(() -> {
                if (token != currentToken || workerPlayer == null || workerToken != token) return;
                try {
                    if (paused) {
                        if (workerPlayer.isPlaying()) workerPlayer.pause();
                        long pos = safePosition(workerPlayer);
                        long dur = safeDuration(workerPlayer);
                        ui.post(() -> {
                            if (token != currentToken) return;
                            playbackRunning = false;
                            root.setKeepScreenOn(false);
                            ui.removeCallbacks(progressTick);
                            emitState(token, id, "paused", false, firstFrameShown, pos, dur, videoWidth, videoHeight, null);
                        });
                    } else if (activityResumed) {
                        workerPlayer.start();
                        long pos = safePosition(workerPlayer);
                        long dur = safeDuration(workerPlayer);
                        ui.post(() -> {
                            if (token != currentToken) return;
                            playbackRunning = true;
                            if (startedPlayingAtMs == 0L) startedPlayingAtMs = SystemClock.elapsedRealtime();
                            root.setKeepScreenOn(true);
                            startProgressTicker();
                            emitState(token, id, "playing", true, firstFrameShown, pos, dur, videoWidth, videoHeight, null);
                        });
                    }
                } catch (RuntimeException ignored) { }
            });
        });
    }

    void setMuted(long token, boolean nextMuted) {
        ui.post(() -> {
            if (destroyed || token != currentToken || currentToken <= 0L) return;
            muted = nextMuted;
            mediaWorker.execute(() -> {
                if (token != currentToken || workerPlayer == null || workerToken != token) return;
                try {
                    float vol = nextMuted ? 0f : 1f;
                    workerPlayer.setVolume(vol, vol);
                } catch (RuntimeException ignored) { }
            });
        });
    }

    void setLoop(long token, boolean nextLoop) {
        ui.post(() -> {
            if (destroyed || token != currentToken || currentToken <= 0L) return;
            looping = nextLoop;
            mediaWorker.execute(() -> {
                if (token != currentToken || workerPlayer == null || workerToken != token) return;
                try {
                    workerPlayer.setLooping(nextLoop);
                } catch (RuntimeException ignored) { }
            });
        });
    }

    void seek(long token, long positionMs) {
        ui.post(() -> {
            if (destroyed || token != currentToken || currentToken <= 0L) return;
            final long targetMs = Math.max(0L, positionMs);
            final String id = currentVideoId;
            mediaWorker.execute(() -> {
                if (token != currentToken || workerPlayer == null || workerToken != token) return;
                try {
                    long dur = safeDuration(workerPlayer);
                    long clamped = dur > 0L ? Math.min(targetMs, Math.max(0L, dur - 50L)) : targetMs;
                    if (Build.VERSION.SDK_INT >= 26) {
                        workerPlayer.seekTo(clamped, MediaPlayer.SEEK_CLOSEST);
                    } else {
                        workerPlayer.seekTo((int) clamped);
                    }
                    boolean playingNow = false;
                    try { playingNow = workerPlayer.isPlaying(); } catch (RuntimeException ignored) { }
                    final boolean finalPlaying = playingNow;
                    ui.post(() -> {
                        if (token != currentToken) return;
                        emitState(token, id, finalPlaying ? "playing" : "paused", finalPlaying,
                                firstFrameShown, clamped, dur, videoWidth, videoHeight, null);
                    });
                } catch (RuntimeException ignored) { }
            });
        });
    }

    void stop(long token) {
        ui.post(() -> {
            if (destroyed) return;
            if (token > 0L && token != currentToken) return;
            stopInternalOnUi();
        });
    }

    void stopAll() {
        ui.post(() -> {
            if (destroyed) return;
            stopInternalOnUi();
        });
    }

    void setResumed(boolean resumed) {
        ui.post(() -> {
            if (destroyed) return;
            activityResumed = resumed;
            if (currentToken <= 0L) return;
            final long token = currentToken;
            final String id = currentVideoId;
            if (!resumed) {
                wasPlayingBeforePause = playbackRunning && !userPaused;
                playbackRunning = false;
                root.setKeepScreenOn(false);
                ui.removeCallbacks(progressTick);
                mediaWorker.execute(() -> {
                    if (workerPlayer == null || workerToken != token) return;
                    try {
                        if (workerPlayer.isPlaying()) workerPlayer.pause();
                    } catch (RuntimeException ignored) { }
                });
            } else if (wasPlayingBeforePause && !userPaused) {
                wasPlayingBeforePause = false;
                mediaWorker.execute(() -> {
                    if (token != currentToken || workerPlayer == null || workerToken != token) return;
                    try {
                        workerPlayer.start();
                        long pos = safePosition(workerPlayer);
                        long dur = safeDuration(workerPlayer);
                        ui.post(() -> {
                            if (token != currentToken || !activityResumed || userPaused) return;
                            playbackRunning = true;
                            root.setKeepScreenOn(true);
                            startProgressTicker();
                            emitState(token, id, "playing", true, firstFrameShown, pos, dur, videoWidth, videoHeight, null);
                        });
                    } catch (RuntimeException ignored) { }
                });
            }
        });
    }

    void destroy() {
        destroyed = true;
        currentToken = 0L;
        ui.removeCallbacks(progressTick);
        setTransparentOverlay(false);
        root.setKeepScreenOn(false);
        root.setVisibility(View.GONE);
        Surface oldSurface = activeSurface;
        activeSurface = null;
        mediaWorker.execute(() -> {
            releaseWorkerPlayer();
            if (oldSurface != null) {
                try { oldSurface.release(); } catch (RuntimeException ignored) { }
            }
        });
        mediaWorker.shutdown();
    }

    private void stopInternalOnUi() {
        currentToken = 0L;
        currentVideoId = "";
        currentUri = null;
        pendingStartAfterSurface = false;
        firstFrameShown = false;
        preparedReady = false;
        playbackRunning = false;
        wasPlayingBeforePause = false;
        ui.removeCallbacks(progressTick);
        root.setKeepScreenOn(false);
        clipFrame.setAlpha(0f);
        setTransparentOverlay(false);
        // Keep INVISIBLE once created so TextureView retains its SurfaceTexture across fast Douyin swipes.
        if (root.getVisibility() == View.VISIBLE) {
            root.setVisibility(View.INVISIBLE);
        }
        mediaWorker.execute(this::releaseWorkerPlayer);
    }

    private void launchWorkerPrepare(long token, String id, Uri uri, boolean initialMuted,
            boolean initialLoop, boolean initialPaused) {
        mediaWorker.execute(() -> {
            releaseWorkerPlayer();
            if (destroyed || token != currentToken) return;

            int detectedW = 0;
            int detectedH = 0;
            long detectedDuration = 0L;
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(activity, uri);
                int rawW = parseIntSafe(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                int rawH = parseIntSafe(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                int rotation = parseIntSafe(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION));
                detectedDuration = parseLongSafe(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                if (rawW > 0 && rawH > 0) {
                    if (rotation == 90 || rotation == 270) {
                        detectedW = rawH;
                        detectedH = rawW;
                    } else {
                        detectedW = rawW;
                        detectedH = rawH;
                    }
                }
            } catch (RuntimeException ignored) {
                // Fall back to MediaPlayer dimensions on prepare.
            } finally {
                try { retriever.release(); } catch (Exception ignored) { }
            }

            if (destroyed || token != currentToken) return;

            MediaPlayer mp = new MediaPlayer();
            try {
                mp.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                        .build());
                mp.setDataSource(activity, uri);
                Surface surf = activeSurface;
                if (surf == null || !surf.isValid() || destroyed || token != currentToken) {
                    safeRelease(mp);
                    return;
                }
                mp.setSurface(surf);
                mp.setLooping(initialLoop);
                float vol = initialMuted ? 0f : 1f;
                mp.setVolume(vol, vol);

                final int metaW = detectedW;
                final int metaH = detectedH;
                mp.setOnVideoSizeChangedListener((player, width, height) -> {
                    if (width <= 0 || height <= 0) return;
                    // Prefer rotation-verified metadata aspect if available; otherwise accept MediaPlayer dims.
                    final int useW = metaW > 0 && metaH > 0 ? metaW : width;
                    final int useH = metaW > 0 && metaH > 0 ? metaH : height;
                    ui.post(() -> {
                        if (token != currentToken) return;
                        if (videoWidth != useW || videoHeight != useH) {
                            videoWidth = useW;
                            videoHeight = useH;
                            applyLayoutAndTransform();
                        }
                    });
                });

                mp.setOnInfoListener((player, what, extra) -> {
                    if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) {
                        ui.post(() -> revealFirstFrameOnUi(token, id));
                        return true;
                    }
                    return false;
                });

                mp.setOnCompletionListener(player -> ui.post(() -> {
                    if (token != currentToken || looping) return;
                    playbackRunning = false;
                    root.setKeepScreenOn(false);
                    ui.removeCallbacks(progressTick);
                    emitState(token, id, "ended", false, firstFrameShown,
                            knownDurationMs, knownDurationMs, videoWidth, videoHeight, null);
                }));

                mp.setOnErrorListener((player, what, extra) -> {
                    mediaWorker.execute(() -> {
                        if (workerPlayer == player) releaseWorkerPlayer();
                    });
                    ui.post(() -> {
                        if (token != currentToken) return;
                        playbackRunning = false;
                        preparedReady = false;
                        firstFrameShown = false;
                        root.setKeepScreenOn(false);
                        ui.removeCallbacks(progressTick);
                        clipFrame.setAlpha(0f);
                        setTransparentOverlay(false);
                        emitState(token, id, "error", false, false, 0L, 0L, 0, 0,
                                "media-error:" + what + ":" + extra);
                    });
                    return true;
                });

                mp.prepare();

                if (destroyed || token != currentToken) {
                    safeRelease(mp);
                    return;
                }

                workerPlayer = mp;
                workerToken = token;

                int mpW = 0;
                int mpH = 0;
                try {
                    mpW = mp.getVideoWidth();
                    mpH = mp.getVideoHeight();
                } catch (RuntimeException ignored) { }

                final int finalW = metaW > 0 && metaH > 0 ? metaW : mpW;
                final int finalH = metaW > 0 && metaH > 0 ? metaH : mpH;
                long mpDur = safeDuration(mp);
                final long finalDur = mpDur > 0L ? mpDur : detectedDuration;

                boolean shouldStart = !initialPaused && activityResumed;
                if (shouldStart) {
                    mp.start();
                }

                ui.post(() -> {
                    if (token != currentToken || destroyed) return;
                    videoWidth = finalW;
                    videoHeight = finalH;
                    knownDurationMs = finalDur;
                    preparedReady = true;
                    applyLayoutAndTransform();
                    if (shouldStart && !userPaused && activityResumed) {
                        playbackRunning = true;
                        startedPlayingAtMs = SystemClock.elapsedRealtime();
                        root.setKeepScreenOn(true);
                        startProgressTicker();
                        emitState(token, id, "playing", true, firstFrameShown, 0L, finalDur, finalW, finalH, null);
                    } else {
                        playbackRunning = false;
                        root.setKeepScreenOn(false);
                        emitState(token, id, "paused", false, firstFrameShown, 0L, finalDur, finalW, finalH, null);
                    }
                });
            } catch (Exception failure) {
                safeRelease(mp);
                ui.post(() -> {
                    if (token != currentToken || destroyed) return;
                    playbackRunning = false;
                    preparedReady = false;
                    firstFrameShown = false;
                    root.setKeepScreenOn(false);
                    ui.removeCallbacks(progressTick);
                    clipFrame.setAlpha(0f);
                    setTransparentOverlay(false);
                    emitState(token, id, "error", false, false, 0L, 0L, 0, 0,
                            failure.getClass().getSimpleName() + ": " + failure.getMessage());
                });
            }
        });
    }

    private void revealFirstFrameOnUi(long token, String id) {
        if (destroyed || token != currentToken || firstFrameShown) return;
        firstFrameShown = true;
        applyLayoutAndTransform();
        if (layoutVisible) {
            clipFrame.setAlpha(1f);
            setTransparentOverlay(true);
        }
        emitState(token, id, playbackRunning ? "playing" : "paused", playbackRunning, true,
                0L, knownDurationMs, videoWidth, videoHeight, null);
    }

    private void pollWorkerProgress(long token, String id) {
        if (destroyed || token != currentToken || workerPlayer == null || workerToken != token) return;
        try {
            boolean playing = workerPlayer.isPlaying();
            long pos = safePosition(workerPlayer);
            long dur = safeDuration(workerPlayer);
            ui.post(() -> {
                if (destroyed || token != currentToken) return;
                if (dur > 0L) knownDurationMs = dur;
                if (!firstFrameShown && playing && pos > 0L) {
                    revealFirstFrameOnUi(token, id);
                }
                emitState(token, id, playing ? "playing" : "paused", playing, firstFrameShown,
                        pos, knownDurationMs, videoWidth, videoHeight, null);
            });
        } catch (RuntimeException ignored) { }
    }

    private void startProgressTicker() {
        ui.removeCallbacks(progressTick);
        ui.postDelayed(progressTick, PROGRESS_INTERVAL_MS);
    }

    private void applyLayoutAndTransform() {
        int sw = Math.max(1, stageWidth);
        int sh = Math.max(1, stageHeight);
        boolean useCover = isCoverEffective();

        int frameLeft = stageLeft;
        int frameTop = stageTop;
        int frameW = sw;
        int frameH = sh;

        if (!useCover && videoWidth > 0 && videoHeight > 0) {
            float scale = Math.min((float) sw / (float) videoWidth, (float) sh / (float) videoHeight);
            frameW = Math.max(1, Math.round(videoWidth * scale));
            frameH = Math.max(1, Math.round(videoHeight * scale));
            frameLeft = stageLeft + (sw - frameW) / 2;
            frameTop = stageTop + (sh - frameH) / 2;
        }

        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) clipFrame.getLayoutParams();
        if (lp == null || lp.width != frameW || lp.height != frameH
                || lp.leftMargin != frameLeft || lp.topMargin != frameTop) {
            FrameLayout.LayoutParams next = new FrameLayout.LayoutParams(frameW, frameH, Gravity.TOP | Gravity.LEFT);
            next.leftMargin = frameLeft;
            next.topMargin = frameTop;
            clipFrame.setLayoutParams(next);
        }
        clipFrame.setTranslationX(translateX);
        clipFrame.setTranslationY(translateY);
        clipFrame.invalidateOutline();
        applyTransformOnly(frameW, frameH, useCover);
    }

    private void applyTransformOnly() {
        int w = textureView.getWidth();
        int h = textureView.getHeight();
        if (w <= 0 || h <= 0) return;
        applyTransformOnly(w, h, isCoverEffective());
    }

    private void applyTransformOnly(int viewW, int viewH, boolean useCover) {
        if (!useCover || videoWidth <= 0 || videoHeight <= 0 || viewW <= 0 || viewH <= 0) {
            textureView.setTransform(null);
            return;
        }
        float viewAspect = (float) viewW / (float) viewH;
        float videoAspect = (float) videoWidth / (float) videoHeight;
        float sx = 1f;
        float sy = 1f;
        if (videoAspect > viewAspect) {
            sx = videoAspect / viewAspect;
        } else {
            sy = viewAspect / videoAspect;
        }
        Matrix matrix = new Matrix();
        matrix.setScale(sx, sy, viewW / 2f, viewH / 2f);
        textureView.setTransform(matrix);
    }

    private boolean isCoverEffective() {
        if ("cover".equals(fitMode)) return true;
        if ("auto".equals(fitMode)) {
            if (videoWidth <= 0 || videoHeight <= 0) return false;
            return videoWidth <= videoHeight * 1.12f;
        }
        return false;
    }

    private void applyBackdropColor(String hex) {
        if (hex == null || hex.isEmpty()) {
            root.setBackgroundColor(0xFF060709);
            return;
        }
        try {
            root.setBackgroundColor(Color.parseColor(hex));
        } catch (IllegalArgumentException ignored) {
            root.setBackgroundColor(0xFF060709);
        }
    }

    private void setTransparentOverlay(boolean active) {
        if (transparentActive == active) return;
        transparentActive = active;
        callbacks.onTransparentOverlayChanged(active);
    }

    private void emitState(long token, String id, String state, boolean playing, boolean firstFrame,
            long currentMs, long durationMs, int width, int height, String error) {
        try {
            JSONObject payload = new JSONObject()
                    .put("token", token)
                    .put("id", id)
                    .put("state", state)
                    .put("playing", playing)
                    .put("firstFrame", firstFrame)
                    .put("currentMs", Math.max(0L, currentMs))
                    .put("durationMs", Math.max(0L, durationMs))
                    .put("videoWidth", width)
                    .put("videoHeight", height)
                    .put("muted", muted);
            if (error != null && !error.isEmpty()) {
                payload.put("error", error);
            }
            callbacks.onEvent(payload.toString());
        } catch (Exception ignored) { }
    }

    private void releaseWorkerPlayer() {
        MediaPlayer mp = workerPlayer;
        workerPlayer = null;
        workerToken = 0L;
        safeRelease(mp);
    }

    private static void safeRelease(MediaPlayer mp) {
        if (mp == null) return;
        try { mp.setOnInfoListener(null); } catch (RuntimeException ignored) { }
        try { mp.setOnCompletionListener(null); } catch (RuntimeException ignored) { }
        try { mp.setOnErrorListener(null); } catch (RuntimeException ignored) { }
        try { mp.setOnVideoSizeChangedListener(null); } catch (RuntimeException ignored) { }
        try { mp.stop(); } catch (RuntimeException ignored) { }
        try { mp.reset(); } catch (RuntimeException ignored) { }
        try { mp.release(); } catch (RuntimeException ignored) { }
    }

    private static long safePosition(MediaPlayer mp) {
        try { return Math.max(0L, mp.getCurrentPosition()); }
        catch (RuntimeException ignored) { return 0L; }
    }

    private static long safeDuration(MediaPlayer mp) {
        try { return Math.max(0L, mp.getDuration()); }
        catch (RuntimeException ignored) { return 0L; }
    }

    private static String normalizeFit(String raw) {
        if ("cover".equals(raw) || "auto".equals(raw)) return raw;
        return "contain";
    }

    private static int parseIntSafe(String raw) {
        if (raw == null || raw.isEmpty()) return 0;
        try { return Integer.parseInt(raw.trim()); }
        catch (NumberFormatException ignored) { return 0; }
    }

    private static long parseLongSafe(String raw) {
        if (raw == null || raw.isEmpty()) return 0L;
        try { return Long.parseLong(raw.trim()); }
        catch (NumberFormatException ignored) { return 0L; }
    }
}
