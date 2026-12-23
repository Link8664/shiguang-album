package cn.shiguang.album;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.Shader;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.view.View;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

final class MapPhotoLayer extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final float density;
    private final HeatRaster raster = new HeatRaster();
    private final RectF heatBounds = new RectF();
    private final RectF bubbleBounds = new RectF();
    private final RectF photoBounds = new RectF();
    private final Path avatarClip = new Path();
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
    private boolean retroSnake;
    private final List<Point> snakeTail = new ArrayList<>();
    private List<Point> snakeStops = Collections.emptyList();
    private int snakeStopIndex;
    private int snakeLastStopIndex = -1;
    private long snakeGrowAt;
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
        weatherRenderer = new MapWeather(density);
        mapText = new MapText(context, density);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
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

    void setRetroSnake(boolean enabled) {
        if (retroSnake == enabled) return;
        retroSnake = enabled;
        if (!enabled) {
            snakeTail.clear();
            snakeStops = Collections.emptyList();
            snakeLastStopIndex = -1;
            snakeGrowAt = 0L;
        }
        invalidate();
    }

    void setSnakeStops(List<Point> stops, int currentStopIndex) {
        snakeStops = stops == null ? Collections.emptyList() : stops;
        if (retroSnake && currentStopIndex > snakeLastStopIndex && snakeLastStopIndex >= 0) {
            snakeGrowAt = SystemClock.uptimeMillis();
        }
        if (currentStopIndex < snakeLastStopIndex) {
            snakeTail.clear();
        }
        snakeLastStopIndex = currentStopIndex;
        snakeStopIndex = Math.max(0, currentStopIndex);
        if (retroSnake && trailPoint != null) invalidate();
    }

    private int snakeTargetSegments() {
        // Start with 3 crisp blocks; grow by +1 block for every new location stop reached (capped at 18).
        return Math.max(3, Math.min(18, 3 + snakeStopIndex));
    }

    private void recordSnakePoint(Point point) {
        if (!retroSnake || point == null) {
            if (point == null) {
                snakeTail.clear();
                snakeLastStopIndex = -1;
            }
            return;
        }
        if (snakeTail.isEmpty()) {
            snakeTail.add(new Point(point.x, point.y));
            return;
        }
        Point last = snakeTail.get(snakeTail.size() - 1);
        double dist = Math.hypot(point.x - last.x, point.y - last.y);
        if (dist < 2.5 * density) return;
        if (dist > 140 * density) {
            // Camera jumped far; reset spine cleanly so blocks never stretch across the screen.
            snakeTail.clear();
            snakeTail.add(new Point(point.x, point.y));
            return;
        }
        snakeTail.add(new Point(point.x, point.y));
        // Keep enough raw arc length for up to 18 spaced segments (~14dp each)
        int maxRawPoints = 220;
        while (snakeTail.size() > maxRawPoints) snakeTail.remove(0);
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

        for (int i = snakeTail.size() - 1; i >= 0 && result.size() < targetCount; i--) {
            Point p = snakeTail.get(i);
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
                // Avoid stacking blocks on top of the head or any already-placed segment on sharp turns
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

    void trailPoint(Point point, float phase) {
        trailPoint = point;
        trailPhase = phase;
        recordSnakePoint(point);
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
        if ("circle".equals(bubbleShape)) {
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
        if (retroSnake && trailPoint != null) {
            drawRetroLcdBackdrop(canvas);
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
        if (retroSnake && trailPoint != null) {
            drawRetroSnakeTrail(canvas);
        }
        bubbleVisible = false;
        Point bubbleAnchor = trailPoint != null ? trailPoint : anchor;
        if (bubbleAnchor == null || thumbnail == null || bubbleAnchor.x < 0 || bubbleAnchor.x > getWidth()
                || bubbleAnchor.y < 0 || bubbleAnchor.y > getHeight()) {
            if (trailPoint != null) drawTrailIcon(canvas,trailPoint.x,trailPoint.y);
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
            if (trailPoint != null) drawTrailIcon(canvas,trailPoint.x,trailPoint.y);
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

        boolean snakeBubble = retroSnake && trailPoint != null;
        paint.setColor(snakeBubble ? 0xff0f380f : Color.WHITE);
        paint.setStrokeWidth(2 * density);
        canvas.drawLine(bubbleAnchor.x, bubbleAnchor.y, bubbleX, bubbleY, paint);
        canvas.drawCircle(bubbleAnchor.x, bubbleAnchor.y, 4.5f * density, paint);
        paint.setColor(snakeBubble ? 0xff9bbc0f : 0xff253b46);
        canvas.drawCircle(bubbleAnchor.x, bubbleAnchor.y, 2.8f * density, paint);
        paint.setColor(snakeBubble ? 0xff0f380f : Color.WHITE);
        bubbleBounds.set(bubbleX - size, bubbleY - size, bubbleX + size, bubbleY + size);
        if (snakeBubble) {
            canvas.drawRect(bubbleBounds, paint);
            paint.setColor(0xff9bbc0f);
            float rim = 2f * density;
            canvas.drawRect(bubbleBounds.left + rim, bubbleBounds.top + rim,
                    bubbleBounds.right - rim, bubbleBounds.bottom - rim, paint);
        } else if ("circle".equals(bubbleShape)) {
            canvas.drawCircle(bubbleX, bubbleY, size, paint);
        } else {
            float corner = "rounded".equals(bubbleShape) ? bubbleBounds.width() * .24f : 0;
            canvas.drawRoundRect(bubbleBounds, corner, corner, paint);
        }

        float inset = (snakeBubble ? 4f : 2f) * density;
        photoBounds.set(bubbleX - size + inset, bubbleY - size + inset, bubbleX + size - inset, bubbleY + size - inset);
        float scale = Math.max(photoBounds.width() / thumbnail.getWidth(), photoBounds.height() / thumbnail.getHeight());
        bitmapMatrix.setScale(scale, scale);
        bitmapMatrix.postTranslate(bubbleX - thumbnail.getWidth() * scale / 2, bubbleY - thumbnail.getHeight() * scale / 2);
        photoShader.setLocalMatrix(bitmapMatrix);
        paint.setShader(photoShader);
        if (snakeBubble) {
            canvas.drawRect(photoBounds, paint);
        } else if ("circle".equals(bubbleShape)) {
            canvas.drawCircle(bubbleX, bubbleY, size - inset, paint);
        } else {
            float corner = "rounded".equals(bubbleShape) ? Math.max(0, bubbleBounds.width() * .24f - inset) : 0;
            canvas.drawRoundRect(photoBounds, corner, corner, paint);
        }
        paint.setShader(null);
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
        bubbleVisible = true;
        if (trailPoint != null) drawTrailIcon(canvas,trailPoint.x,trailPoint.y);
        drawContextStatus(canvas);
        continueContextAnimation();
    }

    private void drawRetroLcdBackdrop(Canvas canvas) {
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;
        // Classic Game Boy olive LCD screen wash over the live map so roads stay legible in retro green.
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(darkMode ? 0x70132913 : 0x569bbc0f);
        canvas.drawRect(0, 0, w, h, paint);

        // Subtle dot-matrix LCD pixel grid
        float step = Math.max(4f, 6f * density);
        paint.setColor(darkMode ? 0x1e9bbc0f : 0x1a0f380f);
        paint.setStrokeWidth(Math.max(1f, density * 0.75f));
        for (float x = 0; x < w; x += step) {
            canvas.drawLine(x, 0, x, h, paint);
        }
        for (float y = 0; y < h; y += step) {
            canvas.drawLine(0, y, w, y, paint);
        }

        // Crisp dark-olive LCD bezel inner frame
        paint.setStyle(Paint.Style.STROKE);
        paint.setColor(darkMode ? 0xaa6c9630 : 0xcc0f380f);
        paint.setStrokeWidth(3f * density);
        float half = 1.5f * density;
        canvas.drawRect(half, half, w - half, h - half, paint);
        paint.setStyle(Paint.Style.FILL);
    }

    private void drawRetroSnakeTrail(Canvas canvas) {
        float half = 4.6f * density;
        boolean blink = ((SystemClock.uptimeMillis() / 360L) & 1L) == 0L;

        // Draw upcoming photo stops as crisp blinking pixel apples & visited stops as tiny dots
        for (int i = 0; i < snakeStops.size(); i++) {
            Point p = snakeStops.get(i);
            if (p == null || p.x < -20 || p.y < -20 || p.x > getWidth() + 20 || p.y > getHeight() + 20) continue;
            if (i <= snakeStopIndex) {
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

        // Draw cleanly spaced, non-overlapping pixel Snake body blocks behind the head
        List<Point> body = sampleSnakeBody();
        int count = body.size();
        for (int i = count - 1; i >= 0; i--) {
            Point seg = body.get(i);
            boolean isTail = i == count - 1 && count >= 2;
            float s = isTail ? half * 0.72f : half;
            // Thin bright LCD halo outline separates each block clearly from the map & neighbors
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

    private boolean weatherAnimationRunning() {
        return ((weatherEffects && weatherAnimate && trailAnimationsEnabled && weather != null && !"none".equals(weather.kind))
                || (retroSnake && trailPoint != null && trailAnimationsEnabled))
                && ValueAnimator.areAnimatorsEnabled()
                && isAttachedToWindow() && isShown() && getWindowVisibility() == VISIBLE;
    }

    private void continueContextAnimation() {
        if (weatherAnimationRunning()) postInvalidateDelayed(33);
    }

    private void drawContextStatus(Canvas canvas) {
        mapText.draw(canvas, getWidth(), getHeight(), attribution.height(), readouts, weather, darkMode, weatherRenderer);
    }

    private void drawTrailIcon(Canvas canvas, float x, float y) {
        if (trailHidden) return;
        if (retroSnake) {
            float half = 6.2f * density;
            float dx = 1f;
            float dy = 0f;
            if (snakeTail.size() >= 2) {
                Point head = snakeTail.get(snakeTail.size() - 1);
                Point prev = snakeTail.get(Math.max(0, snakeTail.size() - 4));
                if (Math.hypot(head.x - prev.x, head.y - prev.y) > 1f) {
                    dx = head.x - prev.x;
                    dy = head.y - prev.y;
                }
            }
            paint.setStyle(Paint.Style.FILL);
            // Crisp bright outline around head so it pops off roads & body segments
            float pad = 1.4f * density;
            paint.setColor(darkMode ? 0xff0f380f : 0xff9bbc0f);
            canvas.drawRect(x - half - pad, y - half - pad, x + half + pad, y + half + pad, paint);
            paint.setColor(darkMode ? 0xffd2f262 : 0xff0f380f);
            canvas.drawRect(x - half, y - half, x + half, y + half, paint);
            // Directional pixel Snake eyes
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
            // Brief "+1" pixel badge rising above the Snake head when eating a new location stop!
            long growAge = SystemClock.uptimeMillis() - snakeGrowAt;
            if (snakeGrowAt > 0L && growAge >= 0L && growAge < 700L) {
                float u = growAge / 700f;
                int alpha = Math.round((1f - u) * 255f);
                paint.setTypeface(Typeface.MONOSPACE);
                paint.setTextAlign(Paint.Align.CENTER);
                paint.setTextSize(11f * density);
                paint.setColor(darkMode ? 0xffd2f262 : 0xff0f380f);
                paint.setAlpha(alpha);
                canvas.drawText("+1", x, y - half - (6f + u * 14f) * density, paint);
                paint.setAlpha(255);
            }
            return;
        }
        float bob = (float) Math.sin(trailPhase * Math.PI * 2) * 1.3f * density;
        if (animatedBaby && trailImage != null) {
            // Match the original walker's 32×36 dp bounds and ground anchor.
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
}
