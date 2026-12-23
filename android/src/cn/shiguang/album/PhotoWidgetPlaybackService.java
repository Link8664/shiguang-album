package cn.shiguang.album;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** Updates a single visible launcher card in response to its Play/Resume action. */
public final class PhotoWidgetPlaybackService extends Service {
    private static final String CHANNEL = "widget-footsteps";
    private static final int NOTIFICATION = 491704;
    private static final long FRAME_INTERVAL_MS = 520L;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private int widget = AppWidgetManager.INVALID_APPWIDGET_ID;
    private Future<?> playing;
    private long generation;
    private int lastStartId;

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        lastStartId = startId;
        if (intent == null) { stopSelf(startId); return START_NOT_STICKY; }
        int requested = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (!PhotoWidgetProvider.ownsWidget(this, requested)) {
            if (playing == null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (!PhotoWidgetProvider.ACTION_PLAY_WIDGET_MAP.equals(intent.getAction()) || !PhotoWidgetProvider.hasRequiredPermissions(this)) {
            PhotoWidgetProvider.refreshOne(this, requested);
            if (playing == null) stopSelf(startId);
            return START_NOT_STICKY;
        }

        Notification notification = notification(requested);
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE);
            else startForeground(NOTIFICATION, notification);
        } catch (RuntimeException unavailable) {
            if (playing == null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        clearPlayback(false);
        widget = requested;
        long turn = ++generation;
        long token = PhotoWidgetProvider.beginPlayback(this, requested);
        playing = worker.submit(() -> play(requested, token, turn));
        return START_NOT_STICKY;
    }

    private void play(int id, long token, long turn) {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
        boolean completedNaturally = false;
        try (PhotoWidgetProvider.Playback scene = PhotoWidgetProvider.loadPlayback(this, id)) {
            if (scene == null) return;
            int total = scene.frameCount();
            int startIndex = scene.resumeStartIndex(this, id);
            for (int index = startIndex; index < total; index++) {
                if (Thread.currentThread().isInterrupted() || !PhotoWidgetProvider.playbackActive(this, id, token)) return;
                long began = SystemClock.elapsedRealtime();
                if (!scene.publish(this, id, token, index)) return;
                if (index == total - 1) completedNaturally = true;
                Thread.sleep(Math.max(1L, FRAME_INTERVAL_MS - (SystemClock.elapsedRealtime() - began)));
            }
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (Exception unavailable) {
            // Return to the normal card when the album is no longer available.
        } finally {
            final boolean resetToIdle = completedNaturally;
            ui.post(() -> {
                if (turn != generation) return;
                clearPlayback(resetToIdle);
                stopSelf(lastStartId);
            });
        }
    }

    private void clearPlayback(boolean clearPausedState) {
        generation++;
        if (playing != null) playing.cancel(true);
        playing = null;
        if (widget != AppWidgetManager.INVALID_APPWIDGET_ID) {
            if (clearPausedState) PhotoWidgetProvider.clearPausedState(this, widget);
            PhotoWidgetProvider.stopPlayback(widget);
            PhotoWidgetProvider.refreshOne(this, widget);
            widget = AppWidgetManager.INVALID_APPWIDGET_ID;
        }
    }

    private Notification notification(int id) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "桌面足迹回放", NotificationManager.IMPORTANCE_MIN));
        int icon = getResources().getIdentifier("ic_widget_play", "drawable", getPackageName());
        return new Notification.Builder(this, CHANNEL).setSmallIcon(icon)
                .setContentTitle("拾光 · 桌面足迹回放").setOnlyAlertOnce(true).setOngoing(true)
                .setVisibility(Notification.VISIBILITY_SECRET)
                .addAction(new Notification.Action.Builder(null, "暂停回放", PhotoWidgetProvider.playbackIntent(this, id, true)).build())
                .build();
    }

    @Override public void onTimeout(int startId) { clearPlayback(false); stopSelf(lastStartId); }

    @Override public void onDestroy() {
        clearPlayback(false);
        worker.shutdownNow();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
