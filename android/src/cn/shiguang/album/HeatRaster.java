package cn.shiguang.album;

import java.util.Arrays;

/** Accumulates nearby photos into a screen-space density field before coloring it. */
final class HeatRaster {
    private static final int MAX_EDGE = 256;
    private static final int SAMPLES = 256;
    private static final float MAX_INTENSITY = 7;
    private static final float MAX_EXTRA_RADIUS_DP = 6;
    private static final float[] FALLOFF = new float[SAMPLES + 1];
    private static final int[] COLORS = new int[SAMPLES + 1];

    static {
        double edge = Math.exp(-2.7);
        for (int i = 0; i <= SAMPLES; i++) {
            FALLOFF[i] = (float) ((Math.exp(-2.7 * i / SAMPLES) - edge) / (1 - edge));
        }
        float[] stops = {.09f, .25f, .65f, 1.05f, 1.8f, 2.85f, 4.1f, 5.4f, MAX_INTENSITY};
        int[] colors = {0x008470ce, 0x368470ce, 0x778470ce, 0x998470ce, 0xab698fde,
                0xb859c8bc, 0xc3ebd37b, 0xcde984ad, 0xd3df70a6};
        int stop = 1;
        for (int i = 0; i <= SAMPLES; i++) {
            float value = i * MAX_INTENSITY / SAMPLES;
            while (value > stops[stop]) stop++;
            float fraction = Math.max(0, (value - stops[stop - 1]) / (stops[stop] - stops[stop - 1]));
            COLORS[i] = mix(colors[stop - 1], colors[stop], fraction);
        }
    }

    private float[] field = new float[0];
    private int[] pixels = new int[0];
    private float scaleX;
    private float scaleY;
    private int width;
    private int height;

    private static float radiusDp(float zoom) {
        return 8.5f + .65f * Math.max(0, Math.min(10, 14 - zoom));
    }

    static float margin(float density, float zoom) {
        return (radiusDp(zoom) + MAX_EXTRA_RADIUS_DP) * density;
    }

    void reset(int viewWidth, int viewHeight, float density) {
        float step = Math.max(2 * density, (float) Math.max(viewWidth, viewHeight) / MAX_EDGE);
        width = Math.max(1, (int) Math.ceil(viewWidth / step));
        height = Math.max(1, (int) Math.ceil(viewHeight / step));
        scaleX = (float) width / viewWidth;
        scaleY = (float) height / viewHeight;
        if (field.length != width * height) {
            field = new float[width * height];
            pixels = new int[field.length];
        } else {
            Arrays.fill(field, 0);
        }
    }

    void add(int x, int y, int count, float density, float zoom) {
        float weight = (float) Math.log(count);
        float radius = (radiusDp(zoom) + Math.min(MAX_EXTRA_RADIUS_DP, 1.5f * weight)) * density;
        float strength = 1 + .88f * weight;
        float cx = x * scaleX - .5f, cy = y * scaleY - .5f;
        float rx = radius * scaleX, ry = radius * scaleY;
        int left = Math.max(0, (int) Math.ceil(cx - rx));
        int right = Math.min(width - 1, (int) Math.floor(cx + rx));
        int top = Math.max(0, (int) Math.ceil(cy - ry));
        int bottom = Math.min(height - 1, (int) Math.floor(cy + ry));
        for (int row = top; row <= bottom; row++) {
            float dy = (row - cy) / ry;
            for (int column = left; column <= right; column++) {
                float dx = (column - cx) / rx;
                int sample = (int) ((dx * dx + dy * dy) * SAMPLES);
                if (sample < SAMPLES) field[row * width + column] += FALLOFF[sample] * strength;
            }
        }
    }

    int[] pixels() {
        for (int i = 0; i < field.length; i++) {
            pixels[i] = COLORS[Math.min(SAMPLES, (int) (field[i] * SAMPLES / MAX_INTENSITY))];
        }
        return pixels;
    }

    int width() { return width; }
    int height() { return height; }

    private static int mix(int from, int to, float fraction) {
        int result = 0;
        for (int shift = 0; shift <= 24; shift += 8) {
            int a = (from >>> shift) & 255, b = (to >>> shift) & 255;
            result |= Math.round(a + (b - a) * fraction) << shift;
        }
        return result;
    }
}
