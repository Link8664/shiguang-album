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

import java.util.Collections;

/** A single system-confirmed trash/delete operation bound to a MediaStore identity snapshot. */
final class PhotoTrash {
    interface Callback {
        void removed(DeviceLibrary.TrashTarget target);
        void cancelled(String id);
        void error(String id, String message);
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

    private final Context context;
    private final ContentResolver resolver;
    private final Callback callback;
    private DeviceLibrary.TrashTarget pending;
    private int stage;
    private AlertDialog appConfirmation;

    PhotoTrash(Context context, Callback callback) {
        this.context = context.getApplicationContext();
        this.resolver = context.getContentResolver();
        this.callback = callback;
    }

    boolean active() {
        return pending != null;
    }

    String pendingId() {
        return pending == null ? null : pending.id;
    }

    void begin(Activity activity, DeviceLibrary.TrashTarget target, int requestCode) {
        if (pending != null) {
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

    void onActivityResult(int resultCode) {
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
            Uri expectedUri = ContentUris.withAppendedId(MediaStore.Images.Media.getContentUri(volume), mediaId);
            if (!id.equals(DeviceLibrary.photoId(volume, mediaId)) || !uri.equals(expectedUri.toString())) return;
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
        String[] projection = new String[] {
                MediaStore.Images.Media._ID,
                MediaStore.Images.Media.SIZE,
                MediaStore.Images.Media.VOLUME_NAME,
                Build.VERSION.SDK_INT >= 30 ? MediaStore.Images.Media.GENERATION_MODIFIED
                        : MediaStore.Images.Media.DATE_MODIFIED
        };
        Cursor cursor = null;
        try {
            cursor = resolver.query(target.uri, projection, null, null, null);
            if (cursor == null || !cursor.moveToFirst()) return false;
            long size = cursor.isNull(1) ? 0L : cursor.getLong(1);
            String volume = cursor.isNull(2) ? MediaStore.VOLUME_EXTERNAL : cursor.getString(2);
            long modified = cursor.isNull(3) ? 0L : cursor.getLong(3);
            String change = Build.VERSION.SDK_INT >= 30 ? "g:" + modified
                    : "m:" + modified + ":s:" + size;
            String version = Build.VERSION.SDK_INT >= 30
                    ? MediaStore.getVersion(context, volume) : MediaStore.getVersion(context);
            return target.id.equals(DeviceLibrary.photoId(volume, cursor.getLong(0)))
                    && cursor.getLong(0) == ContentUris.parseId(target.uri)
                    && target.volume.equals(volume) && target.mediaVersion.equals(version)
                    && target.changeToken.equals(change);
        } catch (RuntimeException unavailable) {
            return false;
        } finally {
            if (cursor != null) cursor.close();
        }
    }

    private void fail(String message) {
        String id = pending == null ? "" : pending.id;
        clear();
        callback.error(id, message);
    }

    private void cancelPending() {
        DeviceLibrary.TrashTarget target = pending;
        clear();
        if (target != null) callback.cancelled(target.id);
    }

    private void clear() {
        pending = null;
        stage = 0;
        appConfirmation = null;
    }
}
