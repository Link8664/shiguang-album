package cn.shiguang.album;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.view.View;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

final class MapPhotoLayer extends View {
    private static final int[] POLAROID_RAINBOW = {
            0xffe53935, 0xfffb8c00, 0xfffdd835, 0xff43a047, 0xff1e88e5
    };

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final float density;
    private final HeatRaster raster = new HeatRaster();
    private final RectF heatBounds = new RectF();
    private final RectF bubbleBounds = new RectF();
    private final RectF photoBounds = new RectF();
    private final Path avatarClip = new Path();
    private final Path tempPath = new Path();
    private final DashPathEffect vintageDash;
    private final Rect attribution = new Rect();
    private final Matrix bitmapMatrix = new Matrix();
    private Bitmap heat;
    private boolean hasHeat;
    private boolean darkMode;
    private Point anchor;
    private float mapZoom;
    private Point trailPoint;
    private float trailPhase;
    private String trailEmoji = "";
    private Drawable trailImage;
    private boolean animatedBaby;
    private boolean trailHidden;
    private boolean trailAnimationsEnabled;
    private boolean trailImageRunning;

    // Theme-aware trail playback state ("warm", "vintage", "polaroid", "gameboy", "nixie", "delorean", "portal")
    private String themeSkin = "warm";
    private final List<Point> trailHistory = new ArrayList<>();
    private List<Point> trailStops = Collections.emptyList();
    private int currentStopIndex;
    private int lastStopIndex = -1;
    private long stopPulseAt;

    private Bitmap thumbnail;
    private BitmapShader photoShader;
    private float bubbleX;
    private float bubbleY;
    private boolean bubbleVisible;
    private String bubbleShape = "circle";
    private String bubbleSize = "medium";
    private boolean privacyMode;
    private final MapWeather weatherRenderer;
    private final MapText mapText;
    private List<MapText.Readout> readouts = Collections.emptyList();
    private MapWeather.Reading weather;
    private boolean weatherEffects;
    private boolean weatherAnimate;
    private long weatherStartedAt;

    MapPhotoLayer(Context context) {
        super(context);
        setClickable(false);
        setFocusable(false);
        density = getResources().getDisplayMetrics().density;
        vintageDash = new DashPathEffect(new float[]{7f * density, 4.5f * density}, 0f);
        weatherRenderer = new MapWeather(density);
        mapText = new MapText(context, density);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    private boolean isThemedTrail() {
        return themeSkin != null && !"warm".equals(themeSkin);
    }

    void beginHeat() {
        hasHeat = false;
        raster.reset(getWidth(), getHeight(), density);
    }

    void setDarkMode(boolean darkMode) {
        this.darkMode = darkMode;
        invalidate();
    }

    void setBubbleStyle(String shape, String size) {
        if (bubbleShape.equals(shape) && bubbleSize.equals(size)) return;
        bubbleShape = shape;
        bubbleSize = size;
        invalidate();
    }

    void setPrivacyMode(boolean value) {
        if (value != privacyMode) { privacyMode = value; invalidate(); }
    }

    void addHeat(Point pixel, int count, float zoom) {
        hasHeat = true;
        raster.add(pixel.x, pixel.y, count, density, zoom);
    }

    void finishHeat(Point anchor, float zoom) {
        this.anchor = anchor;
        mapZoom = zoom;
        if (hasHeat) {
            int width = raster.width(), height = raster.height();
            if (heat == null || heat.getWidth() != width || heat.getHeight() != height) {
                heat = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            }
            heat.setPixels(raster.pixels(), 0, width, 0, 0, width, height);
            heatBounds.set(0, 0, getWidth(), getHeight());
        }
        invalidate();
    }

    void logoSize(Point size) {
        int width = size != null && size.x > 0 ? size.x : Math.round(88 * density);
        int height = size != null && size.y > 0 ? size.y : Math.round(22 * density);
        int padding = Math.round(6 * density);
        attribution.set(0, Math.max(0, getHeight() - height - padding), width + padding, getHeight());
    }

    void thumbnail(Bitmap bitmap) {
        thumbnail = bitmap;
        photoShader = bitmap == null ? null : new BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        bubbleVisible = false;
        invalidate();
    }

    void setThemeSkin(String skin) {
        String normalized = (skin == null || skin.isEmpty()) ? "warm" : skin;
        if (normalized.equals(themeSkin)) return;
        themeSkin = normalized;
        if (!isThemedTrail()) {
            trailHistory.clear();
            trailStops = Collections.emptyList();
            lastStopIndex = -1;
            stopPulseAt = 0L;
        }
        invalidate();
    }

    void setTrailStops(List<Point> stops, int stopIndex) {
        trailStops = stops == null ? Collections.emptyList() : stops;
        if (isThemedTrail() && stopIndex > lastStopIndex && lastStopIndex >= 0) {
            stopPulseAt = SystemClock.uptimeMillis();
        }
        if (stopIndex < lastStopIndex) {
            trailHistory.clear();
        }
        lastStopIndex = stopIndex;
        currentStopIndex = Math.max(0, stopIndex);
        if (isThemedTrail() && trailPoint != null) invalidate();
    }

    private int snakeTargetSegments() {
        // Start with 3 crisp blocks; grow by +1 block for every new location stop reached (capped at 18).
        return Math.max(3, Math.min(18, 3 + currentStopIndex));
    }

    private void recordTrailHistoryPoint(Point point) {
        if (!isThemedTrail() || point == null) {
            if (point == null) {
                trailHistory.clear();
                lastStopIndex = -1;
            }
            return;
        }
        if (trailHistory.isEmpty()) {
            trailHistory.add(new Point(point.x, point.y));
            return;
        }
        Point last = trailHistory.get(trailHistory.size() - 1);
        double dist = Math.hypot(point.x - last.x, point.y - last.y);
        if (dist < 2.5 * density) return;
        if (dist > 140 * density) {
            // Camera jumped far; reset spine cleanly so ribbons/blocks never stretch across the screen.
            trailHistory.clear();
            trailHistory.add(new Point(point.x, point.y));
            return;
        }
        trailHistory.add(new Point(point.x, point.y));
        int maxRawPoints = 220;
        while (trailHistory.size() > maxRawPoints) trailHistory.remove(0);
    }

    /** Computes heading vector (dx, dy) from recent trail history; defaults to East (1, 0). */
    private void computeHeading(float[] out) {
        out[0] = 1f;
        out[1] = 0f;
        if (trailHistory.size() >= 2) {
            Point head = trailHistory.get(trailHistory.size() - 1);
            Point prev = trailHistory.get(Math.max(0, trailHistory.size() - 5));
            float dx = head.x - prev.x;
            float dy = head.y - prev.y;
            float len = (float) Math.hypot(dx, dy);
            if (len > 1f) {
                out[0] = dx / len;
                out[1] = dy / len;
            }
        }
    }

    /** Samples cleanly spaced, non-overlapping segment centers behind the head so blocks never clump. */
    private List<Point> sampleSnakeBody() {
        List<Point> result = new ArrayList<>();
        if (trailPoint == null) return result;
        int targetCount = snakeTargetSegments();
        float spacing = 13.5f * density;
        float minSeparation = 10.5f * density;
        float needed = spacing;
        float prevX = trailPoint.x;
        float prevY = trailPoint.y;

        for (int i = trailHistory.size() - 1; i >= 0 && result.size() < targetCount; i--) {
            Point p = trailHistory.get(i);
            float dx = p.x - prevX;
            float dy = p.y - prevY;
            float segLen = (float) Math.hypot(dx, dy);
            if (segLen < 0.5f) continue;
            float consumed = 0f;
            while (segLen - consumed >= needed && result.size() < targetCount) {
                consumed += needed;
                float t = consumed / segLen;
                int sx = Math.round(prevX + dx * t);
                int sy = Math.round(prevY + dy * t);
                boolean overlaps = Math.hypot(sx - trailPoint.x, sy - trailPoint.y) < minSeparation;
                for (int k = 0; !overlaps && k < result.size(); k++) {
                    Point existing = result.get(k);
                    if (Math.hypot(sx - existing.x, sy - existing.y) < minSeparation) overlaps = true;
                }
                if (!overlaps) result.add(new Point(sx, sy));
                needed = spacing;
            }
            needed -= (segLen - consumed);
            prevX = p.x;
            prevY = p.y;
        }
        return result;
    }

    /** Samples a smooth recent screen-space polyline ribbon behind the moving head. */
    private List<Point> sampleRibbon(int maxCount, float minStepDp) {
        List<Point> out = new ArrayList<>();
        if (trailPoint == null) return out;
        out.add(trailPoint);
        float minStep = minStepDp * density;
        Point last = trailPoint;
        for (int i = trailHistory.size() - 1; i >= 0 && out.size() < maxCount; i--) {
            Point p = trailHistory.get(i);
            if (Math.hypot(p.x - last.x, p.y - last.y) >= minStep) {
                out.add(p);
                last = p;
            }
        }
        return out;
    }

    void trailPoint(Point point, float phase) {
        trailPoint = point;
        trailPhase = phase;
        recordTrailHistoryPoint(point);
        syncTrailAnimation();
        invalidate();
    }

    void trailAppearance(String emoji, Drawable image, boolean animatedBaby, boolean hidden) {
        if (trailEmoji.equals(emoji) && trailImage == image && this.animatedBaby == animatedBaby
                && trailHidden == hidden) return;
        trailEmoji = emoji;
        this.animatedBaby = animatedBaby;
        trailHidden = hidden;
        if (trailImage != image) {
            if (trailImage != null) {
                setTrailAnimationRunning(false);
                unscheduleDrawable(trailImage);
                trailImage.setCallback(null);
            }
            trailImage = image;
            if (trailImage != null) trailImage.setCallback(this);
        }
        syncTrailAnimation();
        invalidate();
    }

    void setTrailAnimationsEnabled(boolean enabled) {
        trailAnimationsEnabled = enabled;
        syncTrailAnimation();
        invalidate();
    }

    void trailContext(List<MapText.Readout> readouts, MapWeather.Reading weather, boolean effects, boolean animate) {
        if (weather != null && (this.weather == null || !this.weather.kind.equals(weather.kind) || weatherAnimate != animate)) {
            weatherStartedAt = SystemClock.uptimeMillis();
        }
        this.readouts = readouts;
        this.weather = weather;
        weatherEffects = effects;
        weatherAnimate = animate;
        invalidate();
    }

    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        syncTrailAnimation();
        if (visible) invalidate();
    }

    @Override protected void onDetachedFromWindow() {
        setTrailAnimationRunning(false);
        super.onDetachedFromWindow();
    }

    @Override protected boolean verifyDrawable(Drawable drawable) {
        return drawable == trailImage || super.verifyDrawable(drawable);
    }

    private void syncTrailAnimation() {
        setTrailAnimationRunning(trailAnimationsEnabled && trailPoint != null && !trailHidden
                && isAttachedToWindow() && isShown() && getWindowVisibility() == VISIBLE);
    }

    private void setTrailAnimationRunning(boolean running) {
        if (trailImage instanceof AnimatedImageDrawable && running != trailImageRunning) {
            trailImageRunning = running;
            AnimatedImageDrawable animation = (AnimatedImageDrawable) trailImage;
            if (running) animation.start(); else animation.stop();
        }
    }

    boolean containsPhoto(Point point) {
        if (!bubbleVisible || isAttribution(point) || !bubbleBounds.contains(point.x, point.y)) return false;
        if (isThemedTrail() && trailPoint != null && !"portal".equals(themeSkin)) return true;
        if ("circle".equals(bubbleShape) || ("portal".equals(themeSkin) && trailPoint != null)) {
            return Math.hypot(point.x - bubbleX, point.y - bubbleY) <= bubbleBounds.width() / 2;
        }
        if ("square".equals(bubbleShape)) return true;
        float radius = bubbleBounds.width() * .24f;
        float cornerX = point.x < bubbleBounds.left + radius ? bubbleBounds.left + radius
                : point.x > bubbleBounds.right - radius ? bubbleBounds.right - radius : point.x;
        float cornerY = point.y < bubbleBounds.top + radius ? bubbleBounds.top + radius
                : point.y > bubbleBounds.bottom - radius ? bubbleBounds.bottom - radius : point.y;
        return Math.hypot(point.x - cornerX, point.y - cornerY) <= radius;
    }

    boolean isAttribution(Point point) {
        return attribution.contains(point.x, point.y);
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.clipOutRect(attribution);
        boolean themedActive = isThemedTrail() && trailPoint != null;
        if (themedActive) {
            drawThemedBackdrop(canvas);
        }
        if (weatherEffects && weather != null) {
            float seconds = weatherAnimationRunning() ? (SystemClock.uptimeMillis() - weatherStartedAt) / 1000f : 0;
            weatherRenderer.drawAtmosphere(canvas, getWidth(), getHeight(), weather, darkMode, seconds);
        }
        if (hasHeat) {
            paint.setColor(Color.WHITE);
            paint.setAlpha(trailPoint == null ? (darkMode ? 218 : 255) : 80);
            canvas.drawBitmap(heat, null, heatBounds, paint);
            paint.setAlpha(255);
        }
        if (themedActive) {
            drawThemedTrail(canvas);
        }
        bubbleVisible = false;
        Point bubbleAnchor = trailPoint != null ? trailPoint : anchor;
        if (bubbleAnchor == null || thumbnail == null || bubbleAnchor.x < 0 || bubbleAnchor.x > getWidth()
                || bubbleAnchor.y < 0 || bubbleAnchor.y > getHeight()) {
            if (trailPoint != null) drawTrailIcon(canvas, trailPoint.x, trailPoint.y);
            drawContextStatus(canvas);
            continueContextAnimation();
            return;
        }
        float sizeScale = "small".equals(bubbleSize) ? .75f : "large".equals(bubbleSize) ? 1.25f : 1;
        float preferredSize = (mapZoom < 8 ? 24 : 32) * sizeScale * density;
        if ("xlarge".equals(bubbleSize) || "scenic".equals(bubbleSize)) {
            boolean scenic = "scenic".equals(bubbleSize);
            preferredSize = Math.min(Math.min(getWidth() * (scenic ? .30f : .215f), getHeight() * .27f),
                    (scenic ? 177f : 126f) * density);
        }
        float size = Math.min(preferredSize, (getWidth() - 10 * density) / 2);
        if (size <= 0 || getHeight() < size * 2 + 20 * density) {
            if (trailPoint != null) drawTrailIcon(canvas, trailPoint.x, trailPoint.y);
            drawContextStatus(canvas);
            continueContextAnimation();
            return;
        }
        bubbleX = Math.max(size + 5 * density, Math.min(getWidth() - size - 5 * density, bubbleAnchor.x));
        float iconClearance = trailHidden ? 12 : (trailImage != null || !trailEmoji.isEmpty() ? 36 : 18);
        float above = bubbleAnchor.y - size - (trailPoint != null ? iconClearance : 12) * density;
        float below = bubbleAnchor.y + size + 12 * density;
        bubbleY = above >= size + 5 * density || below + size > getHeight() ? above : below;
        bubbleY = Math.max(size + 5 * density, Math.min(getHeight() - size - 5 * density, bubbleY));
        if (!attribution.isEmpty() && bubbleY + size > attribution.top && bubbleX - size < attribution.right) {
            bubbleY = Math.max(size + 5 * density, attribution.top - size - 3 * density);
        }

        drawPhotoBubble(canvas, bubbleAnchor, size, themedActive);
        bubbleVisible = true;
        if (trailPoint != null) drawTrailIcon(canvas, trailPoint.x, trailPoint.y);
        drawContextStatus(canvas);
        continueContextAnimation();
    }

    /* ============================================================================
     * 1. THEMED MAP BACKDROPS (6 signature atmospheres over live AMap/Google Maps)
     * ============================================================================ */
    private void drawThemedBackdrop(Canvas canvas) {
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;
        paint.setPathEffect(null);
        paint.setStyle(Paint.Style.FILL);

        switch (themeSkin) {
            case "gameboy": {
                paint.setColor(darkMode ? 0x70132913 : 0x569bbc0f);
                canvas.drawRect(0, 0, w, h, paint);
                float step = Math.max(4f, 6f * density);
                paint.setColor(darkMode ? 0x1e9bbc0f : 0x1a0f380f);
                paint.setStrokeWidth(Math.max(1f, density * 0.75f));
                for (float x = 0; x < w; x += step) canvas.drawLine(x, 0, x, h, paint);
                for (float y = 0; y < h; y += step) canvas.drawLine(0, y, w, y, paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(darkMode ? 0xaa6c9630 : 0xcc0f380f);
                paint.setStrokeWidth(3f * density);
                float half = 1.5f * density;
                canvas.drawRect(half, half, w - half, h - half, paint);
                paint.setStyle(Paint.Style.FILL);
                break;
            }
            case "vintage": {
                paint.setColor(darkMode ? 0x381c120a : 0x2de8d5ad);
                canvas.drawRect(0, 0, w, h, paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(darkMode ? 0x88c89652 : 0x998c5c2e);
                paint.setStrokeWidth(2.2f * density);
                float m = 5f * density;
                canvas.drawRect(m, m, w - m, h - m, paint);
                paint.setStrokeWidth(1f * density);
                float m2 = 8.5f * density;
                canvas.drawRect(m2, m2, w - m2, h - m2, paint);
                paint.setStyle(Paint.Style.FILL);
                break;
            }
            case "polaroid": {
                // Iconic 5-stripe Polaroid rainbow bar across the top edge of the live map
                float stripeH = 3.2f * density;
                float segW = w / 5f;
                for (int i = 0; i < 5; i++) {
                    paint.setColor(POLAROID_RAINBOW[i]);
                    canvas.drawRect(i * segW, 0, (i + 1) * segW + 1f, stripeH, paint);
                }
                break;
            }
            case "nixie": {
                paint.setColor(0x420b140d);
                canvas.drawRect(0, 0, w, h, paint);
                // Phosphor-green oscilloscope radar grid
                float step = 36f * density;
                paint.setColor(0x224ef088);
                paint.setStrokeWidth(Math.max(1f, 0.8f * density));
                for (float x = step; x < w; x += step) canvas.drawLine(x, 0, x, h, paint);
                for (float y = step; y < h; y += step) canvas.drawLine(0, y, w, y, paint);
                // Subtle CRT scanlines
                paint.setColor(0x14000000);
                float scan = 4f * density;
                for (float y = 0; y < h; y += scan) canvas.drawLine(0, y, w, y, paint);
                // Glowing laboratory corner brackets
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(0xaaff7a24);
                paint.setStrokeWidth(2.2f * density);
                float c = 18f * density;
                float pad = 6f * density;
                canvas.drawLine(pad, pad, pad + c, pad, paint);
                canvas.drawLine(pad, pad, pad, pad + c, paint);
                canvas.drawLine(w - pad - c, pad, w - pad, pad, paint);
                canvas.drawLine(w - pad, pad, w - pad, pad + c, paint);
                paint.setStyle(Paint.Style.FILL);
                break;
            }
            case "delorean": {
                paint.setColor(0x28091120);
                canvas.drawRect(0, 0, w, h, paint);
                // Subtle 3-color Time Circuit accent strip at top edge
                float stripH = 2.6f * density;
                paint.setColor(0xddff4526);
                canvas.drawRect(0, 0, w / 3f, stripH, paint);
                paint.setColor(0xdd35e86a);
                canvas.drawRect(w / 3f, 0, 2f * w / 3f, stripH, paint);
                paint.setColor(0xddffb326);
                canvas.drawRect(2f * w / 3f, 0, w, stripH, paint);
                break;
            }
            case "portal": {
                paint.setColor(0x28071a0c);
                canvas.drawRect(0, 0, w, h, paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(0x8868ff42);
                paint.setStrokeWidth(2.4f * density);
                float p = 1.5f * density;
                canvas.drawRect(p, p, w - p, h - p, paint);
                paint.setStyle(Paint.Style.FILL);
                break;
            }
        }
    }

    /* ============================================================================
     * 2. THEMED TRAIL & STOP RENDERERS (live ribbons, sparks, fire, portals, snake)
     * ============================================================================ */
    private void drawThemedTrail(Canvas canvas) {
        switch (themeSkin) {
            case "gameboy":
                drawRetroSnakeTrail(canvas);
                break;
            case "vintage":
                drawVintageJournalTrail(canvas);
                break;
            case "polaroid":
                drawPolaroidRainbowTrail(canvas);
                break;
            case "nixie":
                drawNixieOscilloscopeTrail(canvas);
                break;
            case "delorean":
                drawDeLoreanFireTrail(canvas);
                break;
            case "portal":
                drawPortalVortexTrail(canvas);
                break;
        }
        paint.setPathEffect(null);
        paint.setStyle(Paint.Style.FILL);
        paint.setAlpha(255);
    }

    private void drawRetroSnakeTrail(Canvas canvas) {
        float half = 4.6f * density;
        boolean blink = ((SystemClock.uptimeMillis() / 360L) & 1L) == 0L;

        for (int i = 0; i < trailStops.size(); i++) {
            Point p = trailStops.get(i);
            if (p == null || p.x < -20 || p.y < -20 || p.x > getWidth() + 20 || p.y > getHeight() + 20) continue;
            if (i <= currentStopIndex) {
                paint.setColor(darkMode ? 0xaa8bac0f : 0xaa306230);
                float r = 2.6f * density;
                canvas.drawRect(p.x - r, p.y - r, p.x + r, p.y + r, paint);
            } else {
                paint.setColor(blink ? (darkMode ? 0xffd2f262 : 0xff0f380f) : (darkMode ? 0xff7da638 : 0xff306230));
                float r = 4.4f * density;
                canvas.drawRect(p.x - r * 0.55f, p.y - r, p.x + r * 0.55f, p.y + r, paint);
                canvas.drawRect(p.x - r, p.y - r * 0.55f, p.x + r, p.y + r * 0.55f, paint);
                paint.setColor(darkMode ? 0xff0f380f : 0xff9bbc0f);
                canvas.drawRect(p.x - r * 0.25f, p.y - r * 0.25f, p.x + r * 0.25f, p.y + r * 0.25f, paint);
            }
        }

        List<Point> body = sampleSnakeBody();
        int count = body.size();
        for (int i = count - 1; i >= 0; i--) {
            Point seg = body.get(i);
            boolean isTail = i == count - 1 && count >= 2;
            float s = isTail ? half * 0.72f : half;
            paint.setColor(darkMode ? 0xff0f380f : 0xff9bbc0f);
            float pad = 1.2f * density;
            canvas.drawRect(seg.x - s - pad, seg.y - s - pad, seg.x + s + pad, seg.y + s + pad, paint);
            paint.setColor(darkMode ? 0xffb7dc4a : 0xff0f380f);
            canvas.drawRect(seg.x - s, seg.y - s, seg.x + s, seg.y + s, paint);
            if (!isTail) {
                paint.setColor(darkMode ? 0xff6e9928 : 0xff306230);
                canvas.drawRect(seg.x - s * 0.44f, seg.y - s * 0.44f, seg.x + s * 0.14f, seg.y + s * 0.14f, paint);
            }
        }
    }

    /** Vintage Journal: Sepia fountain-pen dashed ink ribbon + crimson wax-seal postmarks. */
    private void drawVintageJournalTrail(Canvas canvas) {
        List<Point> ribbon = sampleRibbon(34, 5f);
        if (ribbon.size() >= 2) {
            tempPath.rewind();
            tempPath.moveTo(ribbon.get(0).x, ribbon.get(0).y);
            for (int i = 1; i < ribbon.size(); i++) tempPath.lineTo(ribbon.get(i).x, ribbon.get(i).y);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            paint.setPathEffect(vintageDash);
            paint.setStrokeWidth(3.2f * density);
            paint.setColor(darkMode ? 0xffe4b678 : 0xff6e3d1e);
            canvas.drawPath(tempPath, paint);
            paint.setPathEffect(null);
            paint.setStyle(Paint.Style.FILL);
        }

        for (int i = 0; i < trailStops.size(); i++) {
            Point p = trailStops.get(i);
            if (p == null || p.x < -20 || p.y < -20 || p.x > getWidth() + 20 || p.y > getHeight() + 20) continue;
            if (i <= currentStopIndex) {
                // Crimson wax-seal postmark dot + double ring
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(1.3f * density);
                paint.setColor(0xcc9e2c22);
                canvas.drawCircle(p.x, p.y, 7.5f * density, paint);
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(0xffb53428);
                canvas.drawCircle(p.x, p.y, 4.2f * density, paint);
                paint.setColor(0xfff7dec0);
                canvas.drawCircle(p.x - 1f * density, p.y - 1f * density, 1.3f * density, paint);
            } else {
                // Pencil sepia cross mark
                paint.setColor(darkMode ? 0xaaCFA878 : 0xaa7b5333);
                paint.setStrokeWidth(1.5f * density);
                float r = 3.5f * density;
                canvas.drawLine(p.x - r, p.y, p.x + r, p.y, paint);
                canvas.drawLine(p.x, p.y - r, p.x, p.y + r, paint);
            }
        }

        // Expanding crimson ink postmark ripple on stop arrival
        long age = SystemClock.uptimeMillis() - stopPulseAt;
        if (stopPulseAt > 0L && age >= 0L && age < 800L && trailPoint != null) {
            float u = age / 800f;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2f * density);
            paint.setColor(0xffa82c22);
            paint.setAlpha(Math.round((1f - u) * 220f));
            canvas.drawCircle(trailPoint.x, trailPoint.y, (8f + u * 26f) * density, paint);
            paint.setStyle(Paint.Style.FILL);
            paint.setAlpha(255);
        }
    }

    /** Polaroid SX-70: 5-color parallel rainbow ribbon + glossy red map pushpins + flash burst. */
    private void drawPolaroidRainbowTrail(Canvas canvas) {
        List<Point> ribbon = sampleRibbon(32, 4.5f);
        if (ribbon.size() >= 2) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeWidth(2.1f * density);
            for (int band = 0; band < 5; band++) {
                float offset = (band - 2) * 2.1f * density;
                tempPath.rewind();
                for (int i = 0; i < ribbon.size(); i++) {
                    Point cur = ribbon.get(i);
                    Point other = i + 1 < ribbon.size() ? ribbon.get(i + 1) : ribbon.get(i - 1);
                    float dx = i + 1 < ribbon.size() ? (cur.x - other.x) : (other.x - cur.x);
                    float dy = i + 1 < ribbon.size() ? (cur.y - other.y) : (other.y - cur.y);
                    float len = Math.max(1f, (float) Math.hypot(dx, dy));
                    float nx = -dy / len;
                    float ny = dx / len;
                    float px = cur.x + nx * offset;
                    float py = cur.y + ny * offset;
                    if (i == 0) tempPath.moveTo(px, py); else tempPath.lineTo(px, py);
                }
                paint.setColor(POLAROID_RAINBOW[band]);
                paint.setAlpha(215);
                canvas.drawPath(tempPath, paint);
            }
            paint.setAlpha(255);
            paint.setStyle(Paint.Style.FILL);
        }

        // Red map pushpins at visited stops
        for (int i = 0; i < trailStops.size(); i++) {
            Point p = trailStops.get(i);
            if (p == null || p.x < -20 || p.y < -20 || p.x > getWidth() + 20 || p.y > getHeight() + 20) continue;
            if (i <= currentStopIndex) {
                paint.setColor(0x55000000);
                canvas.drawCircle(p.x + 1.5f * density, p.y + 2f * density, 5.2f * density, paint);
                paint.setColor(0xffd92b22);
                canvas.drawCircle(p.x, p.y, 5f * density, paint);
                paint.setColor(0xffffb4a8);
                canvas.drawCircle(p.x - 1.6f * density, p.y - 1.6f * density, 1.8f * density, paint);
            } else {
                paint.setColor(0xbbffffff);
                float r = 3.4f * density;
                canvas.drawRect(p.x - r, p.y - r, p.x + r, p.y + r, paint);
                paint.setColor(0x88333333);
                canvas.drawRect(p.x - r * 0.45f, p.y - r * 0.45f, p.x + r * 0.45f, p.y + r * 0.45f, paint);
            }
        }

        // Xenon camera flash ring on new stop
        long age = SystemClock.uptimeMillis() - stopPulseAt;
        if (stopPulseAt > 0L && age >= 0L && age < 520L && trailPoint != null) {
            float u = age / 520f;
            paint.setColor(Color.WHITE);
            paint.setAlpha(Math.round((1f - u) * 190f));
            canvas.drawCircle(trailPoint.x, trailPoint.y, (10f + u * 34f) * density, paint);
            paint.setAlpha(255);
        }
    }

    /** Steins;Gate Nixie: Glowing phosphor-green oscilloscope wave + warm orange Nixie nodes. */
    private void drawNixieOscilloscopeTrail(Canvas canvas) {
        long now = SystemClock.uptimeMillis();
        List<Point> ribbon = sampleRibbon(38, 4f);
        if (ribbon.size() >= 2) {
            tempPath.rewind();
            float timePhase = now * 0.012f;
            for (int i = 0; i < ribbon.size(); i++) {
                Point cur = ribbon.get(i);
                Point other = i + 1 < ribbon.size() ? ribbon.get(i + 1) : ribbon.get(i - 1);
                float dx = cur.x - other.x;
                float dy = cur.y - other.y;
                float len = Math.max(1f, (float) Math.hypot(dx, dy));
                float nx = -dy / len;
                float ny = dx / len;
                float amp = (i == 0 ? 0f : 3.2f * density) * (float) Math.sin(i * 0.9f + timePhase);
                float px = cur.x + nx * amp;
                float py = cur.y + ny * amp;
                if (i == 0) tempPath.moveTo(px, py); else tempPath.lineTo(px, py);
            }
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            paint.setStrokeWidth(7f * density);
            paint.setColor(0x444ef088);
            canvas.drawPath(tempPath, paint);
            paint.setStrokeWidth(2.4f * density);
            paint.setColor(0xff6dff9e);
            canvas.drawPath(tempPath, paint);
            paint.setStyle(Paint.Style.FILL);
        }

        for (int i = 0; i < trailStops.size(); i++) {
            Point p = trailStops.get(i);
            if (p == null || p.x < -20 || p.y < -20 || p.x > getWidth() + 20 || p.y > getHeight() + 20) continue;
            if (i <= currentStopIndex) {
                // Warm orange Nixie filament bead
                paint.setColor(0x55ff6b1a);
                canvas.drawCircle(p.x, p.y, 9f * density, paint);
                paint.setColor(0xffff8a30);
                canvas.drawCircle(p.x, p.y, 4.4f * density, paint);
                paint.setColor(0xffffe2b0);
                canvas.drawCircle(p.x, p.y, 1.8f * density, paint);
            } else {
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(1.4f * density);
                paint.setColor(0x884ef088);
                canvas.drawCircle(p.x, p.y, 4.5f * density, paint);
                paint.setStyle(Paint.Style.FILL);
            }
        }

        // Reading Steiner pulse + rising orange worldline divergence decimal
        long age = now - stopPulseAt;
        if (stopPulseAt > 0L && age >= 0L && age < 850L && trailPoint != null) {
            float u = age / 850f;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2.2f * density);
            paint.setColor(0xffff7a24);
            paint.setAlpha(Math.round((1f - u) * 230f));
            canvas.drawCircle(trailPoint.x, trailPoint.y, (8f + u * 32f) * density, paint);
            paint.setColor(0xff4ef088);
            paint.setAlpha(Math.round((1f - u) * 180f));
            canvas.drawCircle(trailPoint.x, trailPoint.y, (4f + u * 22f) * density, paint);
            paint.setStyle(Paint.Style.FILL);
            paint.setTypeface(Typeface.MONOSPACE);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(10.5f * density);
            paint.setColor(0xffffa244);
            paint.setAlpha(Math.round((1f - u) * 255f));
            String worldline = String.format("1.%06d%%", (48596 + currentStopIndex * 13729) % 1000000);
            canvas.drawText(worldline, trailPoint.x, trailPoint.y - (14f + u * 16f) * density, paint);
            paint.setAlpha(255);
        }
    }

    /** Back to the Future DeLorean: Twin blazing fire tire tracks + flickering sparks + 88 MPH flash. */
    private void drawDeLoreanFireTrail(Canvas canvas) {
        long now = SystemClock.uptimeMillis();
        List<Point> ribbon = sampleRibbon(34, 4.5f);
        if (ribbon.size() >= 2) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            float trackHalf = 4.4f * density;
            for (int side = -1; side <= 1; side += 2) {
                tempPath.rewind();
                for (int i = 0; i < ribbon.size(); i++) {
                    Point cur = ribbon.get(i);
                    Point other = i + 1 < ribbon.size() ? ribbon.get(i + 1) : ribbon.get(i - 1);
                    float dx = i + 1 < ribbon.size() ? (cur.x - other.x) : (other.x - cur.x);
                    float dy = i + 1 < ribbon.size() ? (cur.y - other.y) : (other.y - cur.y);
                    float len = Math.max(1f, (float) Math.hypot(dx, dy));
                    float nx = -dy / len;
                    float ny = dx / len;
                    float flicker = ((i + (now / 55L)) % 3 == 0 ? 1.1f : -0.7f) * density;
                    float px = cur.x + nx * (side * trackHalf + flicker * 0.45f);
                    float py = cur.y + ny * (side * trackHalf + flicker * 0.45f);
                    if (i == 0) tempPath.moveTo(px, py); else tempPath.lineTo(px, py);
                }
                // Outer blazing crimson-orange glow
                paint.setStrokeWidth(6.2f * density);
                paint.setColor(0x66ff3b14);
                canvas.drawPath(tempPath, paint);
                // Mid amber flame
                paint.setStrokeWidth(3.2f * density);
                paint.setColor(0xeeff8a1e);
                canvas.drawPath(tempPath, paint);
                // Hot white-gold flame core
                paint.setStrokeWidth(1.4f * density);
                paint.setColor(0xfffff2a8);
                canvas.drawPath(tempPath, paint);
            }
            paint.setStyle(Paint.Style.FILL);
            // Dancing fire sparks along the rear tire tracks
            for (int i = 2; i < Math.min(18, ribbon.size()); i += 3) {
                Point p = ribbon.get(i);
                float jx = (float) Math.sin(now * 0.015 + i * 2.1) * 7f * density;
                float jy = (float) Math.cos(now * 0.017 + i * 1.7) * 7f * density;
                paint.setColor(i % 2 == 0 ? 0xffffd55a : 0xff6ce5ff);
                canvas.drawCircle(p.x + jx, p.y + jy, 1.9f * density, paint);
            }
        }

        for (int i = 0; i < trailStops.size(); i++) {
            Point p = trailStops.get(i);
            if (p == null || p.x < -20 || p.y < -20 || p.x > getWidth() + 20 || p.y > getHeight() + 20) continue;
            if (i <= currentStopIndex) {
                paint.setColor(0x556ce5ff);
                canvas.drawCircle(p.x, p.y, 7.5f * density, paint);
                paint.setColor(0xff6ce5ff);
                canvas.drawCircle(p.x, p.y, 3.2f * density, paint);
            } else {
                paint.setColor(0xbbffb326);
                float r = 3.6f * density;
                tempPath.rewind();
                tempPath.moveTo(p.x, p.y - r);
                tempPath.lineTo(p.x + r, p.y);
                tempPath.lineTo(p.x, p.y + r);
                tempPath.lineTo(p.x - r, p.y);
                tempPath.close();
                canvas.drawPath(tempPath, paint);
            }
        }

        // Cyan electric flux burst + "88 MPH" badge on stop arrival
        long age = now - stopPulseAt;
        if (stopPulseAt > 0L && age >= 0L && age < 800L && trailPoint != null) {
            float u = age / 800f;
            float r = (12f + u * 26f) * density;
            paint.setColor(0xff6ce5ff);
            paint.setStrokeWidth(2.4f * density);
            paint.setAlpha(Math.round((1f - u) * 240f));
            canvas.drawLine(trailPoint.x - r, trailPoint.y, trailPoint.x + r, trailPoint.y, paint);
            canvas.drawLine(trailPoint.x, trailPoint.y - r, trailPoint.x, trailPoint.y + r, paint);
            paint.setTypeface(Typeface.MONOSPACE);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(11f * density);
            paint.setColor(0xffffd86b);
            canvas.drawText("88 MPH", trailPoint.x, trailPoint.y - (15f + u * 15f) * density, paint);
            paint.setAlpha(255);
        }
    }

    /** Rick & Morty Portal Gun: Bubbling acid-lime fluid energy stream + spinning green wormhole stops. */
    private void drawPortalVortexTrail(Canvas canvas) {
        long now = SystemClock.uptimeMillis();
        float spinDeg = (now % 2400L) * 360f / 2400f;
        List<Point> ribbon = sampleRibbon(34, 4.5f);
        if (ribbon.size() >= 2) {
            tempPath.rewind();
            tempPath.moveTo(ribbon.get(0).x, ribbon.get(0).y);
            for (int i = 1; i < ribbon.size(); i++) tempPath.lineTo(ribbon.get(i).x, ribbon.get(i).y);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            paint.setStrokeWidth(8.5f * density);
            paint.setColor(0x4468ff42);
            canvas.drawPath(tempPath, paint);
            paint.setStrokeWidth(3.6f * density);
            paint.setColor(0xff58e838);
            canvas.drawPath(tempPath, paint);
            paint.setStrokeWidth(1.5f * density);
            paint.setColor(0xffe6ff7a);
            canvas.drawPath(tempPath, paint);
            paint.setStyle(Paint.Style.FILL);
            // Floating neon plasma bubbles along the trail
            for (int i = 2; i < Math.min(24, ribbon.size()); i += 3) {
                Point p = ribbon.get(i);
                float drift = (float) Math.sin(now * 0.009 + i) * 5.5f * density;
                paint.setColor(i % 2 == 0 ? 0xffc8ff62 : 0xff42e838);
                canvas.drawCircle(p.x + drift, p.y - drift * 0.6f, (1.8f + (i % 3) * 0.7f) * density, paint);
            }
        }

        // Miniature spinning wormhole portals at every stop!
        for (int i = 0; i < trailStops.size(); i++) {
            Point p = trailStops.get(i);
            if (p == null || p.x < -20 || p.y < -20 || p.x > getWidth() + 20 || p.y > getHeight() + 20) continue;
            boolean visited = i <= currentStopIndex;
            float r = (visited ? 8.2f : 6.2f) * density;
            drawMiniPortal(canvas, p.x, p.y, r, spinDeg + i * 45f, visited ? 245 : 165);
        }

        // Portal rift shockwave + dimension tag on stop arrival
        long age = now - stopPulseAt;
        if (stopPulseAt > 0L && age >= 0L && age < 800L && trailPoint != null) {
            float u = age / 800f;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2.6f * density);
            paint.setColor(0xff98ff4a);
            paint.setAlpha(Math.round((1f - u) * 235f));
            canvas.drawCircle(trailPoint.x, trailPoint.y, (10f + u * 30f) * density, paint);
            paint.setStyle(Paint.Style.FILL);
            paint.setTypeface(Typeface.MONOSPACE);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(10.5f * density);
            paint.setColor(0xffc6ff78);
            canvas.drawText("C-" + (137 + currentStopIndex), trailPoint.x, trailPoint.y - (16f + u * 14f) * density, paint);
            paint.setAlpha(255);
        }
    }

    private void drawMiniPortal(Canvas canvas, float cx, float cy, float radius, float angleDeg, int alpha) {
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xff147a28);
        paint.setAlpha(alpha);
        canvas.drawCircle(cx, cy, radius, paint);
        paint.setColor(0xff7cff42);
        paint.setAlpha(alpha);
        canvas.drawCircle(cx, cy, radius * 0.72f, paint);
        paint.setColor(0xffebff80);
        paint.setAlpha(alpha);
        canvas.drawCircle(cx, cy, radius * 0.34f, paint);
        // Rotating vortex swirl arcs
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1.6f * density);
        paint.setColor(0xff0b3814);
        paint.setAlpha(alpha);
        RectF oval = new RectF(cx - radius * 0.76f, cy - radius * 0.76f, cx + radius * 0.76f, cy + radius * 0.76f);
        canvas.drawArc(oval, angleDeg, 78f, false, paint);
        canvas.drawArc(oval, angleDeg + 180f, 78f, false, paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setAlpha(255);
    }

    /* ============================================================================
     * 3. THEMED PHOTO BUBBLE FRAMES (native Canvas photo card over map)
     * ============================================================================ */
    private void drawPhotoBubble(Canvas canvas, Point bubbleAnchor, float size, boolean themedActive) {
        String skin = themedActive ? themeSkin : "warm";
        int stemColor = Color.WHITE;
        int pinInner = 0xff253b46;
        if ("gameboy".equals(skin)) { stemColor = 0xff0f380f; pinInner = 0xff9bbc0f; }
        else if ("vintage".equals(skin)) { stemColor = 0xff6e3d1e; pinInner = 0xffe4b678; }
        else if ("polaroid".equals(skin)) { stemColor = 0xfffefcf7; pinInner = 0xffd92b22; }
        else if ("nixie".equals(skin)) { stemColor = 0xffff7a24; pinInner = 0xff4ef088; }
        else if ("delorean".equals(skin)) { stemColor = 0xff6ce5ff; pinInner = 0xffff5a2b; }
        else if ("portal".equals(skin)) { stemColor = 0xff7cff42; pinInner = 0xff0c2912; }

        paint.setStyle(Paint.Style.FILL);
        paint.setColor(stemColor);
        paint.setStrokeWidth(2 * density);
        canvas.drawLine(bubbleAnchor.x, bubbleAnchor.y, bubbleX, bubbleY, paint);
        canvas.drawCircle(bubbleAnchor.x, bubbleAnchor.y, 4.5f * density, paint);
        paint.setColor(pinInner);
        canvas.drawCircle(bubbleAnchor.x, bubbleAnchor.y, 2.8f * density, paint);

        float chinExtra = "polaroid".equals(skin) ? Math.min(16f * density, size * 0.34f) : 0f;
        bubbleBounds.set(bubbleX - size, bubbleY - size, bubbleX + size, bubbleY + size + chinExtra);

        if ("gameboy".equals(skin)) {
            paint.setColor(0xff0f380f);
            canvas.drawRect(bubbleBounds, paint);
            paint.setColor(0xff9bbc0f);
            float rim = 2f * density;
            canvas.drawRect(bubbleBounds.left + rim, bubbleBounds.top + rim,
                    bubbleBounds.right - rim, bubbleBounds.bottom - rim, paint);
        } else if ("vintage".equals(skin)) {
            paint.setColor(0xfffbf4e4);
            canvas.drawRoundRect(bubbleBounds, 3f * density, 3f * density, paint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(1.5f * density);
            paint.setColor(0xffa67844);
            canvas.drawRoundRect(bubbleBounds, 3f * density, 3f * density, paint);
            paint.setStyle(Paint.Style.FILL);
        } else if ("polaroid".equals(skin)) {
            paint.setColor(0x50000000);
            canvas.drawRoundRect(bubbleBounds.left + 2f * density, bubbleBounds.top + 3f * density,
                    bubbleBounds.right + 2f * density, bubbleBounds.bottom + 3f * density, 3f * density, 3f * density, paint);
            paint.setColor(0xfffffef9);
            canvas.drawRoundRect(bubbleBounds, 3f * density, 3f * density, paint);
        } else if ("nixie".equals(skin)) {
            paint.setColor(0xff1d1612);
            canvas.drawRoundRect(bubbleBounds, 7f * density, 7f * density, paint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2f * density);
            paint.setColor(0xffff7a24);
            canvas.drawRoundRect(bubbleBounds, 7f * density, 7f * density, paint);
            paint.setStyle(Paint.Style.FILL);
        } else if ("delorean".equals(skin)) {
            paint.setColor(0xff232933);
            canvas.drawRoundRect(bubbleBounds, 6f * density, 6f * density, paint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2f * density);
            paint.setColor(0xff9aa5b4);
            canvas.drawRoundRect(bubbleBounds, 6f * density, 6f * density, paint);
            paint.setStyle(Paint.Style.FILL);
            // Iconic 3-color LED indicator dots along top metal bezel
            float dotY = bubbleBounds.top + 3.2f * density;
            float dotR = 1.6f * density;
            paint.setColor(0xffff4526);
            canvas.drawCircle(bubbleX - 7f * density, dotY, dotR, paint);
            paint.setColor(0xff35e86a);
            canvas.drawCircle(bubbleX, dotY, dotR, paint);
            paint.setColor(0xffffb326);
            canvas.drawCircle(bubbleX + 7f * density, dotY, dotR, paint);
        } else if ("portal".equals(skin)) {
            // Glowing spinning neon-green interdimensional portal rim
            paint.setColor(0x557cff42);
            canvas.drawCircle(bubbleX, bubbleY, size + 4.5f * density, paint);
            paint.setColor(0xff52de36);
            canvas.drawCircle(bubbleX, bubbleY, size + 1.5f * density, paint);
            paint.setColor(0xffd8ff66);
            canvas.drawCircle(bubbleX, bubbleY, size - 0.5f * density, paint);
        } else {
            paint.setColor(Color.WHITE);
            if ("circle".equals(bubbleShape)) {
                canvas.drawCircle(bubbleX, bubbleY, size, paint);
            } else {
                float corner = "rounded".equals(bubbleShape) ? bubbleBounds.width() * .24f : 0;
                canvas.drawRoundRect(bubbleBounds, corner, corner, paint);
            }
        }

        float inset = ("gameboy".equals(skin) || "polaroid".equals(skin) || "vintage".equals(skin) || "nixie".equals(skin) || "delorean".equals(skin))
                ? 4f * density : ("portal".equals(skin) ? 3.5f * density : 2f * density);
        float topInset = "delorean".equals(skin) ? 6.5f * density : inset;
        photoBounds.set(bubbleBounds.left + inset, bubbleBounds.top + topInset,
                bubbleBounds.right - inset, bubbleY + size - inset);

        float scale = Math.max(photoBounds.width() / thumbnail.getWidth(), photoBounds.height() / thumbnail.getHeight());
        bitmapMatrix.setScale(scale, scale);
        bitmapMatrix.postTranslate(photoBounds.centerX() - thumbnail.getWidth() * scale / 2,
                photoBounds.centerY() - thumbnail.getHeight() * scale / 2);
        photoShader.setLocalMatrix(bitmapMatrix);
        paint.setShader(photoShader);
        if ("portal".equals(skin)) {
            canvas.drawCircle(bubbleX, bubbleY, size - inset, paint);
        } else if ("gameboy".equals(skin) || "vintage".equals(skin) || "polaroid".equals(skin)) {
            canvas.drawRect(photoBounds, paint);
        } else if ("nixie".equals(skin) || "delorean".equals(skin)) {
            canvas.drawRoundRect(photoBounds, 3.5f * density, 3.5f * density, paint);
        } else if ("circle".equals(bubbleShape)) {
            canvas.drawCircle(bubbleX, bubbleY, size - inset, paint);
        } else {
            float corner = "rounded".equals(bubbleShape) ? Math.max(0, bubbleBounds.width() * .24f - inset) : 0;
            canvas.drawRoundRect(photoBounds, corner, corner, paint);
        }
        paint.setShader(null);

        // Theme-specific photo overlays!
        if ("vintage".equals(skin)) {
            // 4 triangular dark-leather mounting corners
            float c = Math.min(10f * density, size * 0.28f);
            paint.setColor(0xff4a2b16);
            drawCornerTriangle(canvas, photoBounds.left, photoBounds.top, c, c);
            drawCornerTriangle(canvas, photoBounds.right, photoBounds.top, -c, c);
            drawCornerTriangle(canvas, photoBounds.left, photoBounds.bottom, c, -c);
            drawCornerTriangle(canvas, photoBounds.right, photoBounds.bottom, -c, -c);
        } else if ("polaroid".equals(skin)) {
            // Quick chemical developing veil whenever a new stop is reached
            long age = SystemClock.uptimeMillis() - stopPulseAt;
            if (stopPulseAt > 0L && age >= 0L && age < 550L) {
                float u = age / 550f;
                paint.setColor(0xff38463c);
                paint.setAlpha(Math.round((1f - u) * 200f));
                canvas.drawRect(photoBounds, paint);
                paint.setAlpha(255);
            }
            // Handwritten-style print sequence in the thick white chin
            paint.setTypeface(Typeface.SERIF);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(Math.min(10f * density, chinExtra * 0.64f));
            paint.setColor(0xff4a453f);
            canvas.drawText("#" + String.format("%02d", currentStopIndex + 1), bubbleX,
                    bubbleBounds.bottom - chinExtra * 0.28f, paint);
        } else if ("nixie".equals(skin)) {
            paint.setColor(0x28000000);
            paint.setStrokeWidth(Math.max(1f, density * 0.8f));
            for (float y = photoBounds.top; y < photoBounds.bottom; y += 3.5f * density) {
                canvas.drawLine(photoBounds.left, y, photoBounds.right, y, paint);
            }
        } else if ("portal".equals(skin)) {
            float spin = (SystemClock.uptimeMillis() % 1800L) * 360f / 1800f;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2.2f * density);
            paint.setColor(0xff126b22);
            RectF rim = new RectF(bubbleX - size, bubbleY - size, bubbleX + size, bubbleY + size);
            canvas.drawArc(rim, spin, 70f, false, paint);
            canvas.drawArc(rim, spin + 180f, 70f, false, paint);
            paint.setStyle(Paint.Style.FILL);
        }

        if (privacyMode) {
            paint.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            paint.setTextSize(Math.min(11 * density, size * .38f));
            paint.setTextAlign(Paint.Align.CENTER);
            float labelY = bubbleY + size * .62f;
            float halfWidth = paint.measureText("隐私模式") / 2 + 3 * density;
            paint.setColor(0xe5182d33);
            canvas.drawRoundRect(bubbleX - halfWidth, labelY - paint.getTextSize(), bubbleX + halfWidth,
                    labelY + 3 * density, 5 * density, 5 * density, paint);
            paint.setColor(Color.WHITE);
            canvas.drawText("隐私模式", bubbleX, labelY, paint);
        }
    }

    private void drawCornerTriangle(Canvas canvas, float ox, float oy, float dx, float dy) {
        tempPath.rewind();
        tempPath.moveTo(ox, oy);
        tempPath.lineTo(ox + dx, oy);
        tempPath.lineTo(ox, oy + dy);
        tempPath.close();
        canvas.drawPath(tempPath, paint);
    }

    private boolean weatherAnimationRunning() {
        return ((weatherEffects && weatherAnimate && trailAnimationsEnabled && weather != null && !"none".equals(weather.kind))
                || (isThemedTrail() && trailPoint != null && trailAnimationsEnabled))
                && ValueAnimator.areAnimatorsEnabled()
                && isAttachedToWindow() && isShown() && getWindowVisibility() == VISIBLE;
    }

    private void continueContextAnimation() {
        if (weatherAnimationRunning()) postInvalidateDelayed(33);
    }

    private void drawContextStatus(Canvas canvas) {
        mapText.draw(canvas, getWidth(), getHeight(), attribution.height(), readouts, weather, darkMode, weatherRenderer);
    }

    /* ============================================================================
     * 4. THEMED MOVING HEAD ICONS (Snake, Brass Compass, Lens, Reticle, DeLorean, Portal)
     * ============================================================================ */
    private void drawTrailIcon(Canvas canvas, float x, float y) {
        if (trailHidden) return;
        if (isThemedTrail()) {
            float[] heading = new float[2];
            computeHeading(heading);
            float angleDeg = (float) Math.toDegrees(Math.atan2(heading[1], heading[0]));
            switch (themeSkin) {
                case "gameboy":
                    drawSnakeHead(canvas, x, y, heading[0], heading[1]);
                    return;
                case "vintage":
                    drawVintageCompassHead(canvas, x, y, angleDeg);
                    return;
                case "polaroid":
                    drawPolaroidLensHead(canvas, x, y);
                    return;
                case "nixie":
                    drawNixieReticleHead(canvas, x, y);
                    return;
                case "delorean":
                    drawDeLoreanCarHead(canvas, x, y, angleDeg);
                    return;
                case "portal":
                    drawMiniPortal(canvas, x, y, 11f * density, (SystemClock.uptimeMillis() % 1200L) * 360f / 1200f, 255);
                    return;
            }
        }
        float bob = (float) Math.sin(trailPhase * Math.PI * 2) * 1.3f * density;
        if (animatedBaby && trailImage != null) {
            float aspect = (float) trailImage.getIntrinsicWidth() / trailImage.getIntrinsicHeight();
            float halfWidth = Math.min(32, 36 * aspect) * density / 2;
            float height = Math.min(36, 32 / aspect) * density;
            float bottom = y + 4 * density;
            trailImage.setBounds(Math.round(x - halfWidth), Math.round(bottom - height),
                    Math.round(x + halfWidth), Math.round(bottom));
            trailImage.draw(canvas);
        } else if (trailImage != null) {
            float centerY = y - 15 * density + bob;
            float radius = 12.5f * density;
            paint.setColor(Color.WHITE);
            canvas.drawCircle(x, centerY, radius + 1.5f * density, paint);
            canvas.save();
            avatarClip.rewind();
            avatarClip.addCircle(x, centerY, radius, Path.Direction.CW);
            canvas.clipPath(avatarClip);
            trailImage.setBounds(Math.round(x - radius), Math.round(centerY - radius),
                    Math.round(x + radius), Math.round(centerY + radius));
            trailImage.draw(canvas);
            canvas.restore();
        } else if (!trailEmoji.isEmpty()) {
            float centerY = y - 15 * density + bob;
            paint.setColor(0xfffcfbf5);
            canvas.drawCircle(x, centerY, 14 * density, paint);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(20 * density);
            Paint.FontMetrics metrics = paint.getFontMetrics();
            paint.setColor(0xff253b46);
            canvas.drawText(trailEmoji, x, centerY - (metrics.ascent + metrics.descent) / 2, paint);
        } else {
            float centerY = y - 6 * density;
            paint.setColor(Color.WHITE);
            canvas.drawCircle(x, centerY, 7 * density, paint);
            paint.setColor(darkMode ? 0xff79a99d : 0xff477b70);
            canvas.drawCircle(x, centerY, 5 * density, paint);
        }
    }

    private void drawSnakeHead(Canvas canvas, float x, float y, float dx, float dy) {
        float half = 6.2f * density;
        paint.setStyle(Paint.Style.FILL);
        float pad = 1.4f * density;
        paint.setColor(darkMode ? 0xff0f380f : 0xff9bbc0f);
        canvas.drawRect(x - half - pad, y - half - pad, x + half + pad, y + half + pad, paint);
        paint.setColor(darkMode ? 0xffd2f262 : 0xff0f380f);
        canvas.drawRect(x - half, y - half, x + half, y + half, paint);
        paint.setColor(darkMode ? 0xff0f380f : 0xff9bbc0f);
        float eye = 2.2f * density;
        float off = half * 0.44f;
        if (Math.abs(dx) >= Math.abs(dy)) {
            float ex = dx >= 0 ? x + off * 0.72f : x - off * 0.72f;
            canvas.drawRect(ex - eye * 0.5f, y - off - eye * 0.5f, ex + eye * 0.5f, y - off + eye * 0.5f, paint);
            canvas.drawRect(ex - eye * 0.5f, y + off - eye * 0.5f, ex + eye * 0.5f, y + off + eye * 0.5f, paint);
        } else {
            float ey = dy >= 0 ? y + off * 0.72f : y - off * 0.72f;
            canvas.drawRect(x - off - eye * 0.5f, ey - eye * 0.5f, x - off + eye * 0.5f, ey + eye * 0.5f, paint);
            canvas.drawRect(x + off - eye * 0.5f, ey - eye * 0.5f, x + off + eye * 0.5f, ey + eye * 0.5f, paint);
        }
        long growAge = SystemClock.uptimeMillis() - stopPulseAt;
        if (stopPulseAt > 0L && growAge >= 0L && growAge < 700L) {
            float u = growAge / 700f;
            paint.setTypeface(Typeface.MONOSPACE);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(11f * density);
            paint.setColor(darkMode ? 0xffd2f262 : 0xff0f380f);
            paint.setAlpha(Math.round((1f - u) * 255f));
            canvas.drawText("+1", x, y - half - (6f + u * 14f) * density, paint);
            paint.setAlpha(255);
        }
    }

    private void drawVintageCompassHead(Canvas canvas, float x, float y, float angleDeg) {
        float r = 10.5f * density;
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xff8c5d28);
        canvas.drawCircle(x, y, r + 1.5f * density, paint);
        paint.setColor(0xfffaf0d8);
        canvas.drawCircle(x, y, r, paint);
        canvas.save();
        canvas.translate(x, y);
        canvas.rotate(angleDeg);
        // Forward crimson pointer + rear brass tail
        tempPath.rewind();
        tempPath.moveTo(r * 0.84f, 0f);
        tempPath.lineTo(0f, -3.4f * density);
        tempPath.lineTo(0f, 3.4f * density);
        tempPath.close();
        paint.setColor(0xffb52c22);
        canvas.drawPath(tempPath, paint);
        tempPath.rewind();
        tempPath.moveTo(-r * 0.72f, 0f);
        tempPath.lineTo(0f, -2.8f * density);
        tempPath.lineTo(0f, 2.8f * density);
        tempPath.close();
        paint.setColor(0xff5e3a1c);
        canvas.drawPath(tempPath, paint);
        paint.setColor(0xffe6bd73);
        canvas.drawCircle(0f, 0f, 2.2f * density, paint);
        canvas.restore();
    }

    private void drawPolaroidLensHead(Canvas canvas, float x, float y) {
        float r = 9.5f * density;
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xffe5e2da);
        canvas.drawCircle(x, y, r + 1.8f * density, paint);
        paint.setColor(0xff1e2126);
        canvas.drawCircle(x, y, r, paint);
        paint.setColor(0xff1b3f54);
        canvas.drawCircle(x, y, r * 0.56f, paint);
        paint.setColor(0xffa8e4ff);
        canvas.drawCircle(x - 2.2f * density, y - 2.2f * density, 2f * density, paint);
    }

    private void drawNixieReticleHead(Canvas canvas, float x, float y) {
        float spin = (SystemClock.uptimeMillis() % 2800L) * 360f / 2800f;
        float r = 10.5f * density;
        canvas.save();
        canvas.translate(x, y);
        canvas.rotate(spin);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1.8f * density);
        paint.setColor(0xff4ef088);
        canvas.drawCircle(0f, 0f, r, paint);
        canvas.drawLine(-r - 3f * density, 0f, -r * 0.45f, 0f, paint);
        canvas.drawLine(r * 0.45f, 0f, r + 3f * density, 0f, paint);
        canvas.drawLine(0f, -r - 3f * density, 0f, -r * 0.45f, paint);
        canvas.drawLine(0f, r * 0.45f, 0f, r + 3f * density, paint);
        canvas.restore();
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0x66ff6b1a);
        canvas.drawCircle(x, y, 5.5f * density, paint);
        paint.setColor(0xffff9a3c);
        canvas.drawCircle(x, y, 3f * density, paint);
    }

    private void drawDeLoreanCarHead(Canvas canvas, float x, float y, float angleDeg) {
        canvas.save();
        canvas.translate(x, y);
        canvas.rotate(angleDeg);
        float len = 14f * density;
        float wid = 6.8f * density;
        // Soft cyan flux underglow
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0x556ce5ff);
        canvas.drawRoundRect(-len - 2f * density, -wid - 2f * density, len + 2f * density, wid + 2f * density, 5f * density, 5f * density, paint);
        // Brushed stainless steel DMC-12 chassis
        paint.setColor(0xffd0d7e0);
        canvas.drawRoundRect(-len, -wid, len, wid, 3.5f * density, 3.5f * density, paint);
        // Dark wedge windshield + rear louvers
        paint.setColor(0xff18202c);
        canvas.drawRoundRect(-len * 0.55f, -wid * 0.72f, len * 0.42f, wid * 0.72f, 2f * density, 2f * density, paint);
        // Glowing cyan flux core on roof
        paint.setColor(0xff6ce5ff);
        canvas.drawCircle(-len * 0.1f, 0f, 2.2f * density, paint);
        // Twin glowing crimson taillights
        paint.setColor(0xffff3b1f);
        canvas.drawRect(-len, -wid * 0.78f, -len + 2.4f * density, -wid * 0.18f, paint);
        canvas.drawRect(-len, wid * 0.18f, -len + 2.4f * density, wid * 0.78f, paint);
        // Bright white headlights
        paint.setColor(0xfffffae0);
        canvas.drawRect(len - 2.2f * density, -wid * 0.72f, len, -wid * 0.2f, paint);
        canvas.drawRect(len - 2.2f * density, wid * 0.2f, len, wid * 0.72f, paint);
        canvas.restore();
    }
}
