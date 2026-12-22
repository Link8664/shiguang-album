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

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;

/**
 * Refined tactile haptic feedback engine optimized for Xiaomi HyperOS X-axis linear motors
 * (Snapdragon / PM8550B / AAC RichTap) with graceful multi-tier fallbacks:
 *
 * 1) Xiaomi MiHaptic / RichTap HD engine (android.os.DynamicEffect + android.os.HapticPlayer,
 *    unlocked via optional <uses-library android:name="richtap-api" android:required="false"/>):
 *    48kHz/16bit PCM DSP synthesis with true per-event frequency & 4-point intensity curves.
 * 2) Hardware active-braking predefined clicks (EFFECT_TICK / EFFECT_CLICK) + 5ms/10ms curved
 *    amplitude waveforms via VibrationAttributes.USAGE_MEDIA (never coarse 25ms square waves).
 * 3) View.performHapticFeedback fallback.
 */
final class HapticFeedback {
    private static final class RichTapBridge {
        final Method createEffect;
        final Constructor<?> playerCtor;
        final Method startNoArgs;
        final Method startWithParams;
        final Method stop;

        RichTapBridge(Method createEffect, Constructor<?> playerCtor,
                      Method startNoArgs, Method startWithParams, Method stop) {
            this.createEffect = createEffect;
            this.playerCtor = playerCtor;
            this.startNoArgs = startNoArgs;
            this.startWithParams = startWithParams;
            this.stop = stop;
        }
    }

    private final SharedPreferences prefs;
    private final Vibrator vibrator;
    private final boolean hasVibrator;
    private final boolean hasAmplitude;
    private volatile RichTapBridge richTap;
    private volatile Object activeRichTapPlayer;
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
        this.richTap = hasVibrator ? probeRichTap() : null;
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
    boolean isRichTapEnabled() { return richTap != null; }

    void playCardCue(String cue) {
        if (!cardsEnabled || cue == null || cue.isEmpty()) return;
        long now = SystemClock.uptimeMillis();
        if (cue.equals(lastCardCue) && now - lastCardCueAt < 35L) return;
        lastCardCue = cue;
        lastCardCueAt = now;

        if (richTap != null) {
            String heJson = HapticPattern.buildCardHeJson(cue);
            if (heJson != null && playRichTap(heJson)) return;
        }
        playWaveformPlan(HapticPattern.buildCardWaveform(cue));
    }

    /**
     * Plays trail movement haptics tightly synchronized to path distance, actual animation duration, and leg kind.
     * Deliberately avoids calling stop()/cancel() immediately before starting a new effect to avoid HyperOS
     * async-cancel races; both HapticPlayer.start() and Vibrator.vibrate() atomically replace active tracks.
     */
    void playTrailMove(double distanceMeters, int durationMs, String kind) {
        if (!trailEnabled) return;
        if (richTap != null) {
            String heJson = HapticPattern.buildTrailHeJson(distanceMeters, durationMs, kind);
            if (heJson != null && playRichTap(heJson)) return;
        }
        playWaveformPlan(HapticPattern.buildTrailWaveform(distanceMeters, durationMs, kind));
    }

    void cancelTrail() {
        RichTapBridge bridge = richTap;
        Object player = activeRichTapPlayer;
        activeRichTapPlayer = null;
        if (bridge != null && player != null && bridge.stop != null) {
            try {
                bridge.stop.invoke(player);
            } catch (Throwable ignored) { }
        }
        if (!hasVibrator) return;
        try {
            vibrator.cancel();
        } catch (RuntimeException ignored) { }
    }

    private static RichTapBridge probeRichTap() {
        try {
            Class<?> hpClass = Class.forName("android.os.HapticPlayer");
            Class<?> deClass = Class.forName("android.os.DynamicEffect");
            Method isAvailable = hpClass.getMethod("isAvailable");
            if (!Boolean.TRUE.equals(isAvailable.invoke(null))) return null;

            Method createEffect = deClass.getMethod("create", String.class);
            Constructor<?> playerCtor = hpClass.getConstructor(deClass);
            Method startNoArgs = findMethod(hpClass, "start");
            Method startWithParams = findMethod(hpClass, "start", int.class, int.class, int.class);
            Method stop = findMethod(hpClass, "stop");
            if (startNoArgs == null && startWithParams == null) return null;

            // Dry-run parse (without calling start) to verify hidden-API access and non-empty HE 1.0 decoding
            Object probeEffect = createEffect.invoke(null, HapticPattern.probeHeJson());
            if (probeEffect == null) return null;
            Method encapsulate = findMethod(deClass, "encapsulate");
            if (encapsulate != null) {
                Object raw = encapsulate.invoke(probeEffect);
                if (raw instanceof int[] && ((int[]) raw).length <= 6) return null;
            }
            return new RichTapBridge(createEffect, playerCtor, startNoArgs, startWithParams, stop);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static Method findMethod(Class<?> cls, String name, Class<?>... params) {
        try {
            return cls.getMethod(name, params);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private boolean playRichTap(String heJson) {
        RichTapBridge bridge = richTap;
        if (bridge == null || heJson == null) return false;
        try {
            Object effect = bridge.createEffect.invoke(null, heJson);
            if (effect == null) return false;
            Object player = bridge.playerCtor.newInstance(effect);
            if (bridge.startNoArgs != null) {
                bridge.startNoArgs.invoke(player);
            } else if (bridge.startWithParams != null) {
                bridge.startWithParams.invoke(player, 1, 0, 255);
            } else {
                return false;
            }
            activeRichTapPlayer = player;
            return true;
        } catch (Throwable ignored) {
            // Gracefully downgrade to Tier 2 (predefined active-braking + 5ms curved waveforms)
            richTap = null;
            activeRichTapPlayer = null;
            return false;
        }
    }

    private void playWaveformPlan(HapticPattern.Waveform plan) {
        if (plan == null) return;
        if (!hasVibrator) {
            fallbackViewTick();
            return;
        }
        if (plan.predefinedEffect != HapticPattern.PREDEFINED_NONE && Build.VERSION.SDK_INT >= 29) {
            try {
                vibrate(VibrationEffect.createPredefined(plan.predefinedEffect));
                return;
            } catch (RuntimeException ignored) { }
        }
        if (plan.timings == null || plan.timings.length == 0) return;
        if (hasAmplitude && plan.amplitudes != null && plan.amplitudes.length == plan.timings.length) {
            vibrate(VibrationEffect.createWaveform(plan.timings, plan.amplitudes, -1));
        } else {
            vibrate(VibrationEffect.createWaveform(plan.timings, -1));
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
                Vibrator legacy = vibrator;
                legacy.vibrate(effect, audioAttrs);
            }
        } catch (RuntimeException ignored) {
            fallbackViewTick();
        }
    }
}
