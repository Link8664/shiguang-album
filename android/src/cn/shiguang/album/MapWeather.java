package cn.shiguang.album;

import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Shader;

final class MapWeather {
    static final class Reading {
        final String kind;
        final String thermal;
        final float opacity;

        Reading(String kind, String thermal, float opacity) {
            this.kind = kind;
            this.thermal = thermal;
            this.opacity = opacity;
        }
    }

    private static final Shader WARM_GLOW = glow(0x4affd998);
    private static final Shader COOL_GLOW = glow(0x4ca8cde2);
    private static final Shader FOG_GLOW = glow(0x62e5f5f3);
    private static final Shader CLOUD_SHADE = glow(0x52304464);
    private static final Shader FLAKE = glow(0xe6f8fcff);
    private static final Shader RAIN_LIGHT = rain(0x9b709aaf);
    private static final Shader RAIN_DARK = rain(0x99d2eafb);
    private static final Shader RAIN_WASH = new LinearGradient(0, 0, 0, 1, 0x36507899, 0x0047789c, Shader.TileMode.CLAMP);
    private static final Shader STORM_WASH = new LinearGradient(0, 0, 0, 1, 0x46506487, 0x00506487, Shader.TileMode.CLAMP);

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path symbol = new Path();
    private final float density;

    MapWeather(float density) {
        this.density = density;
    }

    private static Shader glow(int color) {
        return new RadialGradient(0, 0, 1, color, color & 0x00ffffff, Shader.TileMode.CLAMP);
    }

    private static Shader rain(int color) {
        return new LinearGradient(0, 0, 0, 1, new int[] {color & 0x00ffffff, color, color & 0x00ffffff},
                new float[] {0, .76f, 1}, Shader.TileMode.CLAMP);
    }

    void drawAtmosphere(Canvas canvas, int width, int height, Reading weather, boolean dark, float seconds) {
        paint.setStyle(Paint.Style.FILL);
        int alpha = Math.min(255, Math.round(316 * weather.opacity));
        paint.setAlpha(alpha);
        float drift = (float) Math.sin(seconds * .34);
        if ("hot".equals(weather.thermal)) drawGlow(canvas, WARM_GLOW, width * .24f, 0, width * .67f, height * .6f);
        if ("cold".equals(weather.thermal)) drawGlow(canvas, COOL_GLOW, width * .76f, 0, width * .67f, height * .6f);

        switch (weather.kind) {
            case "sun":
                drawGlow(canvas, WARM_GLOW, width * (.86f + drift * .045f), height * .08f, width * .57f, height * .60f);
                break;
            case "cloud":
                drawGlow(canvas, dark ? CLOUD_SHADE : COOL_GLOW, width * (.26f + drift * .12f), height * .14f, width * .76f, height * .30f);
                drawGlow(canvas, COOL_GLOW, width * (.82f - drift * .075f), height * .32f, width * .62f, height * .24f);
                break;
            case "fog":
                drawGlow(canvas, FOG_GLOW, width * (.20f + drift * .13f), height * .33f, width * .74f, height * .30f);
                drawGlow(canvas, FOG_GLOW, width * (.88f - drift * .10f), height * .66f, width * .73f, height * .30f);
                break;
            case "rain": case "storm":
                boolean storm = "storm".equals(weather.kind);
                int saved = canvas.save();
                canvas.scale(width, height);
                paint.setShader(storm ? STORM_WASH : RAIN_WASH);
                canvas.drawRect(0, 0, 1, 1, paint);
                canvas.restoreToCount(saved);
                drawGlow(canvas, dark || storm ? CLOUD_SHADE : COOL_GLOW,
                        width * (.62f - drift * .10f), height * .34f, width * .77f, height * .26f);
                drawRain(canvas, width, height, storm, dark, seconds, alpha);
                break;
            case "snow":
                drawGlow(canvas, COOL_GLOW, width * .65f, height * .03f, width * .70f, height * .64f);
                drawSnow(canvas, width, height, seconds);
                break;
            default:
                break;
        }
        paint.setShader(null);
        paint.setAlpha(255);
    }

    private void drawGlow(Canvas canvas, Shader shader, float x, float y, float width, float height) {
        int saved = canvas.save();
        canvas.translate(x, y);
        canvas.scale(width, height);
        paint.setShader(shader);
        canvas.drawCircle(0, 0, 1, paint);
        canvas.restoreToCount(saved);
    }

    private void drawSnow(Canvas canvas, int width, int height, float seconds) {
        paint.setShader(FLAKE);
        for (int i = 0; i < 24; i++) {
            float depth = .65f + (i % 4) * .22f;
            float startY = (i * 47 % 101) / 101f;
            float falling = (startY + seconds * .12f * depth) % 1f;
            float y = falling * (height + 38 * density) - 28 * density;
            float x = (i * 37 % 101) / 101f * (width + 20 * density) - 10 * density;
            x += (float) Math.sin(seconds * .75f + i) * 7 * density;
            float scale = 3 * density * depth;
            int saved = canvas.save();
            canvas.translate(x, y);
            canvas.scale(scale, scale);
            canvas.drawCircle(0, 0, .9f, paint);
            canvas.restoreToCount(saved);
        }
    }

    private void drawRain(Canvas canvas, int width, int height, boolean storm, boolean dark, float seconds, int alpha) {
        float reach = width * (storm ? .22f : .14f);
        int count = storm ? 34 : 26;
        Shader streak = dark ? RAIN_DARK : RAIN_LIGHT;
        paint.setStrokeCap(Paint.Cap.ROUND);
        for (int i = 0; i < count; i++) {
            float depth = .65f + i % 5 * .17f;
            float phase = ((i * 47 % 101) / 101f + seconds * (storm ? .84f : .62f) * depth) % 1f;
            float landingX = width * ((i * 37 + 9) % 101) / 101f;
            float landingY = height * (.54f + (i * 13 % 43) * .01f);
            if (phase < .77f) {
                float fall = phase / .77f;
                float length = (storm ? 19 : 14) * density * depth;
                float x = landingX + (1 - fall) * reach;
                float y = -length + (landingY + length) * fall;
                paint.setAlpha(alpha);
                paint.setShader(streak);
                int saved = canvas.save();
                canvas.translate(x, y - length);
                canvas.scale(length, length);
                paint.setStrokeWidth(.068f);
                canvas.drawLine(storm ? .34f : .22f, 0, 0, 1, paint);
                canvas.restoreToCount(saved);
            } else if (seconds > 0 && i % 2 == 0) {
                drawRainImpact(canvas, landingX, landingY, (phase - .77f) / .23f, depth, dark, alpha);
            }
        }
    }

    private void drawRainImpact(Canvas canvas, float x, float y, float time, float depth, boolean dark, int alpha) {
        float fade = 1 - time;
        float size = depth * density;
        float radius = (2 + 6 * time) * size;
        paint.setShader(null);
        paint.setColor(dark ? 0xffe0f1ff : 0xff5a8198);
        paint.setAlpha(Math.round(alpha * fade * .46f));
        paint.setStrokeWidth(.6f * density);
        paint.setStyle(Paint.Style.STROKE);
        canvas.drawOval(x - radius, y - radius * .26f, x + radius, y + radius * .26f, paint);
        paint.setStyle(Paint.Style.FILL);
        float hop = 22 * size * time * fade;
        float spread = (2 + 7 * time) * size;
        canvas.drawCircle(x - spread, y - hop, .85f * size, paint);
        canvas.drawCircle(x + spread * .72f, y - hop * .79f, .65f * size, paint);
    }

    void drawSymbol(Canvas canvas, float x, float y, float size, String kind, int color) {
        int saved = canvas.save();
        canvas.translate(x, y);
        canvas.scale(size / 18, size / 18);
        paint.setColor(color);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStrokeWidth(1.35f);
        symbol.rewind();
        switch (kind) {
            case "sun":
                canvas.drawCircle(9, 9, 3.65f, paint);
                for (int i = 0; i < 8; i++) {
                    float angle = (float) (i * Math.PI / 4);
                    float dx = (float) Math.cos(angle), dy = (float) Math.sin(angle);
                    canvas.drawLine(9 + dx * 6.2f, 9 + dy * 6.2f, 9 + dx * 8, 9 + dy * 8, paint);
                }
                break;
            case "none":
                canvas.drawRoundRect(7, 2, 11, 13, 2, 2, paint);
                canvas.drawCircle(9, 14, 2.7f, paint);
                break;
            default:
                symbol.moveTo(4.6f, 12);
                symbol.cubicTo(.8f, 12, .7f, 6.6f, 4.9f, 6.3f);
                symbol.cubicTo(6.4f, 1.3f, 13.1f, 1.6f, 14.1f, 6.6f);
                symbol.cubicTo(18.8f, 6.6f, 18.3f, 12, 14.3f, 12);
                canvas.drawPath(symbol, paint);
                if ("fog".equals(kind) || "cloud".equals(kind)) {
                    canvas.drawLine(4.8f, 12, 14.3f, 12, paint);
                    if ("fog".equals(kind)) canvas.drawLine(6, 15.5f, 14, 15.5f, paint);
                } else if ("snow".equals(kind)) {
                    for (int i = 0; i < 3; i++) canvas.drawPoint(6 + i * 3, 15 + (i % 2), paint);
                } else if ("storm".equals(kind)) {
                    canvas.drawLine(10, 10, 7.7f, 13.7f, paint);
                    canvas.drawLine(7.7f, 13.7f, 10.6f, 13.7f, paint);
                    canvas.drawLine(10.6f, 13.7f, 8.4f, 17, paint);
                } else {
                    for (int i = 0; i < 3; i++) canvas.drawLine(6.3f + i * 3.3f, 12.3f, 5.3f + i * 3.3f, 16, paint);
                }
                break;
        }
        paint.setStyle(Paint.Style.FILL);
        canvas.restoreToCount(saved);
    }
}
