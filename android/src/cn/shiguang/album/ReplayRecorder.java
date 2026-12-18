package cn.shiguang.album;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.view.PixelCopy;
import android.view.View;

import java.io.File;
import java.io.IOException;
import java.util.function.BooleanSupplier;

/** Records this app's composed window. All view and scheduling state belongs to the UI thread. */
final class ReplayRecorder {
    interface Listener { void status(long id, String state, String message); }

    private static final int FPS = 20;
    private static final long FRAME_MS = 1000 / FPS;
    private static final long FRAME_NS = 1_000_000_000L / FPS;
    private static final int MAX_EDGE = 1280;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final HandlerThread encoderThread = new HandlerThread("shiguang-replay");
    private final Handler worker;
    private final Activity activity;
    private final View viewport;
    private final BooleanSupplier visible;
    private final Listener listener;
    private final File directory;
    private final int[] windowPosition = new int[2];
    private Job active;
    private File completed;
    private long completedId;
    private long terminalId;
    private int retiring;
    private boolean resumed;
    private boolean closed;
    private boolean mapLoading;
    private long mapLoadVersion;

    private static final class Job {
        final long id;
        volatile boolean running;
        volatile boolean discard;
        volatile long epoch;
        boolean gated;
        boolean inFlight;
        boolean ending;
        boolean cleanupQueued;
        boolean retiring;
        int misses;
        int width, height;
        Bitmap frame;
        File file;
        ReplayVideoEncoder encoder;
        long lastClock;
        long lastEpoch = -1;
        long presentation;

        Job(long id) { this.id = id; }
    }

    private final Runnable nextFrame = this::capture;

    ReplayRecorder(Activity activity, View viewport, BooleanSupplier visible, Listener listener) {
        this.activity = activity;
        this.viewport = viewport;
        this.visible = visible;
        this.listener = listener;
        directory = new File(activity.getCacheDir(), "replays");
        encoderThread.start();
        worker = new Handler(encoderThread.getLooper());
        worker.post(() -> {
            File[] old = directory.listFiles();
            long threshold = System.currentTimeMillis() - 86_400_000L;
            if (old != null) for (File file : old) if (file.lastModified() < threshold) file.delete();
        });
    }

    void update(long id, String state) {
        if (closed || id <= 0) return;
        if ("discard".equals(state)) {
            if (active != null && active.id == id) discardActive();
            if (completedId == id) clearCompleted();
            terminalId = Math.max(terminalId, id);
            return;
        }
        if ("finish".equals(state)) {
            if (active == null || active.id != id || active.ending) return;
            Job job = active;
            job.ending = true;
            pause(job);
            listener.status(id, "finalizing", "");
            if (!job.inFlight) finish(job);
            return;
        }
        if ("hold".equals(state)) {
            if (active != null && active.id == id) pause(active);
            return;
        }
        if (!"run".equals(state) || id <= terminalId) return;
        if (active == null || active.id != id) {
            discardActive();
            clearCompleted();
            active = new Job(id);
            listener.status(id, "recording", "");
        }
        if (active.ending) return;
        active.running = true;
        wake(0);
    }

    void setResumed(boolean value) {
        resumed = value;
        if (!resumed) {
            ui.removeCallbacks(nextFrame);
            if (active != null) active.epoch++;
        } else wake(0);
    }

    void setMapLoading(boolean value) {
        if (closed) return;
        long version = ++mapLoadVersion;
        if (value) {
            if (!mapLoading && active != null) active.epoch++;
            mapLoading = true;
            ui.removeCallbacks(nextFrame);
        } else if (mapLoading) {
            // Let the prepared map replace the waiting cover before PixelCopy resumes.
            viewport.postOnAnimation(() -> viewport.postOnAnimation(() -> {
                if (closed || version != mapLoadVersion) return;
                mapLoading = false;
                wake(0);
            }));
        }
    }

    File movie(long id) { return id == completedId && completed != null && completed.isFile() ? completed : null; }

    void reset() {
        discardActive();
        clearCompleted();
        terminalId = 0;
    }

    void close() {
        if (closed) return;
        closed = true;
        reset();
        if (retiring == 0) worker.post(encoderThread::quitSafely);
    }

    private void wake(long delay) {
        if (!closed && resumed && !mapLoading && retiring == 0 && active != null && active.running && !active.inFlight && !ui.hasCallbacks(nextFrame)) {
            ui.postDelayed(nextFrame, delay);
        }
    }

    private void pause(Job job) {
        job.running = false;
        job.epoch++;
        ui.removeCallbacks(nextFrame);
    }

    private void capture() {
        Job job = active;
        if (job == null || !job.running || job.inFlight || !resumed || mapLoading) return;
        int width = viewport.getWidth(), height = viewport.getHeight();
        if (!visible.getAsBoolean() || width <= 0 || height <= 0) {
            if (!job.gated) { job.gated = true; job.epoch++; }
            wake(FRAME_MS);
            return;
        }
        job.gated = false;
        viewport.getLocationInWindow(windowPosition);
        Rect scene = new Rect(windowPosition[0], windowPosition[1], windowPosition[0] + width, windowPosition[1] + height);
        double scale = Math.min(1d, (double) MAX_EDGE / Math.max(width, height));
        int bitmapWidth = Math.max(2, (int) Math.round(width * scale));
        int bitmapHeight = Math.max(2, (int) Math.round(height * scale));
        if (job.frame == null || job.frame.getWidth() != bitmapWidth || job.frame.getHeight() != bitmapHeight) {
            if (job.frame != null) job.frame.recycle();
            try { job.frame = Bitmap.createBitmap(bitmapWidth, bitmapHeight, Bitmap.Config.ARGB_8888); }
            catch (IllegalArgumentException | OutOfMemoryError failure) { job.frame = null; reportFailure(job); return; }
        }
        if (job.width == 0) {
            job.width = Math.max(16, (bitmapWidth + 15) / 16 * 16);
            job.height = Math.max(16, (bitmapHeight + 15) / 16 * 16);
        }
        job.inFlight = true;
        long clock = SystemClock.elapsedRealtimeNanos();
        long epoch = job.epoch;
        try {
            PixelCopy.request(activity.getWindow(), scene, job.frame, result -> encode(job, epoch, clock, result), worker);
        } catch (RuntimeException unavailable) {
            frameComplete(job, clock, false, false);
        }
    }

    private void encode(Job job, long epoch, long clock, int result) {
        boolean written = false, failed = false;
        boolean permitted = !job.discard && job.running && job.epoch == epoch;
        if (permitted && result == PixelCopy.SUCCESS) {
            try {
                if (job.encoder == null) {
                    if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Replay directory unavailable");
                    job.file = File.createTempFile("replay-", ".mp4", directory);
                    job.encoder = new ReplayVideoEncoder(job.file, job.width, job.height, FPS);
                }
                if (!job.discard && job.running && job.epoch == epoch) {
                    if (job.lastEpoch >= 0) job.presentation += job.lastEpoch == epoch
                            ? Math.max(FRAME_NS, clock - job.lastClock) : FRAME_NS;
                    job.encoder.frame(job.frame, job.presentation);
                    job.lastClock = clock;
                    job.lastEpoch = epoch;
                    written = true;
                }
            } catch (IOException | RuntimeException | OutOfMemoryError failure) { failed = true; }
        }
        final boolean good = written, error = failed;
        ui.post(() -> frameComplete(job, clock, good || !permitted, error));
    }

    private void frameComplete(Job job, long clock, boolean okay, boolean failed) {
        job.inFlight = false;
        if (job.discard || active != job) { clean(job); return; }
        job.misses = okay ? 0 : job.misses + 1;
        if (failed || job.misses >= 20) {
            reportFailure(job);
        } else if (job.ending) finish(job);
        else wake(Math.max(0, FRAME_MS - (SystemClock.elapsedRealtimeNanos() - clock) / 1_000_000L));
    }

    private void finish(Job job) {
        if (job.cleanupQueued) return;
        job.cleanupQueued = true;
        worker.post(() -> {
            boolean ready = false;
            try {
                if (!job.discard && job.encoder != null && job.lastEpoch >= 0) {
                    job.encoder.finish();
                    ready = job.file != null && job.file.length() > 0;
                }
            } catch (IOException | RuntimeException failure) { /* Report through the UI callback. */ }
            finally { releaseFrames(job); }
            final boolean succeeded = ready;
            ui.post(() -> {
                if (closed || active != job || job.discard) { delete(job.file); retired(job); return; }
                if (!succeeded) { reportFailure(job); return; }
                active = null;
                terminalId = job.id;
                completed = job.file;
                completedId = job.id;
                listener.status(job.id, "ready", "");
            });
        });
    }

    private void reportFailure(Job job) {
        terminalId = Math.max(terminalId, job.id);
        if (job.cleanupQueued) {
            active = null;
            delete(job.file);
            retired(job);
        } else discardActive();
        listener.status(job.id, "error", "这次回放未能生成视频");
    }

    private void discardActive() {
        Job job = active;
        if (job == null) return;
        active = null;
        job.discard = true;
        job.retiring = true;
        retiring++;
        pause(job);
        if (!job.inFlight) clean(job);
    }

    private void clean(Job job) {
        if (job.cleanupQueued) return;
        job.cleanupQueued = true;
        worker.post(() -> { releaseFrames(job); delete(job.file); ui.post(() -> retired(job)); });
    }

    private void retired(Job job) {
        if (job.retiring) { job.retiring = false; retiring--; }
        if (closed && retiring == 0) worker.post(encoderThread::quitSafely);
        else wake(0);
    }

    private static void releaseFrames(Job job) {
        if (job.encoder != null) { job.encoder.close(); job.encoder = null; }
        if (job.frame != null) { job.frame.recycle(); job.frame = null; }
    }

    private void clearCompleted() {
        File file = completed;
        completed = null;
        completedId = 0;
        if (file != null) worker.post(() -> delete(file));
    }

    private static void delete(File file) { if (file != null) file.delete(); }
}
