package cn.shiguang.album;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Pure deterministic haptic choreography planner shared by:
 * 1) Xiaomi MiHaptic / RichTap HD 48kHz PCM engine (HE 1.0 JSON with 4-point frequency + intensity curves), and
 * 2) Standard Android Vibrator fallback (hardware predefined active-braking clicks + 5ms/10ms micro-shaped envelopes).
 *
 * Strictly enforces Xiaomi HyperOS vendor.hardware.vibratorfeature HAL invariants:
 * - HE 1.0 format ("Metadata.Version": 1, top-level "Pattern")
 * - Max 16 events per pattern
 * - Continuous events only (transient yields empty effects on some HyperOS HALs)
 * - Every Curve has exactly 4 strictly increasing time points, starting and ending at Intensity = 0.0
 * - Single event Duration in [20, 5000] ms, Intensity in [1, 100], Frequency in [0, 100]
 */
final class HapticPattern {
    static final int PREDEFINED_NONE = -1;
    static final int PREDEFINED_CLICK = 0;
    static final int PREDEFINED_TICK = 2;

    static final int MAX_HE_EVENTS = 16;
    static final int MAX_WAVEFORM_STEPS = 92;

    static final class Waveform {
        final long[] timings;
        final int[] amplitudes;
        final int predefinedEffect;

        Waveform(long[] timings, int[] amplitudes, int predefinedEffect) {
            this.timings = timings;
            this.amplitudes = amplitudes;
            this.predefinedEffect = predefinedEffect;
        }
    }

    static final class HeEvent {
        final int relativeTime;
        final int duration;
        final int intensity;
        final int frequency;
        final int t1;
        final float i1;
        final int f0;
        final int f1;
        final int t2;
        final float i2;
        final int f2;
        final int f3;

        HeEvent(int relativeTime, int duration, int intensity, int frequency,
                int t1, float i1, int f0, int f1,
                int t2, float i2, int f2, int f3) {
            this.relativeTime = Math.max(0, relativeTime);
            int dur = clampInt(duration, 20, 5000);
            this.duration = dur;
            this.intensity = clampInt(intensity, 1, 100);
            int baseFreq = clampInt(frequency, 0, 100);
            this.frequency = baseFreq;
            int c1 = clampInt(t1, 2, dur - 4);
            int c2 = clampInt(t2, c1 + 2, dur - 2);
            this.t1 = c1;
            this.t2 = c2;
            this.i1 = clampUnit(i1);
            this.i2 = clampUnit(i2);
            this.f0 = clampFreqOffset(baseFreq, f0);
            this.f1 = clampFreqOffset(baseFreq, f1);
            this.f2 = clampFreqOffset(baseFreq, f2);
            this.f3 = clampFreqOffset(baseFreq, f3);
        }
    }

    private HapticPattern() { }

    /** Minimal valid HE 1.0 probe used at startup to confirm Xiaomi DynamicEffect parsing without vibrating. */
    static String probeHeJson() {
        List<HeEvent> events = new ArrayList<>(1);
        events.add(crispTick(0, 22, 48, 76, 4, -4));
        return encodeHe10("probe", events);
    }

    /** Builds Xiaomi MiHaptic / RichTap HE 1.0 JSON for card wall and gesture interactions. */
    static String buildCardHeJson(String cue) {
        if (cue == null || cue.isEmpty()) return null;
        List<HeEvent> events = new ArrayList<>(3);
        switch (cue) {
            case "card-swipe":
                // Crisp archival-card paper snap (~218Hz, razor-clean 3ms attack, zero muddy tail)
                events.add(crispTick(0, 22, 54, 76, 6, -4));
                return encodeHe10("card-swipe", events);
            case "pull-threshold":
                // Magnetic "ready to refresh" latch with subtle upward frequency shimmer
                events.add(new HeEvent(0, 26, 64, 64,
                        4, 0.90f, -4, 6,
                        12, 0.34f, 14, 10));
                return encodeHe10("pull-threshold", events);
            case "card-refresh":
                // 3-beat accelerating crystalline shuffle settling cleanly on LRA resonance (~170Hz)
                events.add(crispTick(0, 22, 44, 70, 4, -4));
                events.add(crispTick(44, 24, 60, 76, 6, -4));
                events.add(resonantLand(92, 30, 78, 58));
                return encodeHe10("card-refresh", events);
            case "pinch-threshold":
                // Leica aperture-ring micro-detent: crisp entry with subtle inward pitch settle
                events.add(new HeEvent(0, 24, 64, 70,
                        3, 0.92f, 6, 2,
                        11, 0.24f, -6, -8));
                return encodeHe10("pinch-threshold", events);
            case "pinch-open":
                // Two-stage bloom: warm low gather -> bright crystalline unfold
                events.add(new HeEvent(0, 26, 54, 52,
                        4, 0.86f, -4, 0,
                        13, 0.30f, 6, 8));
                events.add(new HeEvent(46, 32, 78, 70,
                        4, 0.98f, 4, 10,
                        15, 0.28f, 0, -6));
                return encodeHe10("pinch-open", events);
            case "card-shred":
                // Paper-shredder choreography: crisp blade bite -> 6 staggered high-freq fibrous tears -> soft settle
                events.add(crispTick(0, 24, 78, 82, 8, -4));
                events.add(crispTick(32, 22, 66, 88, 6, -6));
                events.add(crispTick(66, 24, 84, 74, 10, -8));
                events.add(crispTick(102, 22, 62, 90, 6, -6));
                events.add(crispTick(138, 24, 86, 70, 8, -10));
                events.add(crispTick(176, 22, 68, 80, 6, -8));
                events.add(crispTick(212, 24, 48, 64, 4, -8));
                events.add(new HeEvent(254, 34, 34, 46,
                        5, 0.72f, 2, -2,
                        18, 0.20f, -8, -12));
                return encodeHe10("card-shred", events);
            default:
                return null;
        }
    }

    /**
     * Builds Xiaomi MiHaptic / RichTap HE 1.0 JSON for trail playback movement,
     * synchronizing duration, pitch contour, and envelope texture to distance and leg kind.
     */
    static String buildTrailHeJson(double distanceMeters, int durationMs, String kind) {
        double dist = Double.isFinite(distanceMeters) && distanceMeters > 0 ? distanceMeters : 0.0;
        int dur = clampInt(durationMs, 0, 6000);
        boolean transfer = "transfer".equals(kind) || dist >= 5_000.0;

        List<HeEvent> events = new ArrayList<>(MAX_HE_EVENTS);

        // 1. Micro / stationary step (< 15m): single feather-light pinpoint click
        if (dist < 15.0 && !transfer) {
            events.add(crispTick(0, 22, 48, 78, 4, -4));
            return encodeHe10("trail-micro", events);
        }

        // 2. Cross-city / long jump (>= 5km): seamless rising frequency glide + grounded resonant touchdown
        if (transfer) {
            double km = Math.max(1.0, dist / 1000.0);
            int totalBudget = (int) Math.round(250.0 + Math.min(350.0, Math.log10(km + 1.0) * 145.0));
            if (dur > 0) totalBudget = Math.min(totalBudget, Math.max(190, dur - 28));
            int landDur = 32;
            int gapBeforeLand = 18;
            int glideDur = clampInt(totalBudget - landDur - gapBeforeLand, 120, 560);
            int peakIntensity = clampInt((int) Math.round(62.0 + Math.min(14.0, Math.log10(km + 1.0) * 6.0)), 60, 76);
            int t1 = Math.max(24, Math.round(glideDur * 0.34f));
            int t2 = Math.max(t1 + 24, Math.round(glideDur * 0.72f));
            // Smooth warm-to-airy frequency sweep (HE 40 -> 54 -> 72 -> 62) with breathing swell
            events.add(new HeEvent(0, glideDur, peakIntensity, 54,
                    t1, 0.58f, -14, 0,
                    t2, 0.88f, 18, 8));
            events.add(resonantLand(glideDur + gapBeforeLand, landDur, 82, 56));
            return encodeHe10("trail-transfer", events);
        }

        // 3. Short snappy hop (< 350m or fast animation <= 340ms): bright lift-off + resonant landing
        if (dist < 350.0 || (dur > 0 && dur <= 340)) {
            int gap = dur > 0 ? clampInt(dur / 4, 26, 54) : 34;
            events.add(crispTick(0, 22, 52, 80, 6, -4));
            events.add(resonantLand(22 + gap, 28, 72, 60));
            return encodeHe10("trail-short", events);
        }

        // 4. Short-to-medium road leg (350m .. 1400m): nimble watch-detent micro-beads + resonant touchdown
        if (dist < 1_400.0) {
            double ratio = clampUnit((float) ((dist - 350.0) / 1_050.0));
            int effectiveMs = dur > 0
                    ? clampInt(dur - 36, 180, 900)
                    : (int) Math.round(220.0 + ratio * 320.0);
            int landDur = 28;
            int beadDur = 22;
            int cadence = (int) Math.round(56.0 + ratio * 18.0);
            int beadCount = clampInt((effectiveMs - landDur) / cadence, 2, 7);
            int stride = Math.max(beadDur + 26, (effectiveMs - landDur) / beadCount);
            int cursor = 0;
            for (int i = 0; i < beadCount; i++) {
                float frac = beadCount <= 1 ? 0.5f : i / (float) (beadCount - 1);
                float bell = (float) Math.sin(Math.PI * (0.20 + 0.60 * frac));
                int intensity = Math.round(40 + 22 * bell);
                int freq = Math.round(70 + 8 * bell);
                events.add(crispTick(cursor, beadDur, intensity, freq, 4, -4));
                cursor += stride;
            }
            events.add(resonantLand(cursor, landDur, 76, 58));
            return encodeHe10("trail-road-brisk", events);
        }

        // 5. Longer road leg (1400m .. 5000m): soft departure tick + silky continuous road glide + arrival click
        double longRatio = clampUnit((float) ((dist - 1_400.0) / 3_600.0));
        int effectiveMs = dur > 0
                ? clampInt(dur - 36, 260, 1500)
                : (int) Math.round(420.0 + longRatio * 480.0);
        int startDur = 22;
        int leadGap = 14;
        int tailGap = 16;
        int landDur = 30;
        int glideDur = clampInt(effectiveMs - startDur - leadGap - tailGap - landDur, 140, 1300);
        int glideIntensity = Math.round(54 + 14 * (float) longRatio);
        int t1 = Math.max(24, Math.round(glideDur * 0.30f));
        int t2 = Math.max(t1 + 24, Math.round(glideDur * 0.72f));
        // Subtle departure cue -> smooth seamless resonant wave (HE 50 -> 62 -> 56) -> clean landing
        events.add(crispTick(0, startDur, 44, 74, 4, -4));
        events.add(new HeEvent(startDur + leadGap, glideDur, glideIntensity, 56,
                t1, 0.56f, -6, 6,
                t2, 0.78f, 8, -2));
        events.add(resonantLand(startDur + leadGap + glideDur + tailGap, landDur, 78, 58));
        return encodeHe10("trail-road-glide", events);
    }

    /** Fallback card haptic plan using hardware predefined active-braking clicks or 5ms micro-shaped pulses. */
    static Waveform buildCardWaveform(String cue) {
        if (cue == null || cue.isEmpty()) return null;
        switch (cue) {
            case "card-swipe":
                return new Waveform(new long[] { 5, 5, 5 }, new int[] { 64, 142, 36 }, PREDEFINED_TICK);
            case "pull-threshold":
                return new Waveform(new long[] { 5, 5, 5 }, new int[] { 82, 168, 48 }, PREDEFINED_CLICK);
            case "pinch-threshold":
                return new Waveform(new long[] { 5, 5, 5 }, new int[] { 74, 158, 44 }, PREDEFINED_TICK);
            case "card-refresh":
                return new Waveform(
                        new long[] { 5, 5, 34, 5, 5, 34, 5, 5, 5 },
                        new int[] { 62, 118, 0, 86, 156, 0, 112, 196, 56 },
                        PREDEFINED_NONE);
            case "pinch-open":
                return new Waveform(
                        new long[] { 5, 5, 28, 5, 5, 5 },
                        new int[] { 76, 138, 0, 108, 202, 62 },
                        PREDEFINED_NONE);
            case "card-shred":
                return new Waveform(
                        new long[] { 8, 6, 18, 6, 6, 18, 8, 6, 18, 6, 6, 20, 8, 6, 22, 6, 6, 26, 8, 6 },
                        new int[] { 172, 92, 0, 148, 76, 0, 208, 108, 0, 142, 74, 0, 214, 110, 0, 152, 70, 0, 96, 36 },
                        PREDEFINED_NONE);
            default:
                return null;
        }
    }

    /** Fallback trail haptic plan using 5ms/10ms fine-grained curved amplitude waveforms (no harsh flat square waves). */
    static Waveform buildTrailWaveform(double distanceMeters, int durationMs, String kind) {
        double dist = Double.isFinite(distanceMeters) && distanceMeters > 0 ? distanceMeters : 0.0;
        int dur = clampInt(durationMs, 0, 6000);
        boolean transfer = "transfer".equals(kind) || dist >= 5_000.0;

        if (dist < 15.0 && !transfer) {
            return new Waveform(new long[] { 5, 5, 5 }, new int[] { 62, 136, 36 }, PREDEFINED_TICK);
        }

        if (transfer) {
            double km = Math.max(1.0, dist / 1000.0);
            int totalMs = (int) Math.round(240.0 + Math.min(340.0, Math.log10(km + 1.0) * 145.0));
            if (dur > 0) totalMs = Math.min(totalMs, Math.max(180, dur - 28));
            int glideMs = clampInt(totalMs - 34, 120, 520);
            return buildSmoothGlideWithLanding(glideMs, 10, 44, 168, 18, 104, 204, 60);
        }

        if (dist < 350.0 || (dur > 0 && dur <= 340)) {
            int gap = dur > 0 ? clampInt(dur / 4, 26, 54) : 34;
            return new Waveform(
                    new long[] { 5, 5, gap, 5, 5, 5 },
                    new int[] { 76, 142, 0, 96, 186, 52 },
                    PREDEFINED_NONE);
        }

        if (dist < 1_400.0) {
            double ratio = clampUnit((float) ((dist - 350.0) / 1_050.0));
            int effectiveMs = dur > 0
                    ? clampInt(dur - 36, 180, 900)
                    : (int) Math.round(220.0 + ratio * 320.0);
            int cadence = (int) Math.round(56.0 + ratio * 18.0);
            int beadCount = clampInt((effectiveMs - 15) / cadence, 2, 7);
            int gap = Math.max(26, (effectiveMs - 15 - beadCount * 10) / beadCount);
            int len = beadCount * 3 + 3;
            long[] timings = new long[len];
            int[] amps = new int[len];
            int p = 0;
            for (int i = 0; i < beadCount; i++) {
                float frac = beadCount <= 1 ? 0.5f : i / (float) (beadCount - 1);
                float bell = (float) Math.sin(Math.PI * (0.20 + 0.60 * frac));
                int peak = Math.round(110 + 48 * bell);
                timings[p] = 5; amps[p] = Math.round(peak * 0.56f); p++;
                timings[p] = 5; amps[p] = peak; p++;
                timings[p] = gap; amps[p] = 0; p++;
            }
            timings[p] = 5; amps[p] = 98; p++;
            timings[p] = 5; amps[p] = 190; p++;
            timings[p] = 5; amps[p] = 54;
            return new Waveform(timings, amps, PREDEFINED_NONE);
        }

        double longRatio = clampUnit((float) ((dist - 1_400.0) / 3_600.0));
        int effectiveMs = dur > 0
                ? clampInt(dur - 36, 260, 1400)
                : (int) Math.round(420.0 + longRatio * 480.0);
        int glideMs = clampInt(effectiveMs - 34, 160, 800);
        int stepMs = glideMs > 560 ? 15 : 10;
        int peakAmp = Math.round(138 + 28 * (float) longRatio);
        return buildSmoothGlideWithLanding(glideMs, stepMs, 38, peakAmp, 16, 98, 194, 56);
    }

    private static Waveform buildSmoothGlideWithLanding(
            int glideMs, int stepMs, int minAmp, int peakAmp, int gapMs, int land1, int land2, int land3) {
        int steps = clampInt(glideMs / stepMs, 8, MAX_WAVEFORM_STEPS - 4);
        long[] timings = new long[steps + 4];
        int[] amps = new int[steps + 4];
        for (int i = 0; i < steps; i++) {
            double frac = (i + 0.5) / steps;
            double env = Math.sin(Math.PI * frac);
            // Smooth raised bell curve for silky acceleration and deceleration
            double shaped = Math.pow(env, 0.85);
            timings[i] = stepMs;
            amps[i] = clampInt((int) Math.round(minAmp + (peakAmp - minAmp) * shaped), 1, 255);
        }
        timings[steps] = gapMs; amps[steps] = 0;
        timings[steps + 1] = 5; amps[steps + 1] = land1;
        timings[steps + 2] = 5; amps[steps + 2] = land2;
        timings[steps + 3] = 5; amps[steps + 3] = land3;
        return new Waveform(timings, amps, PREDEFINED_NONE);
    }

    private static HeEvent crispTick(int relTime, int duration, int intensity, int freq, int attackOffset, int tailOffset) {
        int t1 = Math.max(2, Math.min(4, duration / 6));
        int t2 = Math.max(t1 + 4, Math.round(duration * 0.44f));
        return new HeEvent(relTime, duration, intensity, freq,
                t1, 0.90f, attackOffset, attackOffset,
                t2, 0.22f, 0, tailOffset);
    }

    private static HeEvent resonantLand(int relTime, int duration, int intensity, int freq) {
        int t1 = Math.max(3, Math.min(5, duration / 6));
        int t2 = Math.max(t1 + 6, Math.round(duration * 0.46f));
        return new HeEvent(relTime, duration, intensity, freq,
                t1, 0.96f, 6, 0,
                t2, 0.26f, -6, -8);
    }

    static String encodeHe10(String description, List<HeEvent> events) {
        int count = Math.min(events.size(), MAX_HE_EVENTS);
        StringBuilder sb = new StringBuilder(256 * Math.max(1, count));
        sb.append("{\"Metadata\":{\"Version\":1,\"Created\":\"2026-01-01\",\"Description\":\"")
          .append(description)
          .append("\"},\"Pattern\":[");
        for (int i = 0; i < count; i++) {
            HeEvent e = events.get(i);
            if (i > 0) sb.append(',');
            sb.append("{\"Event\":{\"Type\":\"continuous\",\"RelativeTime\":")
              .append(e.relativeTime)
              .append(",\"Duration\":")
              .append(e.duration)
              .append(",\"Parameters\":{\"Intensity\":")
              .append(e.intensity)
              .append(",\"Frequency\":")
              .append(e.frequency)
              .append(",\"Curve\":[")
              .append("{\"Time\":0,\"Intensity\":0.0,\"Frequency\":").append(e.f0).append("},")
              .append("{\"Time\":").append(e.t1).append(",\"Intensity\":")
              .append(String.format(Locale.US, "%.2f", e.i1))
              .append(",\"Frequency\":").append(e.f1).append("},")
              .append("{\"Time\":").append(e.t2).append(",\"Intensity\":")
              .append(String.format(Locale.US, "%.2f", e.i2))
              .append(",\"Frequency\":").append(e.f2).append("},")
              .append("{\"Time\":").append(e.duration).append(",\"Intensity\":0.0,\"Frequency\":")
              .append(e.f3).append("}]}}}");
        }
        sb.append("]}");
        return sb.toString();
    }

    private static int clampInt(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    private static float clampUnit(float value) {
        return Math.max(0f, Math.min(1f, value));
    }

    private static int clampFreqOffset(int baseFreq, int offset) {
        int minOff = -baseFreq;
        int maxOff = 100 - baseFreq;
        return clampInt(offset, minOff, maxOff);
    }
}
