package cn.shiguang.album;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;

/**
 * Tactile haptic feedback engine for card deck gestures and distance/duration-synchronized trail motion.
 * Prefers Android 11+ linear-actuator VibrationEffect.Composition primitives with smooth amplitude-shaped
 * waveform fallbacks on API 29-30.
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
    private final boolean hasPrimitives;
    private final boolean hasLowTick;
    private final boolean hasQuickRise;
    private final boolean hasThud;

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
        boolean prim = false;
        boolean low = false;
        boolean rise = false;
        boolean thud = false;
        if (hasVibrator && Build.VERSION.SDK_INT >= 30) {
            try {
                prim = v.areAllPrimitivesSupported(
                        VibrationEffect.Composition.PRIMITIVE_TICK,
                        VibrationEffect.Composition.PRIMITIVE_CLICK);
                if (Build.VERSION.SDK_INT >= 31) {
                    low = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_LOW_TICK);
                    rise = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_QUICK_RISE);
                    thud = v.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_THUD);
                }
            } catch (RuntimeException ignored) { }
        }
        this.hasPrimitives = prim;
        this.hasLowTick = low;
        this.hasQuickRise = rise;
        this.hasThud = thud;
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
        if (!hasVibrator || !cardsEnabled || cue == null || cue.isEmpty()) return;
        long now = SystemClock.uptimeMillis();
        if (cue.equals(lastCardCue) && now - lastCardCueAt < 35L) return;
        lastCardCue = cue;
        lastCardCueAt = now;

        switch (cue) {
            case "card-swipe":
                if (hasPrimitives && Build.VERSION.SDK_INT >= 30) {
                    vibrate(VibrationEffect.startComposition()
                            .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.40f)
                            .compose());
                } else {
                    playOneShot(10, 68);
                }
                break;
            case "pull-threshold":
                if (hasPrimitives && Build.VERSION.SDK_INT >= 30) {
                    int prim = hasLowTick && Build.VERSION.SDK_INT >= 31
                            ? VibrationEffect.Composition.PRIMITIVE_LOW_TICK
                            : VibrationEffect.Composition.PRIMITIVE_TICK;
                    vibrate(VibrationEffect.startComposition()
                            .addPrimitive(prim, 0.50f)
                            .compose());
                } else {
                    playOneShot(12, 84);
                }
                break;
            case "card-refresh":
                if (hasPrimitives && Build.VERSION.SDK_INT >= 30) {
                    vibrate(VibrationEffect.startComposition()
                            .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.34f, 0)
                            .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.50f, 36)
                            .addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 0.66f, 36)
                            .compose());
                } else {
                    playWaveform(new long[] { 0, 9, 34, 11, 34, 15 }, new int[] { 0, 58, 0, 88, 0, 126 });
                }
                break;
            case "pinch-threshold":
                if (hasPrimitives && Build.VERSION.SDK_INT >= 30) {
                    int prim = hasLowTick && Build.VERSION.SDK_INT >= 31
                            ? VibrationEffect.Composition.PRIMITIVE_LOW_TICK
                            : VibrationEffect.Composition.PRIMITIVE_TICK;
                    vibrate(VibrationEffect.startComposition()
                            .addPrimitive(prim, 0.52f)
                            .compose());
                } else {
                    playOneShot(12, 88);
                }
                break;
            case "pinch-open":
                if (hasPrimitives && Build.VERSION.SDK_INT >= 30) {
                    VibrationEffect.Composition comp = VibrationEffect.startComposition();
                    if (hasQuickRise && Build.VERSION.SDK_INT >= 31) {
                        comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_QUICK_RISE, 0.46f, 0);
                        comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 0.62f, 18);
                    } else {
                        comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.44f, 0);
                        comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 0.64f, 28);
                    }
                    vibrate(comp.compose());
                } else {
                    playWaveform(new long[] { 0, 13, 22, 18 }, new int[] { 0, 68, 0, 120 });
                }
                break;
            default:
                break;
        }
    }

    /**
     * Plays a trail movement haptic tightly synchronized to path distance, actual animation duration, and leg kind.
     * Long paths feel smoothly extended and expansive; short hops feel crisp and snappy; cancels cleanly on pause/seek.
     */
    void playTrailMove(double distanceMeters, int durationMs, String kind) {
        if (!hasVibrator || !trailEnabled) return;
        cancelTrail();
        TrailPlan plan = buildTrailPlan(distanceMeters, durationMs, kind);
        if (plan == null) return;

        if (hasPrimitives && Build.VERSION.SDK_INT >= 30) {
            VibrationEffect effect = buildPrimitiveTrailEffect(plan);
            if (effect != null) {
                vibrate(effect);
                return;
            }
        }
        playWaveform(plan.timings, plan.amplitudes);
    }

    void cancelTrail() {
        if (!hasVibrator) return;
        try {
            vibrator.cancel();
        } catch (RuntimeException ignored) { }
    }

    /** Pure deterministic planner mapping (distanceMeters, durationMs, kind) -> synchronized tactile envelope. */
    static TrailPlan buildTrailPlan(double distanceMeters, int durationMs, String kind) {
        double dist = Double.isFinite(distanceMeters) && distanceMeters > 0 ? distanceMeters : 0.0;
        int dur = Math.max(0, Math.min(6000, durationMs));
        boolean transfer = "transfer".equals(kind) || dist >= 5_000.0;

        // Micro / stationary step: single crisp shutter tick
        if (dist < 15.0 && !transfer) {
            return new TrailPlan(new long[] { 0, 10 }, new int[] { 0, 56 }, 1, 0, false, true);
        }

        // Cross-city or long jump (>= 5km): smooth rising glide proportional to log10(km), ending in soft landing thud
        if (transfer) {
            double km = Math.max(1.0, dist / 1000.0);
            int targetMs = (int) Math.round(180.0 + Math.min(340.0, Math.log10(km + 1.0) * 145.0));
            if (dur > 0) targetMs = Math.min(targetMs, Math.max(150, dur - 40));
            int glideTicks = Math.max(3, Math.min(7, targetMs / 68));
            int gap = Math.max(44, (targetMs - glideTicks * 14) / glideTicks);
            long[] timings = new long[(glideTicks + 1) * 2];
            int[] amps = new int[(glideTicks + 1) * 2];
            for (int i = 0; i < glideTicks; i++) {
                float frac = glideTicks <= 1 ? 0.5f : i / (float) (glideTicks - 1);
                float env = 0.45f + 0.55f * (float) Math.sin(Math.PI * (0.15 + 0.70 * frac));
                timings[i * 2] = i == 0 ? 0 : gap;
                timings[i * 2 + 1] = 14;
                amps[i * 2] = 0;
                amps[i * 2 + 1] = Math.round(46 + 44 * env);
            }
            // Crisp touchdown accent
            int last = glideTicks * 2;
            timings[last] = Math.max(36, gap - 10);
            timings[last + 1] = 18;
            amps[last] = 0;
            amps[last + 1] = 116;
            return new TrailPlan(timings, amps, glideTicks + 1, gap, true, false);
        }

        // Short snappy hop (< 350m or fast duration <= 340ms): crisp, urgent double-tap
        if (dist < 350.0 || (dur > 0 && dur <= 340)) {
            int gap = dur > 0 ? Math.max(24, Math.min(54, dur / 4)) : 32;
            return new TrailPlan(
                    new long[] { 0, 10, gap, 14 },
                    new int[] { 0, 74, 0, 108 },
                    2, gap, false, true);
        }

        // Walking / driving road segment (350m .. 5000m): silky rhythmic detents synced tightly to animation duration
        double distRatio = Math.min(1.0, (dist - 350.0) / 4650.0);
        int effectiveMs = dur > 0
                ? Math.min(Math.max(180, dur - 45), 1650)
                : (int) Math.round(240.0 + distRatio * 560.0);
        // Shorter segments beat slightly brisker (64ms); longer segments glide smoothly (92ms)
        int cadence = (int) Math.round(64.0 + distRatio * 28.0);
        int rollingSteps = Math.max(2, Math.min(12, effectiveMs / cadence));
        int onMs = 11;
        int offMs = Math.max(44, (effectiveMs - (rollingSteps + 1) * onMs) / rollingSteps);

        long[] timings = new long[(rollingSteps + 1) * 2];
        int[] amps = new int[(rollingSteps + 1) * 2];
        for (int i = 0; i < rollingSteps; i++) {
            float frac = rollingSteps <= 1 ? 0.5f : i / (float) (rollingSteps - 1);
            float bell = (float) Math.sin(Math.PI * (0.18 + 0.64 * frac));
            timings[i * 2] = i == 0 ? 0 : offMs;
            timings[i * 2 + 1] = onMs;
            amps[i * 2] = 0;
            amps[i * 2 + 1] = Math.round(42 + 38 * bell);
        }
        int endIdx = rollingSteps * 2;
        timings[endIdx] = Math.max(38, offMs - 8);
        timings[endIdx + 1] = 15;
        amps[endIdx] = 0;
        amps[endIdx + 1] = 108;
        return new TrailPlan(timings, amps, rollingSteps + 1, offMs, false, false);
    }

    private VibrationEffect buildPrimitiveTrailEffect(TrailPlan plan) {
        if (Build.VERSION.SDK_INT < 30) return null;
        try {
            VibrationEffect.Composition comp = VibrationEffect.startComposition();
            int lowTick = (hasLowTick && Build.VERSION.SDK_INT >= 31)
                    ? VibrationEffect.Composition.PRIMITIVE_LOW_TICK
                    : VibrationEffect.Composition.PRIMITIVE_TICK;
            int landing = (plan.transfer && hasThud && Build.VERSION.SDK_INT >= 31)
                    ? VibrationEffect.Composition.PRIMITIVE_THUD
                    : VibrationEffect.Composition.PRIMITIVE_CLICK;

            if (plan.pulseCount == 1) {
                comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.34f, 0);
                return comp.compose();
            }
            if (plan.snappy) {
                comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.44f, 0);
                comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 0.60f, Math.max(24, plan.cadenceMs));
                return comp.compose();
            }
            if (plan.transfer && hasQuickRise && Build.VERSION.SDK_INT >= 31) {
                comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_QUICK_RISE, 0.48f, 0);
                int midCount = Math.max(1, plan.pulseCount - 2);
                for (int i = 0; i < midCount; i++) {
                    float frac = midCount <= 1 ? 0.5f : i / (float) (midCount - 1);
                    float scale = 0.28f + 0.20f * (float) Math.sin(Math.PI * (0.2 + 0.6 * frac));
                    comp.addPrimitive(lowTick, scale, Math.max(38, plan.cadenceMs));
                }
                comp.addPrimitive(landing, 0.64f, Math.max(34, plan.cadenceMs - 8));
                return comp.compose();
            }
            int rolling = plan.pulseCount - 1;
            for (int i = 0; i < rolling; i++) {
                float frac = rolling <= 1 ? 0.5f : i / (float) (rolling - 1);
                float bell = (float) Math.sin(Math.PI * (0.18 + 0.64 * frac));
                float scale = 0.24f + 0.24f * bell;
                comp.addPrimitive(lowTick, scale, i == 0 ? 0 : Math.max(40, plan.cadenceMs));
            }
            comp.addPrimitive(landing, 0.58f, Math.max(34, plan.cadenceMs - 8));
            return comp.compose();
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private void playOneShot(long ms, int amp) {
        int a = hasAmplitude ? Math.max(1, Math.min(255, amp)) : VibrationEffect.DEFAULT_AMPLITUDE;
        vibrate(VibrationEffect.createOneShot(ms, a));
    }

    private void playWaveform(long[] timings, int[] amplitudes) {
        if (timings == null || timings.length < 2) return;
        if (hasAmplitude && amplitudes != null && amplitudes.length == timings.length) {
            vibrate(VibrationEffect.createWaveform(timings, amplitudes, -1));
        } else {
            vibrate(VibrationEffect.createWaveform(timings, -1));
        }
    }

    private void vibrate(VibrationEffect effect) {
        if (!hasVibrator || effect == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                VibrationAttributes attrs = new VibrationAttributes.Builder()
                        .setUsage(VibrationAttributes.USAGE_TOUCH)
                        .build();
                vibrator.vibrate(effect, attrs);
            } else {
                vibrator.vibrate(effect);
            }
        } catch (RuntimeException ignored) { }
    }
}
