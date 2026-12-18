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
import android.graphics.Shader;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.view.View;

import java.util.ArrayList;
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
    private Bitmap thumbnail;
    private BitmapShader photoShader;
    private float bubbleX;
    private float bubbleY;
    private boolean bubbleVisible;
    private String bubbleShape = "circle";
    private String bubbleSize = "medium";
    private List<ContextMarker> contextMarkers = new ArrayList<>();
    private String contextCurrentIcon = "";
    private String contextCurrentLabel = "";
    private String lastCelebrationPulseKey = "";
    private String celebrationIcon = "";
    private long celebrationStartedAt;
    private String weatherIcon = "";
    private String weatherLabel = "";
    private String weatherTemperature = "";
    private String weatherKind = "none";
    private String weatherThermal = "normal";
    private boolean weatherProvisional;
    private boolean weatherEffects;
    private boolean weatherAnimate;
    private long weatherStartedAt = SystemClock.uptimeMillis();
    private String weatherAnimationKey = "";

    static final class ContextMarker {
        final Point point;
        final String icon;
        final String label;

        ContextMarker(Point point, String icon, String label) {
            this.point = point;
            this.icon = icon;
            this.label = label;
        }
    }

    MapPhotoLayer(Context context) {
        super(context);
        setClickable(false);
        setFocusable(false);
        density = getResources().getDisplayMetrics().density;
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

    void trailPoint(Point point, float phase) {
        trailPoint = point;
        trailPhase = phase;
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

    void trailContext(List<ContextMarker> markers, String currentIcon, String currentLabel, String pulseKey,
            String nextWeatherIcon, String nextWeatherLabel, String temperature, String kind,
            String thermal, boolean provisional, boolean effects, boolean animate) {
        contextMarkers = markers;
        contextCurrentIcon = currentIcon;
        contextCurrentLabel = currentLabel;
        weatherIcon = nextWeatherIcon;
        weatherLabel = nextWeatherLabel;
        weatherTemperature = temperature;
        weatherKind = kind;
        weatherThermal = thermal;
        weatherProvisional = provisional;
        weatherEffects = effects;
        weatherAnimate = animate;
        if (!pulseKey.isEmpty() && !pulseKey.equals(lastCelebrationPulseKey)) {
            lastCelebrationPulseKey = pulseKey;
            if (effects && animate && trailAnimationsEnabled && ValueAnimator.areAnimatorsEnabled()
                    && isAttachedToWindow() && isShown() && getWindowVisibility() == VISIBLE) {
                celebrationIcon = currentIcon.isEmpty() ? "✨" : currentIcon;
                celebrationStartedAt = SystemClock.uptimeMillis();
            }
        }
        String animationKey = kind + '|' + thermal + '|' + effects + '|' + animate;
        if (!animationKey.equals(weatherAnimationKey)) {
            weatherAnimationKey = animationKey;
            weatherStartedAt = SystemClock.uptimeMillis();
        }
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
        drawWeatherEffect(canvas);
        if (hasHeat) {
            paint.setColor(Color.WHITE);
            paint.setAlpha(trailPoint == null ? (darkMode ? 218 : 255) : 80);
            canvas.drawBitmap(heat, null, heatBounds, paint);
            paint.setAlpha(255);
        }
        drawContextMarkers(canvas);
        bubbleVisible = false;
        Point bubbleAnchor = trailPoint != null ? trailPoint : anchor;
        if (bubbleAnchor == null || thumbnail == null || bubbleAnchor.x < 0 || bubbleAnchor.x > getWidth()
                || bubbleAnchor.y < 0 || bubbleAnchor.y > getHeight()) {
            if (trailPoint != null) drawTrailIcon(canvas,trailPoint.x,trailPoint.y);
            drawContextStatus(canvas);
            drawCelebration(canvas);
            continueContextAnimation();
            return;
        }
        float sizeScale = "small".equals(bubbleSize) ? .75f : "large".equals(bubbleSize) ? 1.25f : 1;
        float preferredSize = (mapZoom < 8 ? 24 : 32) * sizeScale * density;
        float size = Math.min(preferredSize, (getWidth() - 10 * density) / 2);
        if (size <= 0 || getHeight() < size * 2 + 20 * density) {
            if (trailPoint != null) drawTrailIcon(canvas,trailPoint.x,trailPoint.y);
            drawContextStatus(canvas);
            drawCelebration(canvas);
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

        paint.setColor(Color.WHITE);
        paint.setStrokeWidth(2 * density);
        canvas.drawLine(bubbleAnchor.x, bubbleAnchor.y, bubbleX, bubbleY, paint);
        canvas.drawCircle(bubbleAnchor.x, bubbleAnchor.y, 4.5f * density, paint);
        paint.setColor(0xff253b46);
        canvas.drawCircle(bubbleAnchor.x, bubbleAnchor.y, 2.8f * density, paint);
        paint.setColor(Color.WHITE);
        bubbleBounds.set(bubbleX - size, bubbleY - size, bubbleX + size, bubbleY + size);
        if ("circle".equals(bubbleShape)) canvas.drawCircle(bubbleX, bubbleY, size, paint);
        else {
            float corner = "rounded".equals(bubbleShape) ? bubbleBounds.width() * .24f : 0;
            canvas.drawRoundRect(bubbleBounds, corner, corner, paint);
        }

        float inset = 2 * density;
        photoBounds.set(bubbleX - size + inset, bubbleY - size + inset, bubbleX + size - inset, bubbleY + size - inset);
        float scale = Math.max(photoBounds.width() / thumbnail.getWidth(), photoBounds.height() / thumbnail.getHeight());
        bitmapMatrix.setScale(scale, scale);
        bitmapMatrix.postTranslate(bubbleX - thumbnail.getWidth() * scale / 2, bubbleY - thumbnail.getHeight() * scale / 2);
        photoShader.setLocalMatrix(bitmapMatrix);
        paint.setShader(photoShader);
        if ("circle".equals(bubbleShape)) canvas.drawCircle(bubbleX, bubbleY, size - inset, paint);
        else {
            float corner = "rounded".equals(bubbleShape) ? Math.max(0, bubbleBounds.width() * .24f - inset) : 0;
            canvas.drawRoundRect(photoBounds, corner, corner, paint);
        }
        paint.setShader(null);
        bubbleVisible = true;
        if (trailPoint != null) drawTrailIcon(canvas,trailPoint.x,trailPoint.y);
        drawContextStatus(canvas);
        drawCelebration(canvas);
        continueContextAnimation();
    }

    private boolean weatherAnimationRunning() {
        return weatherEffects && weatherAnimate && trailAnimationsEnabled && !"none".equals(weatherKind)
                && ValueAnimator.areAnimatorsEnabled()
                && isAttachedToWindow() && isShown() && getWindowVisibility() == VISIBLE;
    }

    private boolean celebrationRunning() {
        return celebrationStartedAt > 0 && SystemClock.uptimeMillis() - celebrationStartedAt < 1400
                && weatherEffects && weatherAnimate && trailAnimationsEnabled && ValueAnimator.areAnimatorsEnabled()
                && isAttachedToWindow() && isShown() && getWindowVisibility() == VISIBLE;
    }

    private void continueContextAnimation() {
        if (weatherAnimationRunning() || celebrationRunning()) postInvalidateOnAnimation();
    }

    private void drawCelebration(Canvas canvas) {
        if (!celebrationRunning()) return;
        float progress = Math.min(1, (SystemClock.uptimeMillis() - celebrationStartedAt) / 1400f);
        float centerX = getWidth() / 2f;
        float centerY = 25 * density;
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(10 * density);
        for (int spark = 0; spark < 12; spark++) {
            double angle = spark * Math.PI * 2 / 12d;
            float distance = (10 + 48 * progress) * density * (spark % 3 == 0 ? 1.12f : 1f);
            float x = centerX + (float) Math.cos(angle) * distance;
            float y = centerY + (float) Math.sin(angle) * distance;
            int alpha = Math.max(0, Math.min(255, Math.round(255 * (1 - progress))));
            paint.setColor((alpha << 24) | (spark % 3 == 0 ? 0x00d99037 : 0x00f0bd58));
            canvas.drawText(spark % 3 == 0 ? celebrationIcon : "✦", x, y, paint);
        }
        paint.setAlpha(255);
    }

    private void drawWeatherEffect(Canvas canvas) {
        if (!weatherEffects || ("none".equals(weatherKind) && "normal".equals(weatherThermal))) return;
        long elapsed = Math.max(0, SystemClock.uptimeMillis() - weatherStartedAt);
        float progress = weatherAnimationRunning() ? (elapsed % 6000) / 6000f : .35f;
        paint.setStyle(Paint.Style.FILL);
        if ("hot".equals(weatherThermal)) {
            paint.setColor(0x12ff9d38);
            canvas.drawRect(0, 0, getWidth(), getHeight() * .52f, paint);
        } else if ("cold".equals(weatherThermal)) {
            paint.setColor(0x122fa7d6);
            canvas.drawRect(0, 0, getWidth(), getHeight() * .58f, paint);
        }
        if ("sun".equals(weatherKind)) {
            float pulse = weatherAnimationRunning() ? .85f + .15f * (float) Math.sin(progress * Math.PI * 2) : .9f;
            paint.setColor(0x30ffd45e);
            canvas.drawCircle(getWidth() * .84f, getHeight() * .16f, 62 * density * pulse, paint);
        } else if ("cloud".equals(weatherKind)) {
            paint.setColor(0x16687582);
            canvas.drawRect(0, 0, getWidth(), getHeight() * .36f, paint);
        } else if ("fog".equals(weatherKind)) {
            float shift = weatherAnimationRunning() ? (progress - .5f) * 20 * density : 0;
            paint.setStrokeWidth(10 * density);
            paint.setColor(0x34f5f8f6);
            for (int line = 0; line < 5; line++) {
                float y = (72 + line * 38) * density;
                canvas.drawLine(-30 * density + shift, y, getWidth() + 30 * density + shift, y, paint);
            }
        } else if ("rain".equals(weatherKind) || "storm".equals(weatherKind)) {
            if ("storm".equals(weatherKind)) {
                paint.setColor(0x18323c50);
                canvas.drawRect(0, 0, getWidth(), getHeight(), paint);
                if (weatherAnimationRunning() && elapsed % 7000 > 6400 && elapsed % 7000 < 6500) {
                    paint.setColor(0x30f3f6ff);
                    canvas.drawRect(0, 0, getWidth(), getHeight(), paint);
                }
            }
            paint.setStrokeWidth(1.3f * density);
            paint.setColor(0x805797b8);
            for (int drop = 0; drop < 18; drop++) {
                float x = ((drop * 83 + progress * 97) % 1000) / 1000f * (getWidth() + 30 * density);
                float y = ((drop * 137 + progress * 911) % 1000) / 1000f * (getHeight() + 40 * density) - 20 * density;
                canvas.drawLine(x, y, x - 5 * density, y + 13 * density, paint);
            }
        } else if ("snow".equals(weatherKind)) {
            paint.setColor(0xc8ffffff);
            for (int flake = 0; flake < 16; flake++) {
                float x = ((flake * 71 + progress * (flake % 2 == 0 ? 31 : -24) + 1000) % 1000) / 1000f * getWidth();
                float y = ((flake * 149 + progress * 827) % 1000) / 1000f * getHeight();
                canvas.drawCircle(x, y, (1.7f + flake % 3) * density, paint);
            }
        }
        paint.setAlpha(255);
    }

    private void drawContextMarkers(Canvas canvas) {
        if (contextMarkers.isEmpty()) return;
        List<Point> drawn = new ArrayList<>();
        int count = 0;
        for (int index = contextMarkers.size() - 1; index >= 0 && count < 14; index--) {
            ContextMarker marker = contextMarkers.get(index);
            Point point = marker.point;
            if (point == null || point.x < -80 * density || point.x > getWidth() + 80 * density
                    || point.y < -30 * density || point.y > getHeight() + 30 * density) continue;
            boolean overlaps = false;
            for (Point prior : drawn) {
                if (Math.hypot(point.x - prior.x, point.y - prior.y) < 34 * density) { overlaps = true; break; }
            }
            if (overlaps) continue;
            drawn.add(point);
            count++;
            float iconSize = 15 * density;
            paint.setTextSize(iconSize);
            paint.setTextAlign(Paint.Align.CENTER);
            float labelWidth = Math.min(78 * density, paint.measureText(marker.label) + 10 * density);
            RectF pill = new RectF(point.x - 12 * density, point.y - 27 * density,
                    point.x + 12 * density + labelWidth, point.y - 3 * density);
            paint.setColor(0xebfffaf0);
            canvas.drawRoundRect(pill, 12 * density, 12 * density, paint);
            paint.setColor(0xff5d5140);
            Paint.FontMetrics metrics = paint.getFontMetrics();
            canvas.drawText(marker.icon, point.x, pill.centerY() - (metrics.ascent + metrics.descent) / 2, paint);
            paint.setTextAlign(Paint.Align.LEFT);
            paint.setTextSize(10 * density);
            canvas.save();
            canvas.clipRect(point.x + 10 * density, pill.top, pill.right - 4 * density, pill.bottom);
            canvas.drawText(marker.label, point.x + 12 * density, pill.centerY() - (paint.ascent() + paint.descent()) / 2, paint);
            canvas.restore();
            paint.setColor(0xffb49b69);
            canvas.drawCircle(point.x, point.y, 3 * density, paint);
        }
    }

    private void drawContextStatus(Canvas canvas) {
        if (contextCurrentLabel.isEmpty() && weatherTemperature.isEmpty() && weatherLabel.isEmpty()) return;
        String event = (contextCurrentIcon + " " + contextCurrentLabel).trim();
        String weather = (weatherIcon + " " + weatherTemperature + " " + weatherLabel).trim();
        paint.setTextAlign(Paint.Align.CENTER);
        boolean hasWeather = !weatherTemperature.isEmpty() || !weatherLabel.isEmpty();
        boolean hasEvent = !contextCurrentLabel.isEmpty();
        paint.setTextSize(12 * density);
        float desiredWidth = paint.measureText(hasWeather ? weather : event) + 20 * density;
        if (hasEvent) desiredWidth = Math.max(desiredWidth, paint.measureText(event) + 20 * density);
        if (hasWeather) {
            paint.setTextSize(7.5f * density);
            desiredWidth = Math.max(desiredWidth, paint.measureText(weatherSource()) + 18 * density);
        }
        float width = Math.min(getWidth() - 28 * density, desiredWidth);
        if (width <= 40 * density) return;
        float bottom = (hasWeather ? (hasEvent ? 59 : 43) : 34) * density;
        RectF status = new RectF((getWidth() - width) / 2, 8 * density, (getWidth() + width) / 2, bottom);
        paint.setColor(0xeefcfcfa);
        canvas.drawRoundRect(status, 9 * density, 9 * density, paint);
        paint.setColor(0xff364940);
        canvas.save();
        canvas.clipRect(status.left + 6 * density, status.top, status.right - 6 * density, status.bottom);
        paint.setTextSize(12 * density);
        canvas.drawText(hasWeather ? weather : event, status.centerX(), 23 * density, paint);
        if (hasWeather) {
            if (hasEvent) {
                paint.setTextSize(10 * density);
                canvas.drawText(event, status.centerX(), 39 * density, paint);
            }
            paint.setTextSize(7.5f * density);
            paint.setColor(0xff718078);
            canvas.drawText(weatherSource(), status.centerX(), (hasEvent ? 52 : 36) * density, paint);
        }
        canvas.restore();
    }

    private String weatherSource() {
        return weatherProvisional ? "Open-Meteo · 近期天气估算" : "Open-Meteo · 历史天气估算";
    }

    private void drawTrailIcon(Canvas canvas, float x, float y) {
        if (trailHidden) return;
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
