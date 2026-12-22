package cn.shiguang.album;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.SystemClock;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.HapticFeedbackConstants;
import android.view.View;

/**
 * Tactile haptic feedback engine tuned for modern Android X-axis linear motors (including Xiaomi HyperOS).
 * Uses direct amplitude-shaped VibrationEffect waveforms with USAGE_MEDIA/USAGE_GAME so HyperOS never
 * silently suppresses WebView-originated haptics or quantizes low-scale Composition primitives to zero.
 */
final class HapticFeedback {
    static final class TrailPlan {
        final long[] timings;
        final int[] amplitudes;
        final int pulseCount;
        final int cadenceMs;
        final boolean transfer;
        final boolean snappy;

        TrailPlan(long[] timings, int[] amplitudes, int pulseCount, int cadenceMs, boolean transfer, boolean snappy) {
            this.timings = timings;
            this.amplitudes = amplitudes;
            this.pulseCount = pulseCount;
            this.cadenceMs = cadenceMs;
            this.transfer = transfer;
            this.snappy = snappy;
        }
    }

    private final SharedPreferences prefs;
    private final Vibrator vibrator;
    private final boolean hasVibrator;
    private final boolean hasAmplitude;
    private View hostView;

    private volatile boolean cardsEnabled;
    private volatile boolean trailEnabled;
    private long lastCardCueAt;
    private String lastCardCue = "";

    HapticFeedback(Context context) {
        this.prefs = context.getSharedPreferences("shiguang-haptics", Context.MODE_PRIVATE);
        this.cardsEnabled = prefs.getBoolean("cards", true);
        this.trailEnabled = prefs.getBoolean("trail", true);
        Vibrator v = null;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                VibratorManager vm = (VibratorManager) context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) v = vm.getDefaultVibrator();
            } else {
                @SuppressWarnings("deprecation")
                Vibrator legacy = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
                v = legacy;
            }
        } catch (RuntimeException ignored) { }
        this.vibrator = v;
        this.hasVibrator = v != null && v.hasVibrator();
        this.hasAmplitude = hasVibrator && v.hasAmplitudeControl();
    }

    void attachView(View view) {
        this.hostView = view;
    }

    void setCardsEnabled(boolean enabled) {
        this.cardsEnabled = enabled;
        prefs.edit().putBoolean("cards", enabled).apply();
    }

    void setTrailEnabled(boolean enabled) {
        this.trailEnabled = enabled;
        prefs.edit().putBoolean("trail", enabled).apply();
        if (!enabled) cancelTrail();
    }

    boolean isCardsEnabled() { return cardsEnabled; }
    boolean isTrailEnabled() { return trailEnabled; }

    void playCardCue(String cue) {
        if (!cardsEnabled || cue == null || cue.isEmpty()) return;
        long now = SystemClock.uptimeMillis();
        if (cue.equals(lastCardCue) && now - lastCardCueAt < 35L) return;
        lastCardCue = cue;
        lastCardCueAt = now;

        switch (cue) {
            case "card-swipe":
                playOneShot(22, 178);
                break;
            case "pull-threshold":
                playOneShot(26, 198);
                break;
            case "card-refresh":
                playWaveform(
                        new long[] { 0, 18, 42, 22, 42, 30 },
                        new int[] { 0, 150, 0, 198, 0, 245 });
                break;
            case "pinch-threshold":
                playOneShot(26, 202);
                break;
            case "pinch-open":
                playWaveform(
                        new long[] { 0, 22, 34, 32 },
                        new int[] { 0, 168, 0, 242 });
                break;
            default:
                break;
        }
    }

    /**
     * Plays a trail movement haptic tightly synchronized to path distance, actual animation duration, and leg kind.
     * Deliberately avoids calling cancel() immediately prior to vibrate() to prevent HyperOS async-cancel races;
     * Android Vibrator.vibrate() atomically replaces any ongoing waveform.
     */
    void playTrailMove(double distanceMeters, int durationMs, String kind) {
        if (!trailEnabled) return;
        TrailPlan plan = buildTrailPlan(distanceMeters, durationMs, kind);
        if (plan == null) return;
        playWaveform(plan.timings, plan.amplitudes);
    }

    void cancelTrail() {
        if (!hasVibrator) return;
        try {
            vibrator.cancel();
        } catch (RuntimeException ignored) { }
    }

    /** Pure deterministic planner mapping (distanceMeters, durationMs, kind) -> tangible, synchronized tactile envelope. */
    static TrailPlan buildTrailPlan(double distanceMeters, int durationMs, String kind) {
        double dist = Double.isFinite(distanceMeters) && distanceMeters > 0 ? distanceMeters : 0.0;
        int dur = Math.max(0, Math.min(6000, durationMs));
        boolean transfer = "transfer".equals(kind) || dist >= 5_000.0;

        // Micro / stationary step: single crisp shutter click
        if (dist < 15.0 && !transfer) {
            return new TrailPlan(new long[] { 0, 20 }, new int[] { 0, 156 }, 1, 0, false, true);
        }

        // Cross-city or long jump (>= 5km): smooth expansive rising glide proportional to log10(km) + solid touchdown
        if (transfer) {
            double km = Math.max(1.0, dist / 1000.0);
            int targetMs = (int) Math.round(220.0 + Math.min(360.0, Math.log10(km + 1.0) * 155.0));
            if (dur > 0) targetMs = Math.min(targetMs, Math.max(180, dur - 35));
            int glideTicks = Math.max(3, Math.min(7, targetMs / 68));
            int onMs = 24;
            int gap = Math.max(34, (targetMs - glideTicks * onMs) / glideTicks);
            long[] timings = new long[(glideTicks + 1) * 2];
            int[] amps = new int[(glideTicks + 1) * 2];
            for (int i = 0; i < glideTicks; i++) {
                float frac = glideTicks <= 1 ? 0.5f : i / (float) (glideTicks - 1);
                float env = (float) Math.sin(Math.PI * (0.15 + 0.70 * frac));
                timings[i * 2] = i == 0 ? 0 : gap;
                timings[i * 2 + 1] = onMs;
                amps[i * 2] = 0;
                amps[i * 2 + 1] = Math.round(142 + 76 * env);
            }
            int last = glideTicks * 2;
            timings[last] = Math.max(32, gap - 6);
            timings[last + 1] = 34;
            amps[last] = 0;
            amps[last + 1] = 248;
            return new TrailPlan(timings, amps, glideTicks + 1, gap, true, false);
        }

        // Short snappy hop (< 350m or fast duration <= 340ms): brisk, crisp double-tap
        if (dist < 350.0 || (dur > 0 && dur <= 340)) {
            int gap = dur > 0 ? Math.max(28, Math.min(56, dur / 4)) : 36;
            return new TrailPlan(
                    new long[] { 0, 20, gap, 28 },
                    new int[] { 0, 176, 0, 238 },
                    2, gap, false, true);
        }

        // Walking / driving road segment (350m .. 5000m): rhythmic tactile detents synced tightly to animation duration
        double distRatio = Math.min(1.0, (dist - 350.0) / 4650.0);
        int effectiveMs = dur > 0
                ? Math.min(Math.max(200, dur - 40), 1650)
                : (int) Math.round(260.0 + distRatio * 580.0);
        // Shorter paths beat brisker (58ms); longer paths glide smoothly (84ms)
        int cadence = (int) Math.round(58.0 + distRatio * 26.0);
        int rollingSteps = Math.max(2, Math.min(12, effectiveMs / cadence));
        int onMs = 20;
        int offMs = Math.max(36, (effectiveMs - (rollingSteps + 1) * onMs) / rollingSteps);

        long[] timings = new long[(rollingSteps + 1) * 2];
        int[] amps = new int[(rollingSteps + 1) * 2];
        for (int i = 0; i < rollingSteps; i++) {
            float frac = rollingSteps <= 1 ? 0.5f : i / (float) (rollingSteps - 1);
            float bell = (float) Math.sin(Math.PI * (0.18 + 0.64 * frac));
            timings[i * 2] = i == 0 ? 0 : offMs;
            timings[i * 2 + 1] = onMs;
            amps[i * 2] = 0;
            amps[i * 2 + 1] = Math.round(138 + 68 * bell);
        }
        int endIdx = rollingSteps * 2;
        timings[endIdx] = Math.max(32, offMs - 6);
        timings[endIdx + 1] = 30;
        amps[endIdx] = 0;
        amps[endIdx + 1] = 242;
        return new TrailPlan(timings, amps, rollingSteps + 1, offMs, false, false);
    }

    private void playOneShot(long ms, int amp) {
        if (!hasVibrator) {
            fallbackViewTick();
            return;
        }
        int a = hasAmplitude ? Math.max(1, Math.min(255, amp)) : VibrationEffect.DEFAULT_AMPLITUDE;
        vibrate(VibrationEffect.createOneShot(ms, a));
    }

    private void playWaveform(long[] timings, int[] amplitudes) {
        if (!hasVibrator) {
            fallbackViewTick();
            return;
        }
        if (timings == null || timings.length < 2) return;
        if (hasAmplitude && amplitudes != null && amplitudes.length == timings.length) {
            vibrate(VibrationEffect.createWaveform(timings, amplitudes, -1));
        } else {
            vibrate(VibrationEffect.createWaveform(timings, -1));
        }
    }

    private void fallbackViewTick() {
        View view = hostView;
        if (view != null) {
            try {
                view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK,
                        HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING);
            } catch (RuntimeException ignored) { }
        }
    }

    private void vibrate(VibrationEffect effect) {
        if (!hasVibrator || effect == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                // USAGE_MEDIA is respected by Xiaomi HyperOS even when system touch-haptics are muted or low,
                // and avoids silent drops when triggered from WebView gestures.
                VibrationAttributes attrs = new VibrationAttributes.Builder()
                        .setUsage(VibrationAttributes.USAGE_MEDIA)
                        .build();
                vibrator.vibrate(effect, attrs);
            } else {
                @SuppressWarnings("deprecation")
                AudioAttributes audioAttrs = new AudioAttributes.Builder()
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .setUsage(AudioAttributes.USAGE_GAME)
                        .build();
                @SuppressWarnings("deprecation")
                Vibrator target = vibrator;
                target.vibrate(effect, audioAttrs);
            }
        } catch (RuntimeException ignored) {
            fallbackViewTick();
        }
    }
}
