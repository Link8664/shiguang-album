package cn.shiguang.album;

import android.content.Context;
import android.os.Build;
import android.provider.MediaStore;
import android.util.AtomicFile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.TreeSet;

final class PhotoBackfillCheckpoint {
    /** Only reuse a stored plan when Android can identify the same fully authorized library. */
    static String libraryRevision(Context context) {
        if (Build.VERSION.SDK_INT < 30 || !PhotoWidgetProvider.hasFullPhotoLocationPermissions(context)) return null;
        try {
            JSONArray revision = new JSONArray().put(Locale.getDefault().toLanguageTag());
            for (String volume : new TreeSet<>(MediaStore.getExternalVolumeNames(context))) {
                revision.put(new JSONArray().put(volume).put(MediaStore.getVersion(context, volume))
                        .put(MediaStore.getGeneration(context, volume)));
            }
            return revision.length() > 1 ? revision.toString() : null;
        } catch (Exception unavailable) {
            return null;
        }
    }

    private static AtomicFile file(Context context, String task) {
        return new AtomicFile(new File(context.getFilesDir(), "backfill-" + task + ".json"));
    }

    static boolean exists(Context context, String task) { return file(context, task).getBaseFile().isFile(); }

    static JSONObject read(Context context, String task, String libraryRevision) {
        if (libraryRevision == null) return null;
        try {
            JSONObject value = new JSONObject(new String(file(context, task).readFully(), StandardCharsets.UTF_8));
            return libraryRevision.equals(value.optString("library")) ? value : null;
        } catch (Exception unavailable) { return null; }
    }

    static void write(Context context, String task, String revision, String token, JSONArray items) {
        if (revision == null) return;
        AtomicFile file = file(context, task);
        FileOutputStream output = null;
        try {
            byte[] encoded = new JSONObject().put("library", revision).put("token", token).put("items", items)
                    .toString().getBytes(StandardCharsets.UTF_8);
            output = file.startWrite();
            output.write(encoded);
            file.finishWrite(output);
        } catch (Exception unavailable) {
            if (output != null) file.failWrite(output);
        }
    }

    static void clear(Context context, String task) { file(context, task).delete(); }

    private PhotoBackfillCheckpoint() {}
}
