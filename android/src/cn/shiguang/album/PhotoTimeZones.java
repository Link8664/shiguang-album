package cn.shiguang.album;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.ZoneId;

/** Reads the tz-lookup 6.1.25 quadtree (CC0) bundled with the same WebView build. */
final class PhotoTimeZones {
    private final String tree;
    private final String[] zones;

    PhotoTimeZones(Context context) throws Exception {
        try (InputStream input = context.getAssets().open("assets/photo-timezones.json");
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[8192];
            for (int count; (count = input.read(bytes)) >= 0;) output.write(bytes, 0, count);
            JSONObject data = new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8));
            tree = data.getString("tree");
            JSONArray list = data.getJSONArray("zones");
            zones = new String[list.length()];
            for (int index = 0; index < zones.length; index++) zones[index] = list.getString(index);
        }
    }

    ZoneId at(double latitude, double longitude) {
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
        if (latitude >= 90) return ZoneId.of("Etc/GMT");
        double x = (180 + longitude) * 48 / 360.00000000000006, y = (90 - latitude) * 24 / 180.00000000000003;
        int cellX = (int) x, cellY = (int) y;
        int offset = -1, value = code(cellY * 96 + cellX * 2);
        for (int depth = 0; value + zones.length < 3136 && depth < 35; depth++) {
            offset += value + 1;
            x = (x - cellX) * 2 % 2;
            y = (y - cellY) * 2 % 2;
            cellX = (int) x;
            cellY = (int) y;
            value = code(offset * 8 + cellY * 4 + cellX * 2 + 2304);
        }
        int leaf = value + zones.length - 3136;
        if (leaf < 0 || leaf >= zones.length) return null;
        try { return ZoneId.of(zones[leaf]); } catch (RuntimeException unsupported) { return null; }
    }

    private int code(int index) {
        return index >= 0 && index + 1 < tree.length() ? tree.charAt(index) * 56 + tree.charAt(index + 1) - 1995 : 3136;
    }
}
