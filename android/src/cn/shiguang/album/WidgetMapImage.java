package cn.shiguang.album;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.AtomicFile;

import org.json.JSONArray;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Small, app-private AMap basemap and its matching screen projection for one widget. */
final class WidgetMapImage {
    private static final int MAX_BYTES = 1_500_000;
    private static final long FRESH_MS = 12L * 60L * 60L * 1000L;
    final Bitmap bitmap;
    final JSONArray points;
    final String approval;

    private WidgetMapImage(Bitmap bitmap, JSONArray points, String approval) {
        this.bitmap = bitmap;
        this.points = points;
        this.approval = approval;
    }

    static String key(String value) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        return android.util.Base64.encodeToString(hash, android.util.Base64.NO_WRAP);
    }

    private static AtomicFile file(Context context, int id) {
        return new AtomicFile(new File(context.getCacheDir(), "widget-basemap-" + id + ".bin"));
    }

    static String activeProvider(Context context) {
        android.content.SharedPreferences shiguangMap = context.getSharedPreferences("shiguang-map", Context.MODE_PRIVATE);
        android.content.SharedPreferences amapPrefs = context.getSharedPreferences("map-settings", Context.MODE_PRIVATE);
        String provider = shiguangMap.getString("map-provider", "");
        if ("google".equals(provider)) {
            return shiguangMap.getBoolean("google-consent", false) ? "google" : "";
        }
        if ("offline".equals(provider)) return "";
        if ("amap".equals(provider) || amapPrefs.getBoolean("prefer-online", true)) {
            return amapPrefs.getBoolean("amap-consent", false) ? "amap" : "";
        }
        return "";
    }

    static boolean enabled(Context context) {
        return !activeProvider(context).isEmpty();
    }

    static synchronized boolean fresh(Context context, int id, String key) {
        AtomicFile file = file(context, id);
        if (System.currentTimeMillis() - file.getBaseFile().lastModified() > FRESH_MS) return false;
        try (DataInputStream input = new DataInputStream(file.openRead())) {
            return key.equals(input.readUTF());
        } catch (Exception unavailable) {
            return false;
        }
    }

    static synchronized WidgetMapImage load(Context context, int id, String key) {
        if (!enabled(context)) return null;
        try (DataInputStream input = new DataInputStream(file(context, id).openRead())) {
            if (!key.equals(input.readUTF())) return null;
            String approval = input.readUTF();
            JSONArray points = new JSONArray(input.readUTF());
            int length = input.readInt();
            if (length < 1 || length > MAX_BYTES) return null;
            byte[] image = new byte[length];
            input.readFully(image);
            Bitmap bitmap = BitmapFactory.decodeByteArray(image, 0, length);
            return bitmap == null ? null : new WidgetMapImage(bitmap, points, approval);
        } catch (Exception unavailable) {
            return null;
        }
    }

    static synchronized void save(Context context, int id, String key, PosterMapCapture.Result result, byte[] jpeg) {
        if (jpeg == null || jpeg.length < 1 || jpeg.length > MAX_BYTES || !enabled(context)) return;
        AtomicFile file = file(context, id);
        FileOutputStream output = null;
        try {
            output = file.startWrite();
            DataOutputStream data = new DataOutputStream(output);
            data.writeUTF(key);
            data.writeUTF(result.approval);
            data.writeUTF(result.points.toString());
            data.writeInt(jpeg.length);
            data.write(jpeg);
            data.flush();
            file.finishWrite(output);
        } catch (Exception unavailable) {
            if (output != null) file.failWrite(output);
        }
    }

    static synchronized void delete(Context context, int id) { file(context, id).delete(); }
}
