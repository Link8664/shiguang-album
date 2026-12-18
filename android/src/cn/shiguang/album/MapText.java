package cn.shiguang.album;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Shader;
import android.graphics.Typeface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

final class MapText {
    private static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);
    private static final Typeface LIGHT = Typeface.create("sans-serif-light", Typeface.NORMAL);
    private static final Locale SIMPLIFIED = Locale.SIMPLIFIED_CHINESE;
    private static final Locale TRADITIONAL = Locale.TRADITIONAL_CHINESE;

    private static final class SunArc {
        final float[] points;
        final float markerX, markerY, horizon;

        SunArc(float[] points, float markerX, float markerY, float horizon) {
            this.points = points;
            this.markerX = markerX;
            this.markerY = markerY;
            this.horizon = horizon;
        }

        static SunArc read(JSONObject value) {
            if (value == null) return null;
            JSONArray curve = value.optJSONArray("curve"), marker = value.optJSONArray("marker");
            double horizon = value.optDouble("horizon");
            if (curve == null || curve.length() < 2 || curve.length() > 56 || !unit(horizon)) return null;
            float[] points = new float[curve.length() * 2];
            for (int index = 0; index < curve.length(); index++) {
                JSONArray point = curve.optJSONArray(index);
                if (!pointIsValid(point)) return null;
                points[2 * index] = (float) point.optDouble(0);
                points[2 * index + 1] = (float) point.optDouble(1);
            }
            if (!pointIsValid(marker)) return null;
            return new SunArc(points, (float) marker.optDouble(0), (float) marker.optDouble(1), (float) horizon);
        }

        private static boolean pointIsValid(JSONArray point) {
            return point != null && unit(point.optDouble(0)) && unit(point.optDouble(1));
        }

        private static boolean unit(double value) { return value >= 0 && value <= 1; }
    }

    static final class Readout {
        final String layer;
        final String style;
        final float size;
        final float x;
        final float y;
        final boolean vertical;
        final boolean traditional;
        final List<List<String>> lines;
        final SunArc sunArc;

        Readout(JSONObject value, boolean traditional, List<List<String>> lines) {
            layer = value.optString("layer");
            style = value.optString("style");
            size = bounded(value, "size", 20, 12, 68);
            x = bounded(value, "x", 50, 0, 100) / 100;
            y = bounded(value, "y", 0, 0, 100) / 100;
            vertical = value.optBoolean("vertical");
            this.traditional = traditional;
            this.lines = lines;
            sunArc = "sun".equals(layer) ? SunArc.read(value.optJSONObject("sunArc")) : null;
        }
    }

    static List<Readout> read(JSONArray values, String language) {
        if (values == null) return Collections.emptyList();
        List<Readout> output = new ArrayList<>(5);
        for (int index = 0; index < Math.min(values.length(), 5); index++) {
            JSONObject value = values.optJSONObject(index);
            if (value == null) continue;
            JSONArray lines = value.optJSONArray("lines");
            String layer = value.optString("layer"), style = value.optString("style");
            if (lines == null || !("weather".equals(layer) || "holiday".equals(layer) || "date".equals(layer) || "place".equals(layer) || "sun".equals(layer))
                    || !("overlay".equals(style) || "glass".equals(style) || "plain".equals(style) || "stamp".equals(style))) continue;
            List<List<String>> content = new ArrayList<>(3);
            for (int line = 0; line < Math.min(lines.length(), 3); line++) {
                List<String> units = new ArrayList<>();
                if (value.optBoolean("vertical")) {
                    JSONArray parts = lines.optJSONArray(line);
                    if (parts == null) continue;
                    for (int part = 0; part < Math.min(parts.length(), 56); part++) addText(units, parts.opt(part), 24);
                } else addText(units, lines.opt(line), 56);
                if (!units.isEmpty()) content.add(units);
            }
            if (!content.isEmpty()) output.add(new Readout(value, "zh-Hant".equals(language), content));
        }
        return output;
    }

    private static void addText(List<String> output, Object value, int limit) {
        if (!(value instanceof String)) return;
        String text = ((String) value).trim();
        if (!text.isEmpty()) output.add(text.substring(0, text.offsetByCodePoints(0,
                Math.min(text.codePointCount(0, text.length()), limit))));
    }

    private static float bounded(JSONObject input, String key, float fallback, float low, float high) {
        double value = input.optDouble(key, fallback);
        return Double.isFinite(value) ? (float) Math.max(low, Math.min(high, value)) : fallback;
    }

    private static final class Line {
        final List<String> text;
        final Typeface font;
        final float size;
        final float advance;
        final float width;
        final float height;
        final boolean icon;

        Line(List<String> text, Typeface font, float size, float width, float height, boolean icon) {
            this.text = text;
            this.font = font;
            this.size = size;
            this.advance = size * 1.2f;
            this.width = width;
            this.height = height;
            this.icon = icon;
        }
    }

    private static final class Layout {
        final Readout value;
        final List<Line> lines;
        final float width, height, padX, padY, gap;
        final float chartWidth, chartHeight;
        final Path chart;
        final Shader dayGlass, nightGlass;

        Layout(Readout value, List<Line> lines, float width, float height, float padX, float padY, float gap, float density) {
            this.value = value;
            this.lines = lines;
            chartWidth = value.sunArc == null ? 0 : value.size * density * 7.5f;
            chartHeight = chartWidth * 30f / 144f;
            this.width = Math.max(width, chartWidth + padX * 2);
            this.height = height + (value.sunArc == null ? 0 : chartHeight + 2 * density);
            this.padX = padX;
            this.padY = padY;
            this.gap = gap;
            if (value.sunArc == null) chart = null;
            else {
                chart = new Path();
                float[] points = value.sunArc.points;
                chart.moveTo(points[0] * chartWidth, points[1] * chartHeight);
                for (int index = 2; index < points.length; index += 2) {
                    chart.lineTo(points[index] * chartWidth, points[index + 1] * chartHeight);
                }
            }
            if ("glass".equals(value.style)) {
                dayGlass = new LinearGradient(0, 0, this.width * .25f, this.height, 0xe8f8fefd, 0xb0daedf1, Shader.TileMode.CLAMP);
                nightGlass = new LinearGradient(0, 0, this.width * .25f, this.height, 0xe13a5363, 0xbb172c38, Shader.TileMode.CLAMP);
            } else {
                dayGlass = null;
                nightGlass = null;
            }
        }
    }

    private final float density;
    private final Typeface serif;
    private final Typeface traditionalSerif;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private List<Readout> source = Collections.emptyList();
    private List<Layout> prepared = Collections.emptyList();
    private boolean withWeather;

    MapText(Context context, float density) {
        this.density = density;
        serif = font(context, "festival-serif.otf");
        traditionalSerif = font(context, "festival-serif-hant.otf");
    }

    private static Typeface font(Context context, String asset) {
        try {
            return Typeface.createFromAsset(context.getAssets(), "assets/" + asset);
        } catch (RuntimeException unavailable) {
            return Typeface.create("serif", Typeface.BOLD);
        }
    }

    private Layout prepare(Readout value, boolean weather) {
        boolean stamp = "stamp".equals(value.style), glass = "glass".equals(value.style), overlay = "overlay".equals(value.style);
        float padX = (glass ? 11 : stamp ? 11 : 0) * density;
        float padY = (glass ? 8 : stamp ? 9 : 0) * density;
        float gap = value.vertical ? value.size * density * .22f : 2 * density;
        float width = 0, height = 0;
        List<Line> lines = new ArrayList<>(value.lines.size());
        paint.setTextLocale(value.traditional ? TRADITIONAL : SIMPLIFIED);
        for (int index = 0; index < value.lines.size(); index++) {
            List<String> text = value.lines.get(index);
            boolean icon = weather && "weather".equals(value.layer) && index == value.lines.size() - 1;
            Typeface typeface = stamp || (overlay && "holiday".equals(value.layer))
                    ? value.traditional ? traditionalSerif : serif
                    : overlay && "weather".equals(value.layer) && index == 0 ? LIGHT : MEDIUM;
            float relative = index == 0 ? 1 : "weather".equals(value.layer) ? (overlay ? .32f : .55f) : .78f;
            float size = value.size * density * relative;
            paint.setTypeface(typeface);
            paint.setTextSize(size);
            float lineWidth = 0;
            for (String part : text) lineWidth = Math.max(lineWidth, paint.measureText(part));
            float lineHeight = size * 1.2f;
            if (value.vertical) {
                lineWidth = Math.max(lineWidth, icon ? size : 0);
                lineHeight *= text.size() + (icon ? 1 : 0);
                width += lineWidth + (index == 0 ? 0 : gap);
                height = Math.max(height, lineHeight);
            } else {
                if (icon) lineWidth += size * 1.3f;
                width = Math.max(width, lineWidth);
                height += lineHeight + (index == 0 ? 0 : gap);
            }
            lines.add(new Line(text, typeface, size, lineWidth, lineHeight, icon));
        }
        return new Layout(value, lines, width + padX * 2, height + padY * 2, padX, padY, gap, density);
    }

    void draw(Canvas canvas, int width, int height, int attributionHeight, List<Readout> readouts,
            MapWeather.Reading weather, boolean dark, MapWeather symbols) {
        if (source != readouts || withWeather != (weather != null)) {
            source = readouts;
            withWeather = weather != null;
            prepared = new ArrayList<>(readouts.size());
            for (Readout readout : readouts) prepared.add(prepare(readout, withWeather));
        }
        float inset = 14 * density, top = 10 * density;
        float availableWidth = width - inset * 2;
        float availableHeight = height - top - Math.max(24 * density, attributionHeight);
        if (availableWidth <= 0 || availableHeight <= 0) return;
        for (Layout block : prepared) {
            float scale = Math.min(1, Math.min(availableWidth / block.width, availableHeight / block.height));
            int saved = canvas.save();
            canvas.translate(inset + (availableWidth - block.width * scale) * block.value.x,
                    top + (availableHeight - block.height * scale) * block.value.y);
            canvas.scale(scale, scale);
            drawBlock(canvas, block, weather, dark, symbols);
            canvas.restoreToCount(saved);
        }
    }

    private void drawBlock(Canvas canvas, Layout block, MapWeather.Reading weather, boolean dark, MapWeather symbols) {
        Readout readout = block.value;
        boolean stamp = "stamp".equals(readout.style), glass = "glass".equals(readout.style);
        float opacity = weather != null && "weather".equals(readout.layer) ? .37f + weather.opacity * .7f : 1;
        int ink = alpha(stamp ? (dark ? 0xffffe0bb : 0xff78433c) : (dark ? 0xffeef8f8 : 0xff183a3a), opacity);
        paint.setStyle(Paint.Style.FILL);
        paint.setTextLocale(readout.traditional ? TRADITIONAL : SIMPLIFIED);
        if (glass || stamp) {
            float radius = (glass ? 12 : 4) * density;
            paint.setColor(stamp ? alpha(dark ? 0xdb4f2b2b : 0xcffbeedd, opacity) : Color.WHITE);
            if (glass) {
                paint.setShader(dark ? block.nightGlass : block.dayGlass);
                paint.setAlpha(Math.round(255 * opacity));
            }
            canvas.drawRoundRect(0, 0, block.width, block.height, radius, radius, paint);
            paint.setShader(null);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(density);
            paint.setColor(stamp ? ink : alpha(dark ? 0x68c3e1ec : 0xbfffffff, opacity));
            canvas.drawRoundRect(0, 0, block.width, block.height, radius, radius, paint);
            if (stamp) canvas.drawRoundRect(2 * density, 2 * density, block.width - 2 * density,
                    block.height - 2 * density, 2 * density, 2 * density, paint);
            paint.setStyle(Paint.Style.FILL);
        } else paint.setShadowLayer(("overlay".equals(readout.style) ? 6 : 3) * density, 0, density,
                dark ? 0xca081922 : 0xe5f8fef8);

        float x = readout.vertical ? block.width - block.padX : block.padX;
        float y = block.padY;
        paint.setColor(ink);
        paint.setTextAlign(readout.vertical ? Paint.Align.CENTER : Paint.Align.LEFT);
        for (Line line : block.lines) {
            paint.setTypeface(line.font);
            paint.setTextSize(line.size);
            float baseline = (line.advance - paint.ascent() - paint.descent()) / 2;
            if (readout.vertical) {
                float center = x - line.width / 2;
                float row = y;
                if (line.icon && weather != null) {
                    symbols.drawSymbol(canvas, center - line.size / 2, row, line.size, weather.kind, ink);
                    row += line.advance;
                }
                for (String part : line.text) {
                    canvas.drawText(part, center, row + baseline, paint);
                    row += line.advance;
                }
                x -= line.width + block.gap;
            } else {
                float start = x;
                if (line.icon && weather != null) {
                    symbols.drawSymbol(canvas, x, y + (line.advance - line.size) / 2, line.size, weather.kind, ink);
                    start += line.size * 1.3f;
                }
                canvas.drawText(line.text.get(0), start, y + baseline, paint);
                y += line.height + block.gap;
            }
        }
        paint.clearShadowLayer();
        if (block.chart != null) drawSunArc(canvas, block, ink);
    }

    private void drawSunArc(Canvas canvas, Layout block, int ink) {
        SunArc plot = block.value.sunArc;
        int saved = canvas.save();
        canvas.translate((block.width - block.chartWidth) / 2, block.height - block.padY - block.chartHeight);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1.2f * density);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        float horizon = plot.horizon * block.chartHeight;
        paint.setColor(alpha(ink, .32f));
        canvas.drawLine(plot.points[0] * block.chartWidth, horizon,
                plot.points[plot.points.length - 2] * block.chartWidth, horizon, paint);
        paint.setColor(alpha(ink, .72f));
        canvas.drawPath(block.chart, paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(ink);
        canvas.drawCircle(plot.markerX * block.chartWidth, plot.markerY * block.chartHeight, 3.2f * block.chartWidth / 144f, paint);
        canvas.restoreToCount(saved);
    }

    private static int alpha(int color, float opacity) {
        return (color & 0x00ffffff) | (Math.round(Color.alpha(color) * opacity) << 24);
    }
}
