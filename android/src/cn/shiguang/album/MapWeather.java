package cn.shiguang.album;

import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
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

    private static final Shader WARM_GLOW = glow(0x52ffd998);
    private static final Shader SUN_CORE = new RadialGradient(
            0, 0, 1,
            new int[] { 0x66fff4d2, 0x38ffd484, 0x00ffd484 },
            new float[] { 0f, .46f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader SUN_FLARE = new RadialGradient(
            0, 0, 1,
            new int[] { 0x00fff5d6, 0x22ffe3a4, 0x38fff6dc, 0x00fff6dc },
            new float[] { 0f, .55f, .82f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader COOL_GLOW = glow(0x4ea8cde2);
    private static final Shader FOG_GLOW = glow(0x6ce5f5f3);
    private static final Shader CLOUD_SHADE = glow(0x56304464);
    private static final Shader FLAKE = new RadialGradient(
            0, 0, 1,
            new int[] { 0xf4ffffff, 0x99e8f6ff, 0x00e8f6ff },
            new float[] { 0f, .52f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader SNOW_BOKEH = new RadialGradient(
            0, 0, 1,
            new int[] { 0x42ffffff, 0x28e4f4ff, 0x00e4f4ff },
            new float[] { 0f, .64f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader RAIN_LIGHT = rain(0x986e9ab0);
    private static final Shader RAIN_DARK = rain(0xa6d8eefc);
    private static final Shader RAIN_WASH = new LinearGradient(
            0, 0, 0, 1,
            new int[] { 0x444c7292, 0x1a567b99, 0x0047789c },
            new float[] { 0f, .48f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader STORM_WASH = new LinearGradient(
            0, 0, 0, 1,
            new int[] { 0x563f5478, 0x24465a7a, 0x00465a7a },
            new float[] { 0f, .52f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader LENS_DROP_LIGHT = new RadialGradient(
            .24f, .28f, 1.15f,
            new int[] { 0xc4ffffff, 0x62d9ecf8, 0x24739bb2, 0x5252758a },
            new float[] { 0f, .42f, .78f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader LENS_DROP_DARK = new RadialGradient(
            .24f, .28f, 1.15f,
            new int[] { 0xd2f3fbff, 0x6eb8d8ee, 0x243b5c74, 0x661a2d3d },
            new float[] { 0f, .42f, .78f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader LENS_TRAIL_LIGHT = new LinearGradient(
            0, 0, 0, 1,
            new int[] { 0x00d8edf8, 0x38d8edf8, 0x62f4fbff },
            new float[] { 0f, .48f, 1f },
            Shader.TileMode.CLAMP);
    private static final Shader LENS_TRAIL_DARK = new LinearGradient(
            0, 0, 0, 1,
            new int[] { 0x00b8dcf2, 0x32b8dcf2, 0x5ee6f6ff },
            new float[] { 0f, .48f, 1f },
            Shader.TileMode.CLAMP);

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path symbol = new Path();
    private final Path dropPath = new Path();
    private final RectF oval = new RectF();
    private final float density;

    MapWeather(float density) {
        this.density = density;
    }

    private static Shader glow(int color) {
        return new RadialGradient(0, 0, 1, color, color & 0x00ffffff, Shader.TileMode.CLAMP);
    }

    private static Shader rain(int color) {
        return new LinearGradient(0, 0, 0, 1, new int[] { color & 0x00ffffff, color, color & 0x00ffffff },
                new float[] { 0f, .74f, 1f }, Shader.TileMode.CLAMP);
    }

    void drawAtmosphere(Canvas canvas, int width, int height, Reading weather, boolean dark, float seconds) {
        if (width <= 0 || height <= 0) return;
        paint.setStyle(Paint.Style.FILL);
        int alpha = Math.min(255, Math.round(316 * weather.opacity));
        paint.setAlpha(alpha);
        float drift = (float) Math.sin(seconds * .34);
        if ("hot".equals(weather.thermal)) drawGlow(canvas, WARM_GLOW, width * .24f, 0, width * .67f, height * .6f);
        if ("cold".equals(weather.thermal)) drawGlow(canvas, COOL_GLOW, width * .76f, 0, width * .67f, height * .6f);

        switch (weather.kind) {
            case "sun":
                drawSun(canvas, width, height, seconds, drift, alpha);
                break;
            case "cloud":
                drawGlow(canvas, dark ? CLOUD_SHADE : COOL_GLOW, width * (.24f + drift * .12f), height * .12f, width * .78f, height * .32f);
                drawGlow(canvas, COOL_GLOW, width * (.82f - drift * .085f), height * .28f, width * .66f, height * .26f);
                drawGlow(canvas, dark ? CLOUD_SHADE : COOL_GLOW, width * (.52f + drift * .06f), height * .05f, width * .58f, height * .22f);
                break;
            case "fog":
                drawFog(canvas, width, height, seconds, drift, alpha);
                break;
            case "rain":
            case "storm":
                boolean storm = "storm".equals(weather.kind);
                drawRainAtmosphere(canvas, width, height, storm, dark, seconds, drift, alpha);
                break;
            case "snow":
                drawGlow(canvas, COOL_GLOW, width * .65f, height * .03f, width * .72f, height * .64f);
                drawSnow(canvas, width, height, seconds, alpha);
                break;
            default:
                break;
        }
        paint.setShader(null);
        paint.setAlpha(255);
        paint.setStyle(Paint.Style.FILL);
    }

    private void drawSun(Canvas canvas, int width, int height, float seconds, float drift, int alpha) {
        float sunX = width * (.86f + drift * .045f);
        float sunY = height * .07f;
        paint.setAlpha(alpha);
        drawGlow(canvas, SUN_CORE, sunX, sunY, width * .62f, height * .58f);
        // Subtle cinematic bokeh lens-flare rings drifting along the diagonal sun axis
        float axisX = width * .42f - sunX;
        float axisY = height * .56f - sunY;
        float shimmer = .82f + .18f * (float) Math.sin(seconds * .9f);
        paint.setAlpha(Math.round(alpha * .52f * shimmer));
        drawGlow(canvas, SUN_FLARE, sunX + axisX * .36f, sunY + axisY * .36f, 24 * density, 24 * density);
        paint.setAlpha(Math.round(alpha * .38f * shimmer));
        drawGlow(canvas, SUN_FLARE, sunX + axisX * .64f, sunY + axisY * .64f, 40 * density, 40 * density);
        paint.setAlpha(Math.round(alpha * .28f * shimmer));
        drawGlow(canvas, SUN_FLARE, sunX + axisX * .88f, sunY + axisY * .88f, 16 * density, 16 * density);
    }

    private void drawFog(Canvas canvas, int width, int height, float seconds, float drift, int alpha) {
        float slowDrift = (float) Math.sin(seconds * .19f + 1.1f);
        paint.setAlpha(Math.round(alpha * .92f));
        drawGlow(canvas, FOG_GLOW, width * (.18f + drift * .14f), height * .26f, width * .82f, height * .32f);
        paint.setAlpha(Math.round(alpha * .82f));
        drawGlow(canvas, FOG_GLOW, width * (.86f - slowDrift * .13f), height * .56f, width * .86f, height * .34f);
        paint.setAlpha(Math.round(alpha * .68f));
        drawGlow(canvas, FOG_GLOW, width * (.46f + slowDrift * .10f), height * .82f, width * .90f, height * .30f);
    }

    private void drawRainAtmosphere(Canvas canvas, int width, int height, boolean storm, boolean dark,
            float seconds, float drift, int alpha) {
        int saved = canvas.save();
        canvas.scale(width, height);
        paint.setShader(storm ? STORM_WASH : RAIN_WASH);
        paint.setAlpha(alpha);
        canvas.drawRect(0, 0, 1, 1, paint);
        canvas.restoreToCount(saved);

        drawGlow(canvas, dark || storm ? CLOUD_SHADE : COOL_GLOW,
                width * (.62f - drift * .10f), height * .28f, width * .80f, height * .28f);

        // Subtle distant sheet-lightning pulse during storms (gentle, never harsh)
        if (storm && seconds > 0) {
            float cycle = seconds % 6.4f;
            float flash = 0f;
            if (cycle > 4.6f && cycle < 4.92f) {
                float p = (cycle - 4.6f) / .32f;
                flash = (float) Math.sin(p * Math.PI);
            } else if (cycle > 5.02f && cycle < 5.20f) {
                float p = (cycle - 5.02f) / .18f;
                flash = .55f * (float) Math.sin(p * Math.PI);
            }
            if (flash > .01f) {
                paint.setShader(null);
                paint.setColor(0xffdcecff);
                paint.setAlpha(Math.round(alpha * flash * .18f));
                canvas.drawRect(0, 0, width, height * .52f, paint);
            }
        }

        // Layer 1: Multi-depth parallax falling rain streaks
        drawRainStreaks(canvas, width, height, storm, dark, seconds, alpha);
        // Layer 2: Camera-lens clinging condensation droplets + gravity rolling drops with wet trails
        drawLensClingingDrops(canvas, width, height, storm, dark, seconds, alpha);
        drawLensRollingDrops(canvas, width, height, storm, dark, seconds, alpha);
        // Layer 3: Direct glass-impact water splashes & expanding refractive rings
        if (seconds > 0) {
            drawLensSplashes(canvas, width, height, storm, dark, seconds, alpha);
        }
    }

    private void drawGlow(Canvas canvas, Shader shader, float x, float y, float width, float height) {
        int saved = canvas.save();
        canvas.translate(x, y);
        canvas.scale(width, height);
        paint.setShader(shader);
        canvas.drawCircle(0, 0, 1, paint);
        canvas.restoreToCount(saved);
    }

    private void drawSnow(Canvas canvas, int width, int height, float seconds, int alpha) {
        // Near-lens soft bokeh snow discs drifting slowly near edges
        paint.setShader(SNOW_BOKEH);
        for (int i = 0; i < 7; i++) {
            float phase = ((i * 29 % 97) / 97f + seconds * (.055f + (i % 3) * .014f)) % 1f;
            float y = phase * (height + 56 * density) - 28 * density;
            float baseX = (i % 2 == 0)
                    ? width * (.04f + (i * 7 % 20) * .01f)
                    : width * (.76f + (i * 11 % 20) * .01f);
            float x = baseX + (float) Math.sin(seconds * .45f + i * 1.7f) * 14 * density;
            float r = (10f + (i % 3) * 5f) * density;
            paint.setAlpha(Math.round(alpha * .78f));
            int saved = canvas.save();
            canvas.translate(x, y);
            canvas.scale(r, r);
            canvas.drawCircle(0, 0, 1f, paint);
            canvas.restoreToCount(saved);
        }

        // Mid & far crisp drifting snowflakes
        paint.setShader(FLAKE);
        for (int i = 0; i < 30; i++) {
            float depth = .55f + (i % 4) * .24f;
            float startY = (i * 47 % 101) / 101f;
            float falling = (startY + seconds * .105f * depth) % 1f;
            float y = falling * (height + 40 * density) - 26 * density;
            float x = (i * 37 % 101) / 101f * (width + 24 * density) - 12 * density;
            x += ((float) Math.sin(seconds * .72f + i) * 8f + (float) Math.cos(seconds * .31f + i * 2.1f) * 4f) * density;
            float scale = 2.8f * density * depth;
            paint.setAlpha(Math.round(alpha * (.62f + .32f * (depth / 1.3f))));
            int saved = canvas.save();
            canvas.translate(x, y);
            canvas.scale(scale, scale);
            canvas.drawCircle(0, 0, .95f, paint);
            canvas.restoreToCount(saved);
        }
    }

    private void drawRainStreaks(Canvas canvas, int width, int height, boolean storm, boolean dark, float seconds, int alpha) {
        float reach = width * (storm ? .22f : .13f);
        int count = storm ? 40 : 28;
        Shader streak = dark ? RAIN_DARK : RAIN_LIGHT;
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        for (int i = 0; i < count; i++) {
            int plane = i % 3; // 0 = far mist, 1 = mid crisp, 2 = near fast
            float depth = plane == 0 ? .55f : plane == 1 ? .90f : 1.32f;
            float speed = (storm ? .96f : .68f) * (.75f + plane * .26f);
            float phase = ((i * 47 % 101) / 101f + seconds * speed) % 1f;
            float landingX = width * ((i * 37 + 13) % 101) / 101f;
            float landingY = height * (.46f + (i * 19 % 52) * .01f);
            if (phase < .80f) {
                float fall = phase / .80f;
                float length = (storm ? 21f : 15f) * density * depth;
                float x = landingX + (1f - fall) * reach;
                float y = -length + (landingY + length) * fall;
                paint.setAlpha(Math.round(alpha * (plane == 0 ? .36f : plane == 1 ? .68f : .84f)));
                paint.setShader(streak);
                int saved = canvas.save();
                canvas.translate(x, y - length);
                canvas.scale(length, length);
                paint.setStrokeWidth(plane == 2 ? .078f : .054f);
                canvas.drawLine(storm ? .32f : .20f, 0, 0, 1, paint);
                canvas.restoreToCount(saved);
            } else if (seconds > 0 && plane == 1 && i % 2 == 0) {
                drawGroundRipple(canvas, landingX, landingY, (phase - .80f) / .20f, depth, dark, alpha);
            }
        }
        paint.setStyle(Paint.Style.FILL);
    }

    /** Delicate clinging condensation beads mostly framing the upper and side lens glass. */
    private void drawLensClingingDrops(Canvas canvas, int width, int height, boolean storm, boolean dark,
            float seconds, int alpha) {
        int count = storm ? 20 : 14;
        for (int i = 0; i < count; i++) {
            float period = 7.5f + (i % 5) * 1.9f;
            float phase = (((i * 23) % 89) / 89f + seconds / period) % 1f;
            float env = smoothEnvelope(phase, .12f, .84f);
            if (env <= .02f) continue;

            // Bias placement toward edges and top band so map center stays clear and readable
            float nx = ((i * 41 + 17) % 100) / 100f;
            float ny = ((i * 29 + 7) % 100) / 100f;
            if (nx > .24f && nx < .76f && ny > .24f && ny < .76f) {
                nx = (i % 2 == 0) ? (nx * .30f) : (1f - (1f - nx) * .30f);
            }
            float x = width * (.04f + nx * .92f);
            float y = height * (.05f + ny * .86f);
            float baseRadius = (2.2f + (i % 4) * 1.15f) * density;
            float radius = baseRadius * (.65f + .35f * env);
            drawGlassDroplet(canvas, x, y, radius, 1.06f, dark, Math.round(alpha * env * .76f));
        }
    }

    /** Gravity-driven water droplets swelling on the camera lens and sliding down with organic wobble + wet wake. */
    private void drawLensRollingDrops(Canvas canvas, int width, int height, boolean storm, boolean dark,
            float seconds, int alpha) {
        int count = storm ? 11 : 7;
        for (int i = 0; i < count; i++) {
            float period = (storm ? 5.2f : 6.8f) + (i % 4) * 1.45f;
            float phase = (((i * 31 + 11) % 97) / 97f + seconds / period) % 1f;
            // Start across top/sides, biased slightly away from dead center
            float lane = ((i * 37 + 9) % 100) / 100f;
            if (lane > .32f && lane < .68f && i % 3 != 0) {
                lane = (i % 2 == 0) ? (lane * .46f) : (.54f + lane * .42f);
            }
            float startX = width * (.06f + lane * .88f);
            float startY = height * (.04f + ((i * 17) % 26) * .01f);
            float travel = height * (.52f + ((i * 13) % 34) * .01f);
            float maxRadius = (4.2f + (i % 3) * 1.65f) * density;

            float swell = Math.min(1f, phase / .20f);
            float fadeOut = phase > .86f ? Math.max(0f, (1f - phase) / .14f) : 1f;
            float slideT = phase <= .20f ? 0f : Math.min(1f, (phase - .20f) / .76f);

            // Organic stick-slip gravity curve: slight hesitation steps + acceleration
            float smoothFall = slideT * slideT * (1.35f - .35f * slideT);
            float stickSlip = (float) Math.sin(slideT * Math.PI * (3f + (i % 2))) * .026f * slideT * (1f - slideT);
            float progress = Math.max(0f, Math.min(1f, smoothFall + stickSlip));
            float curY = startY + travel * progress;
            float wobbleAmp = (4.5f + (i % 3) * 2.5f) * density;
            float curX = startX + (float) Math.sin(progress * 7.2f + i * 2.3f) * wobbleAmp;

            int dropAlpha = Math.round(alpha * fadeOut * (.48f + .44f * swell));
            if (dropAlpha <= 4) continue;

            // Draw wet slip trail & micro-beads behind the sliding droplet
            if (progress > .02f) {
                float trailSpan = Math.min(curY - startY, height * .26f);
                float trailTopY = curY - trailSpan;
                int saved = canvas.save();
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeCap(Paint.Cap.ROUND);
                paint.setStrokeWidth(maxRadius * .46f);
                paint.setAlpha(Math.round(dropAlpha * .42f));
                canvas.translate(0, trailTopY);
                canvas.scale(1f, Math.max(1f, trailSpan));
                paint.setShader(dark ? LENS_TRAIL_DARK : LENS_TRAIL_LIGHT);
                dropPath.rewind();
                int segs = 6;
                for (int s = 0; s <= segs; s++) {
                    float f = s / (float) segs;
                    float py = trailTopY + trailSpan * f;
                    float pProg = Math.max(0f, (py - startY) / Math.max(1f, travel));
                    float px = startX + (float) Math.sin(pProg * 7.2f + i * 2.3f) * wobbleAmp;
                    if (s == 0) dropPath.moveTo(px, f);
                    else dropPath.lineTo(px, f);
                }
                canvas.drawPath(dropPath, paint);
                canvas.restoreToCount(saved);
                paint.setStyle(Paint.Style.FILL);
                paint.setShader(null);

                // Tiny residual micro-beads left along the wet track
                for (int b = 1; b <= 4; b++) {
                    float back = b * .21f;
                    float bY = curY - trailSpan * back;
                    if (bY < startY) continue;
                    float bProg = (bY - startY) / Math.max(1f, travel);
                    float bX = startX + (float) Math.sin(bProg * 7.2f + i * 2.3f) * wobbleAmp;
                    float bR = maxRadius * (.26f - b * .035f);
                    int bAlpha = Math.round(dropAlpha * (1f - back) * .68f);
                    if (bR > .7f * density && bAlpha > 6) {
                        drawGlassDroplet(canvas, bX, bY, bR, 1.05f, dark, bAlpha);
                    }
                }
            }

            // Elongate teardrop gently when sliding quickly
            float velocityBoost = slideT > 0f && slideT < 1f ? (.18f + .36f * slideT) : 0f;
            float radius = maxRadius * (.46f + .54f * swell);
            drawGlassDroplet(canvas, curX, curY, radius, 1.12f + velocityBoost, dark, dropAlpha);
        }
    }

    /** Direct screen-impact raindrop splashes: expanding glass impact ring + ballistic micro-beads. */
    private void drawLensSplashes(Canvas canvas, int width, int height, boolean storm, boolean dark,
            float seconds, int alpha) {
        int count = storm ? 14 : 9;
        for (int i = 0; i < count; i++) {
            float period = (storm ? 1.55f : 2.25f) + (i % 4) * .42f;
            float raw = (((i * 53 + 17) % 101) / 101f + seconds / period);
            int cycleIndex = (int) Math.floor(raw);
            float phase = raw - cycleIndex;
            if (phase > .52f) continue; // Splash active for first half of cycle, then quiet pause
            float t = phase / .52f;
            float easeOut = 1f - (1f - t) * (1f - t);
            float fade = 1f - t;

            // Vary splash coordinates deterministically per cycle so splashes dance naturally across the lens
            int hash = (i * 73 + cycleIndex * 131) & 0x7fffffff;
            float nx = (hash % 92 + 4) / 100f;
            float ny = (((hash / 97) % 82) + 8) / 100f;
            float cx = width * nx;
            float cy = height * ny;
            float scale = (.85f + (i % 3) * .28f) * density;

            // 1. Expanding translucent refractive water ring on glass
            float ringR = (2.5f + 13.5f * easeOut) * scale;
            paint.setShader(null);
            paint.setStyle(Paint.Style.STROKE);
            paint.setColor(dark ? 0xffe4f4ff : 0xffffffff);
            paint.setStrokeWidth((1.5f - .85f * t) * density);
            paint.setAlpha(Math.round(alpha * fade * .66f));
            canvas.drawCircle(cx, cy, ringR, paint);

            // Subtle inner dark refractive shadow ring
            paint.setColor(dark ? 0xff16293a : 0xff5a8096);
            paint.setStrokeWidth(.8f * density);
            paint.setAlpha(Math.round(alpha * fade * .32f));
            canvas.drawCircle(cx, cy + .8f * density, ringR * .92f, paint);

            // 2. Central momentary impact bead that flattens and clears
            if (t < .35f) {
                float coreFade = 1f - t / .35f;
                drawGlassDroplet(canvas, cx, cy, (3.2f - 1.2f * t) * scale, 1.0f, dark,
                        Math.round(alpha * coreFade * .75f));
            }

            // 3. 7 ballistic micro-droplets bursting radially outward with gravity arc
            paint.setStyle(Paint.Style.FILL);
            int beads = storm ? 8 : 6;
            for (int k = 0; k < beads; k++) {
                float angle = (float) (k * (Math.PI * 2.0 / beads) + ((hash + k * 19) % 10) * .065);
                float speedDist = (7f + ((hash + k * 29) % 11) * 1.45f) * scale;
                float dist = speedDist * easeOut;
                float bx = cx + (float) Math.cos(angle) * dist;
                float by = cy + (float) Math.sin(angle) * dist + 5.5f * scale * t * t;
                float beadR = (1.35f - .55f * t) * scale * (k % 2 == 0 ? 1f : .72f);

                // Subtle contact shadow + bright glint bead
                paint.setColor(dark ? 0xff1b3347 : 0xff547a91);
                paint.setAlpha(Math.round(alpha * fade * .40f));
                canvas.drawCircle(bx, by + .7f * density, beadR * 1.05f, paint);

                paint.setColor(dark ? 0xffeef8ff : 0xffffffff);
                paint.setAlpha(Math.round(alpha * fade * .86f));
                canvas.drawCircle(bx - .25f * beadR, by - .25f * beadR, beadR * .82f, paint);
            }
        }
    }

    /** Renders a single realistic glass-refracted lens water droplet with contact shadow, caustic fill, rim, and specular glint. */
    private void drawGlassDroplet(Canvas canvas, float x, float y, float radius, float elongation,
            boolean dark, int dropAlpha) {
        if (radius < .5f || dropAlpha <= 3) return;
        float rx = radius;
        float ry = radius * elongation;

        // 1. Soft dark contact shadow directly underneath the meniscus
        paint.setShader(null);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(dark ? 0xff09141f : 0xff3b5d73);
        paint.setAlpha(Math.round(dropAlpha * .34f));
        oval.set(x - rx * .92f, y - ry * .70f + .42f * ry, x + rx * .92f, y + ry * 1.04f + .26f * ry);
        canvas.drawOval(oval, paint);

        // 2. Refractive translucent water dome (teardrop-tapered when elongated)
        int saved = canvas.save();
        canvas.translate(x, y);
        canvas.scale(rx, ry);
        paint.setShader(dark ? LENS_DROP_DARK : LENS_DROP_LIGHT);
        paint.setAlpha(dropAlpha);
        if (elongation > 1.16f) {
            dropPath.rewind();
            dropPath.moveTo(0f, -1.08f);
            dropPath.cubicTo(.58f, -.52f, 1.02f, .05f, 1.0f, .42f);
            dropPath.cubicTo(.98f, .86f, .54f, 1.02f, 0f, 1.02f);
            dropPath.cubicTo(-.54f, 1.02f, -.98f, .86f, -1.0f, .42f);
            dropPath.cubicTo(-1.02f, .05f, -.58f, -.52f, 0f, -1.08f);
            dropPath.close();
            canvas.drawPath(dropPath, paint);
        } else {
            canvas.drawCircle(0f, 0f, 1f, paint);
        }
        canvas.restoreToCount(saved);

        // 3. Delicate glass meniscus rim highlight
        paint.setShader(null);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(.65f * density);
        paint.setColor(dark ? 0xffd8eefc : 0xffffffff);
        paint.setAlpha(Math.round(dropAlpha * .54f));
        oval.set(x - rx * .94f, y - ry * .94f, x + rx * .94f, y + ry * .94f);
        canvas.drawOval(oval, paint);

        // 4. Crisp upper-left specular catchlight + tiny lower-right internal caustic dot
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xffffffff);
        paint.setAlpha(Math.round(dropAlpha * .90f));
        canvas.drawCircle(x - rx * .32f, y - ry * .30f, Math.max(.85f * density, rx * .25f), paint);
        paint.setAlpha(Math.round(dropAlpha * .46f));
        canvas.drawCircle(x + rx * .28f, y + ry * .42f, Math.max(.55f * density, rx * .15f), paint);
    }

    private void drawGroundRipple(Canvas canvas, float x, float y, float time, float depth, boolean dark, int alpha) {
        float fade = 1f - time;
        float size = depth * density;
        float radius = (2.2f + 6.5f * time) * size;
        paint.setShader(null);
        paint.setColor(dark ? 0xffe0f1ff : 0xff5a8198);
        paint.setAlpha(Math.round(alpha * fade * .42f));
        paint.setStrokeWidth(.6f * density);
        paint.setStyle(Paint.Style.STROKE);
        canvas.drawOval(x - radius, y - radius * .26f, x + radius, y + radius * .26f, paint);
        paint.setStyle(Paint.Style.FILL);
    }

    private static float smoothEnvelope(float phase, float fadeInEnd, float fadeOutStart) {
        if (phase < fadeInEnd) return phase / fadeInEnd;
        if (phase > fadeOutStart) return Math.max(0f, (1f - phase) / (1f - fadeOutStart));
        return 1f;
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
