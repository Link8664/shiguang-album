package cn.shiguang.album;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.text.TextPaint;
import android.text.TextUtils;

final class MapWeather {
    static final class Reading {
        final String label;
        final String temperature;
        final String kind;
        final String thermal;

        Reading(String label, String temperature, String kind, String thermal) {
            this.label = label;
            this.temperature = temperature;
            this.kind = kind;
            this.thermal = thermal;
        }
    }

    private static final Shader WARM_GLOW = glow(0x4affd998);
    private static final Shader COOL_GLOW = glow(0x4ca8cde2);
    private static final Shader FOG_GLOW = glow(0x62e5f5f3);
    private static final Shader FLAKE = glow(0xe6f8fcff);
    private static final Shader RAIN_LIGHT = rain(0x9b709aaf);
    private static final Shader RAIN_DARK = rain(0x99d2eafb);
    private static final Shader RAIN_WASH = new LinearGradient(0, 0, 0, 1, 0x36507899, 0x0047789c, Shader.TileMode.CLAMP);
    private static final Shader STORM_WASH = new LinearGradient(0, 0, 0, 1, 0x46506487, 0x00506487, Shader.TileMode.CLAMP);
    private static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);

    private final TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private final RectF card = new RectF();
    private final Path symbol = new Path();
    private final float density;
    private final Typeface holidayTypeface;
    private final Shader glassLight;
    private final Shader glassDark;

    MapWeather(Context context, float density) {
        this.density = density;
        Typeface typeface;
        try {
            typeface = Typeface.createFromAsset(context.getAssets(), "assets/festival-serif.otf");
        } catch (RuntimeException unavailable) {
            typeface = Typeface.create("serif", Typeface.BOLD);
        }
        holidayTypeface = typeface;
        glassLight = new LinearGradient(0, 9 * density, 0, 45 * density,
                0xe6f9fdfc, 0xb0dcecf2, Shader.TileMode.CLAMP);
        glassDark = new LinearGradient(0, 9 * density, 0, 45 * density,
                0xcd456577, 0xb019303e, Shader.TileMode.CLAMP);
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
        paint.setAlpha(255);
        float drift = (float) Math.sin(seconds * .42);
        if ("hot".equals(weather.thermal)) drawGlow(canvas, WARM_GLOW, width * .24f, 0, width * .67f, height * .6f);
        if ("cold".equals(weather.thermal)) drawGlow(canvas, COOL_GLOW, width * .76f, 0, width * .67f, height * .6f);

        switch (weather.kind) {
            case "sun":
                drawGlow(canvas, WARM_GLOW, width * (.86f + drift * .045f), height * .08f, width * .57f, height * .60f);
                break;
            case "cloud":
                drawGlow(canvas, COOL_GLOW, width * (.26f + drift * .06f), height * .14f, width * .65f, height * .54f);
                break;
            case "fog":
                drawGlow(canvas, FOG_GLOW, width * (.20f + drift * .13f), height * .33f, width * .74f, height * .30f);
                drawGlow(canvas, FOG_GLOW, width * (.88f - drift * .10f), height * .66f, width * .73f, height * .30f);
                break;
            case "rain": case "storm":
                int saved = canvas.save();
                canvas.scale(width, height);
                paint.setShader("storm".equals(weather.kind) ? STORM_WASH : RAIN_WASH);
                canvas.drawRect(0, 0, 1, 1, paint);
                canvas.restoreToCount(saved);
                drawPrecipitation(canvas, width, height, false, dark, seconds);
                break;
            case "snow":
                drawGlow(canvas, COOL_GLOW, width * .65f, height * .03f, width * .70f, height * .64f);
                drawPrecipitation(canvas, width, height, true, dark, seconds);
                break;
            default:
                break;
        }
        paint.setShader(null);
    }

    private void drawGlow(Canvas canvas, Shader shader, float x, float y, float width, float height) {
        int saved = canvas.save();
        canvas.translate(x, y);
        canvas.scale(width, height);
        paint.setShader(shader);
        canvas.drawCircle(0, 0, 1, paint);
        canvas.restoreToCount(saved);
    }

    private void drawPrecipitation(Canvas canvas, int width, int height, boolean snow, boolean dark, float seconds) {
        paint.setShader(snow ? FLAKE : dark ? RAIN_DARK : RAIN_LIGHT);
        paint.setStrokeCap(Paint.Cap.ROUND);
        for (int i = 0; i < 22; i++) {
            float depth = .65f + (i % 4) * .22f;
            float startY = (i * 47 % 101) / 101f;
            float falling = (startY + seconds * (snow ? .12f : .57f) * depth) % 1f;
            float y = falling * (height + 38 * density) - 28 * density;
            float x = (i * 37 % 101) / 101f * (width + 20 * density) - 10 * density;
            x += snow ? (float) Math.sin(seconds * .75f + i) * 6 * density : -falling * 24 * density;
            float scale = (snow ? 3 : 15) * density * depth;
            int saved = canvas.save();
            canvas.translate(x, y);
            canvas.scale(scale, scale);
            if (snow) canvas.drawCircle(0, 0, .9f, paint);
            else {
                paint.setStrokeWidth(.075f);
                canvas.drawLine(0, 0, -.28f, 1, paint);
            }
            canvas.restoreToCount(saved);
        }
    }

    void drawReadout(Canvas canvas, int width, int height, String holiday, Reading weather, boolean dark) {
        boolean hasWeather = weather != null && height >= 49 * density
                && (!weather.label.isEmpty() || !weather.temperature.isEmpty());
        if (hasWeather) drawGlass(canvas, width, weather, dark);
        if (holiday.isEmpty()) return;

        float baseline = (hasWeather ? 75 : 35) * density;
        if (baseline + 4 * density >= height) return;
        paint.setTypeface(holidayTypeface);
        paint.setTextSize(23 * density);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setColor(dark ? 0xd8f1f6eb : 0xd5254943);
        paint.setShadowLayer(5 * density, 0, density, dark ? 0xa50b242d : 0xb6ffffff);
        CharSequence fitted = TextUtils.ellipsize(holiday, paint, Math.max(0, width - 28 * density), TextUtils.TruncateAt.END);
        canvas.drawText(fitted.toString(), width / 2f, baseline, paint);
        paint.clearShadowLayer();
    }

    private void drawGlass(Canvas canvas, int width, Reading weather, boolean dark) {
        paint.setTypeface(MEDIUM);
        paint.setTextSize(17 * density);
        float temperatureWidth = paint.measureText(weather.temperature);
        paint.setTypeface(Typeface.DEFAULT);
        paint.setTextSize(11 * density);
        float labelWidth = paint.measureText(weather.label);
        float gap = weather.temperature.isEmpty() || weather.label.isEmpty() ? 0 : 6 * density;
        float cardWidth = Math.min(width - 24 * density, 47 * density + temperatureWidth + gap + labelWidth);
        if (cardWidth <= 56 * density) return;

        card.set((width - cardWidth) / 2, 9 * density, (width + cardWidth) / 2, 45 * density);
        float radius = 14 * density;
        paint.setColor(0x26112833);
        paint.setShadowLayer(5 * density, 0, 2 * density, 0x4811212b);
        canvas.drawRoundRect(card, radius, radius, paint);
        paint.clearShadowLayer();
        paint.setAlpha(255);
        paint.setShader(dark ? glassDark : glassLight);
        canvas.drawRoundRect(card, radius, radius, paint);
        paint.setShader(null);
        paint.setColor(dark ? 0x68c1e1ec : 0xbbffffff);
        paint.setStrokeWidth(density);
        paint.setStyle(Paint.Style.STROKE);
        canvas.drawRoundRect(card, radius, radius, paint);
        paint.setStyle(Paint.Style.FILL);

        int saved = canvas.save();
        canvas.clipRect(card.left + 8 * density, card.top, card.right - 8 * density, card.bottom);
        paint.setColor(dark ? 0xffeef8fc : 0xff153238);
        drawSymbol(canvas, card.left + 11 * density, card.centerY() - 9 * density, weather.kind);
        float textX = card.left + 36 * density;
        paint.setTextAlign(Paint.Align.LEFT);
        paint.setTypeface(MEDIUM);
        paint.setTextSize(17 * density);
        canvas.drawText(weather.temperature, textX, card.centerY() - (paint.ascent() + paint.descent()) / 2, paint);
        paint.setTypeface(Typeface.DEFAULT);
        paint.setTextSize(11 * density);
        canvas.drawText(weather.label, textX + temperatureWidth + gap,
                card.centerY() - (paint.ascent() + paint.descent()) / 2, paint);
        canvas.restoreToCount(saved);
    }

    private void drawSymbol(Canvas canvas, float x, float y, String kind) {
        int saved = canvas.save();
        canvas.translate(x, y);
        canvas.scale(density, density);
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
