package cn.shiguang.album;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.IntentSender;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** A single or batch system-confirmed trash/delete operation bound to MediaStore identity snapshots. */
final class PhotoTrash {
    interface Callback {
        void removed(DeviceLibrary.TrashTarget target);
        void removedBatch(List<DeviceLibrary.TrashTarget> targets, long totalBytes);
        void cancelled(String id);
        void cancelledBatch(List<String> ids);
        void error(String id, String message);
        void errorBatch(List<String> ids, String message);
    }

    private static final String STATE_ID = "photoTrash.id";
    private static final String STATE_URI = "photoTrash.uri";
    private static final String STATE_VOLUME = "photoTrash.volume";
    private static final String STATE_VERSION = "photoTrash.version";
    private static final String STATE_CHANGE = "photoTrash.change";
    private static final String STATE_STAGE = "photoTrash.stage";
    private static final int STAGE_TRASH = 1;
    private static final int STAGE_WRITE_DELETE = 2;
    private static final int STAGE_APP_CONFIRM = 3;
    private static final int STAGE_BATCH_TRASH = 4;
    private static final int STAGE_BATCH_APP_CONFIRM = 5;

    private final Context context;
    private final ContentResolver resolver;
    private final Callback callback;
    private DeviceLibrary.TrashTarget pending;
    private List<DeviceLibrary.TrashTarget> pendingBatch;
    private long pendingBatchBytes;
    private int stage;
    private AlertDialog appConfirmation;

    PhotoTrash(Context context, Callback callback) {
        this.context = context.getApplicationContext();
        this.resolver = context.getContentResolver();
        this.callback = callback;
    }

    boolean active() {
        return pending != null || (pendingBatch != null && !pendingBatch.isEmpty());
    }

    String pendingId() {
        return pending == null ? null : pending.id;
    }

    void begin(Activity activity, DeviceLibrary.TrashTarget target, int requestCode) {
        if (active()) {
            callback.error(target.id, "已有照片正在等待系统确认");
            return;
        }
        if (!matchesCurrentIdentity(target)) {
            callback.error(target.id, "照片已发生变化，请刷新后重试");
            return;
        }
        pending = target;
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                PendingIntent confirmation = MediaStore.createTrashRequest(
                        resolver, Collections.singletonList(target.uri), true);
                stage = STAGE_TRASH;
                activity.startIntentSenderForResult(confirmation.getIntentSender(), requestCode,
                        null, 0, 0, 0);
                return;
            }
            stage = STAGE_APP_CONFIRM;
            showAndroid10Confirmation(activity, requestCode);
        } catch (IntentSender.SendIntentException unavailable) {
            fail("无法打开系统确认窗口");
        } catch (SecurityException denied) {
            fail("系统拒绝了这次删除请求");
        } catch (RuntimeException failure) {
            fail("无法请求系统回收站");
        }
    }

    void beginBatch(Activity activity, List<DeviceLibrary.TrashTarget> targets, int requestCode) {
        List<String> requestedIds = new ArrayList<>();
        if (targets != null) for (DeviceLibrary.TrashTarget t : targets) requestedIds.add(t.id);
        if (active()) {
            callback.errorBatch(requestedIds, "已有照片正在等待系统确认");
            return;
        }
        if (targets == null || targets.isEmpty()) {
            callback.errorBatch(requestedIds, "没有可清理的照片");
            return;
        }
        List<DeviceLibrary.TrashTarget> valid = new ArrayList<>();
        List<Uri> uris = new ArrayList<>();
        long bytes = 0L;
        for (DeviceLibrary.TrashTarget target : targets) {
            long size = queryValidatedSize(target);
            if (size >= 0L) {
                valid.add(target);
                uris.add(target.uri);
                bytes += size;
            }
        }
        if (valid.isEmpty()) {
            callback.errorBatch(requestedIds, "所选照片已变化或已移除，请刷新后重试");
            return;
        }
        pendingBatch = valid;
        pendingBatchBytes = bytes;
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                PendingIntent confirmation = MediaStore.createTrashRequest(resolver, uris, true);
                stage = STAGE_BATCH_TRASH;
                activity.startIntentSenderForResult(confirmation.getIntentSender(), requestCode,
                        null, 0, 0, 0);
                return;
            }
            stage = STAGE_BATCH_APP_CONFIRM;
            showAndroid10BatchConfirmation(activity);
        } catch (IntentSender.SendIntentException unavailable) {
            failBatch("无法打开系统确认窗口");
        } catch (SecurityException denied) {
            failBatch("系统拒绝了批量删除请求");
        } catch (RuntimeException failure) {
            failBatch("无法请求系统回收站");
        }
    }

    void onActivityResult(int resultCode) {
        if (pendingBatch != null && stage == STAGE_BATCH_TRASH) {
            List<DeviceLibrary.TrashTarget> completed = pendingBatch;
            long bytes = pendingBatchBytes;
            clear();
            if (resultCode != Activity.RESULT_OK) {
                List<String> ids = new ArrayList<>(completed.size());
                for (DeviceLibrary.TrashTarget target : completed) ids.add(target.id);
                callback.cancelledBatch(ids);
            } else {
                callback.removedBatch(completed, bytes);
            }
            return;
        }
        DeviceLibrary.TrashTarget target = pending;
        int completedStage = stage;
        if (target == null) return;
        if (resultCode != Activity.RESULT_OK) {
            clear();
            callback.cancelled(target.id);
            return;
        }
        if (completedStage == STAGE_TRASH) {
            clear();
            callback.removed(target);
            return;
        }
        if (completedStage != STAGE_WRITE_DELETE || !matchesCurrentIdentity(target)) {
            fail("照片已发生变化，未执行删除");
            return;
        }
        try {
            int deleted = resolver.delete(target.uri, null, null);
            if (deleted != 1) {
                fail("系统未删除这张照片");
                return;
            }
            clear();
            callback.removed(target);
        } catch (SecurityException denied) {
            fail("系统未授予删除权限");
        } catch (RuntimeException failure) {
            fail("删除照片失败");
        }
    }

    void save(Bundle state) {
        if (pending == null) return;
        state.putString(STATE_ID, pending.id);
        state.putString(STATE_URI, pending.uri.toString());
        state.putString(STATE_VOLUME, pending.volume);
        state.putString(STATE_VERSION, pending.mediaVersion);
        state.putString(STATE_CHANGE, pending.changeToken);
        state.putInt(STATE_STAGE, stage);
    }

    void restore(Bundle state) {
        if (state == null || !state.containsKey(STATE_ID)) return;
        String id = state.getString(STATE_ID);
        String uri = state.getString(STATE_URI);
        String volume = state.getString(STATE_VOLUME);
        String version = state.getString(STATE_VERSION);
        String change = state.getString(STATE_CHANGE);
        int restoredStage = state.getInt(STATE_STAGE, 0);
        if (!DeviceLibrary.isPhotoId(id) || uri == null || volume == null
                || version == null || change == null
                || (restoredStage != STAGE_TRASH && restoredStage != STAGE_WRITE_DELETE
                && restoredStage != STAGE_APP_CONFIRM)) return;
        try {
            long mediaId = ContentUris.parseId(Uri.parse(uri));
            boolean isVideo = DeviceLibrary.isVideoId(id);
            Uri baseUri = isVideo
                    ? MediaStore.Video.Media.getContentUri(volume)
                    : MediaStore.Images.Media.getContentUri(volume);
            Uri expectedUri = ContentUris.withAppendedId(baseUri, mediaId);
            String expectedId = isVideo
                    ? DeviceLibrary.videoId(volume, mediaId)
                    : DeviceLibrary.photoId(volume, mediaId);
            if (!id.equals(expectedId) || !uri.equals(expectedUri.toString())) return;
            pending = new DeviceLibrary.TrashTarget(id, expectedUri, volume, version, change);
            stage = restoredStage;
        } catch (RuntimeException invalidState) {
            // A stale or incomplete saved state cannot authorize a deletion.
        }
    }

    void resume(Activity activity, int requestCode) {
        if (pending != null && stage == STAGE_APP_CONFIRM && appConfirmation == null) {
            showAndroid10Confirmation(activity, requestCode);
        }
    }

    private void showAndroid10Confirmation(final Activity activity, final int requestCode) {
        if (pending == null || appConfirmation != null) return;
        appConfirmation = new AlertDialog.Builder(activity)
                .setTitle("删除这张照片？")
                .setMessage("Android 10 不提供系统回收站。这会从系统图库永久删除所选照片。")
                .setNegativeButton("取消", (dialog, which) -> {
                    cancelPending();
                })
                .setOnCancelListener(dialog -> cancelPending())
                .setPositiveButton("继续删除", (dialog, which) -> deleteOnAndroid10(activity, requestCode))
                .setOnDismissListener(dialog -> appConfirmation = null)
                .create();
        appConfirmation.show();
    }

    private void deleteOnAndroid10(Activity activity, int requestCode) {
        if (pending == null || !matchesCurrentIdentity(pending)) {
            fail("照片已发生变化，未执行删除");
            return;
        }
        try {
            int deleted = resolver.delete(pending.uri, null, null);
            DeviceLibrary.TrashTarget removed = pending;
            clear();
            if (deleted == 1) callback.removed(removed);
            else callback.error(removed.id, "系统未删除这张照片");
        } catch (RecoverableSecurityException recoverable) {
            stage = STAGE_WRITE_DELETE;
            try {
                activity.startIntentSenderForResult(
                        recoverable.getUserAction().getActionIntent().getIntentSender(), requestCode,
                        null, 0, 0, 0);
            } catch (IntentSender.SendIntentException unavailable) {
                fail("无法打开系统确认窗口");
            }
        } catch (SecurityException denied) {
            fail("系统拒绝了这次删除请求");
        } catch (RuntimeException failure) {
            fail("删除照片失败");
        }
    }

    private boolean matchesCurrentIdentity(DeviceLibrary.TrashTarget target) {
        return queryValidatedSize(target) >= 0L;
    }

    private long queryValidatedSize(DeviceLibrary.TrashTarget target) {
        if (target == null || target.uri == null || target.id == null) return -1L;
        boolean isVideo = DeviceLibrary.isVideoId(target.id);
        String[] projection = Build.VERSION.SDK_INT >= 30
                ? new String[] {
                        MediaStore.MediaColumns._ID,
                        MediaStore.MediaColumns.SIZE,
                        MediaStore.MediaColumns.VOLUME_NAME,
                        MediaStore.MediaColumns.IS_TRASHED
                }
                : new String[] {
                        MediaStore.MediaColumns._ID,
                        MediaStore.MediaColumns.SIZE,
                        MediaStore.MediaColumns.VOLUME_NAME
                };
        Cursor cursor = null;
        try {
            cursor = resolver.query(target.uri, projection, null, null, null);
            if (cursor == null || !cursor.moveToFirst()) return -1L;
            long mediaId = cursor.getLong(0);
            long size = cursor.isNull(1) ? 0L : cursor.getLong(1);
            String volume = cursor.isNull(2) ? MediaStore.VOLUME_EXTERNAL : cursor.getString(2);
            if (Build.VERSION.SDK_INT >= 30 && !cursor.isNull(3) && cursor.getInt(3) != 0) {
                return -1L;
            }
            String expectedId = isVideo
                    ? DeviceLibrary.videoId(volume, mediaId)
                    : DeviceLibrary.photoId(volume, mediaId);
            boolean matched = target.id.equals(expectedId)
                    && mediaId == ContentUris.parseId(target.uri)
                    && target.volume.equals(volume);
            return matched ? Math.max(0L, size) : -1L;
        } catch (RuntimeException unavailable) {
            return -1L;
        } finally {
            if (cursor != null) cursor.close();
        }
    }

    private void showAndroid10BatchConfirmation(final Activity activity) {
        if (pendingBatch == null || appConfirmation != null) return;
        final int count = pendingBatch.size();
        appConfirmation = new AlertDialog.Builder(activity)
                .setTitle("删除这 " + count + " 张照片？")
                .setMessage("Android 10 不提供系统回收站。这会从系统图库永久删除所选照片。")
                .setNegativeButton("取消", (dialog, which) -> cancelPendingBatch())
                .setOnCancelListener(dialog -> cancelPendingBatch())
                .setPositiveButton("继续删除", (dialog, which) -> {
                    List<DeviceLibrary.TrashTarget> targets = pendingBatch;
                    clear();
                    if (targets == null || targets.isEmpty()) return;
                    List<DeviceLibrary.TrashTarget> removed = new ArrayList<>();
                    long bytes = 0L;
                    for (DeviceLibrary.TrashTarget t : targets) {
                        long sz = queryValidatedSize(t);
                        if (sz < 0L) continue;
                        try {
                            if (resolver.delete(t.uri, null, null) == 1) {
                                removed.add(t);
                                bytes += sz;
                            }
                        } catch (RuntimeException ignored) { }
                    }
                    if (!removed.isEmpty()) callback.removedBatch(removed, bytes);
                    else {
                        List<String> ids = new ArrayList<>(targets.size());
                        for (DeviceLibrary.TrashTarget t : targets) ids.add(t.id);
                        callback.errorBatch(ids, "系统未授予批量删除权限");
                    }
                })
                .setOnDismissListener(dialog -> appConfirmation = null)
                .create();
        appConfirmation.show();
    }

    private void fail(String message) {
        String id = pending == null ? "" : pending.id;
        clear();
        callback.error(id, message);
    }

    private void failBatch(String message) {
        List<String> ids = new ArrayList<>();
        if (pendingBatch != null) for (DeviceLibrary.TrashTarget t : pendingBatch) ids.add(t.id);
        clear();
        callback.errorBatch(ids, message);
    }

    private void cancelPending() {
        DeviceLibrary.TrashTarget target = pending;
        clear();
        if (target != null) callback.cancelled(target.id);
    }

    private void cancelPendingBatch() {
        List<String> ids = new ArrayList<>();
        if (pendingBatch != null) for (DeviceLibrary.TrashTarget t : pendingBatch) ids.add(t.id);
        clear();
        callback.cancelledBatch(ids);
    }

    private void clear() {
        pending = null;
        pendingBatch = null;
        pendingBatchBytes = 0L;
        stage = 0;
        appConfirmation = null;
    }
}
