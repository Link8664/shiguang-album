import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

type Point = { x: number; y: number };

export type VellumPageCurlProps = {
  /** Unique key per photo so flipping to a new photo resets to a fresh glassine sheet */
  photoKey: string;
  /** Whether the vellum sheet for this photo has been peeled off */
  peeled: boolean;
  /** Called once the user finishes peeling (via tap or drag) */
  onPeelComplete: () => void;
  /** Called if user swipes rightward on a covered sheet to go to previous page */
  onSwipePrev?: () => void;
  /** Optional subtle haptic trigger */
  onHaptic?: () => void;
};

/**
 * Clip a convex polygon against half-plane: dot(P - M, n) * sign >= 0
 * where sign = +1 keeps the stay side (d >= 0) and sign = -1 keeps the peeled side (d <= 0).
 */
function clipHalfPlane(poly: Point[], mx: number, my: number, nx: number, ny: number, sign: 1 | -1): Point[] {
  const out: Point[] = [];
  const len = poly.length;
  if (len === 0) return out;
  const evalDist = (p: Point) => ((p.x - mx) * nx + (p.y - my) * ny) * sign;

  for (let i = 0; i < len; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % len];
    const da = evalDist(a);
    const db = evalDist(b);
    const aIn = da >= -1e-4;
    const bIn = db >= -1e-4;

    if (aIn && bIn) {
      out.push(b);
    } else if (aIn && !bIn) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    } else if (!aIn && bIn) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      out.push(b);
    }
  }
  return out;
}

function reflectPoint(p: Point, mx: number, my: number, nx: number, ny: number): Point {
  const d = (p.x - mx) * nx + (p.y - my) * ny;
  return { x: p.x - 2 * d * nx, y: p.y - 2 * d * ny };
}

function traceRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function tracePoly(ctx: CanvasRenderingContext2D, poly: Point[]) {
  if (poly.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i += 1) {
    ctx.lineTo(poly[i].x, poly[i].y);
  }
  ctx.closePath();
}

/** Build an offscreen subtle glassine paper fiber + warm micro-grain pattern once */
function createGlassinePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 96;
  tile.height = 96;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  tctx.clearRect(0, 0, 96, 96);
  // Soft translucent parchment fibers (deterministic pseudo-random)
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 65; i += 1) {
    const x = rand() * 96;
    const y = rand() * 96;
    const len = 6 + rand() * 14;
    const angle = (rand() - 0.5) * 0.9 - 0.35;
    tctx.strokeStyle = i % 2 === 0
      ? `rgba(255, 252, 244, ${(0.12 + rand() * 0.14).toFixed(3)})`
      : `rgba(176, 152, 118, ${(0.06 + rand() * 0.08).toFixed(3)})`;
    tctx.lineWidth = 0.65;
    tctx.beginPath();
    tctx.moveTo(x, y);
    tctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    tctx.stroke();
  }
  // Very subtle speckle grain
  for (let i = 0; i < 90; i += 1) {
    tctx.fillStyle = i % 3 === 0 ? 'rgba(255,253,248,0.14)' : 'rgba(130,104,70,0.05)';
    tctx.fillRect(rand() * 96, rand() * 96, 1, 1);
  }
  return ctx.createPattern(tile, 'repeat');
}

/**
 * Compute tip coordinates T = (tx, ty) for a normalized peel progress p in [0, 1].
 * At p = 0, the bottom-right corner gently curls up (~28px) so the paper edge visibly lifts.
 * As p -> 1, the tip sweeps along a natural upward-left arc until the entire sheet peels off.
 */
function tipForProgress(p: number, w: number, h: number, breathe = 0): Point {
  const clamped = Math.max(0, Math.min(1, p));
  // Smooth arc: lifts upward slightly faster in the middle like fingers peeling a sheet from a photo
  const ease = clamped < 0.5
    ? 2 * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 2) / 2;

  const restOffset = Math.min(w, h) * 0.14 + breathe;
  const startX = w - restOffset;
  const startY = h - restOffset * 0.88;
  // End point far enough past top-left so the perpendicular bisector clears (0, 0) completely
  const endX = -w * 1.12;
  const endY = -h * 0.72;

  const arcLift = Math.sin(ease * Math.PI) * Math.min(w, h) * 0.22;
  return {
    x: startX + (endX - startX) * ease,
    y: startY + (endY - startY) * ease - arcLift,
  };
}

function progressFromTip(tx: number, ty: number, w: number, h: number): number {
  const dx = w - tx;
  const dy = h - ty;
  const diag = Math.hypot(w, h);
  if (diag < 1) return 0;
  // Full clear happens when midpoint crosses (0, 0), roughly distance ~ 2 * diag
  const dist = (dx * (w / diag) + dy * (h / diag));
  return Math.max(0, Math.min(1, (dist - Math.min(w, h) * 0.18) / (diag * 1.65)));
}

export function VellumPageCurl({
  photoKey,
  peeled,
  onPeelComplete,
  onSwipePrev,
  onHaptic,
}: VellumPageCurlProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frostRef = useRef<HTMLDivElement | null>(null);
  const patternRef = useRef<CanvasPattern | null>(null);

  const [settledHidden, setSettledHidden] = useState(peeled);

  // Live animation / drag state stored in refs for 60fps canvas updates without React re-renders
  const stateRef = useRef({
    w: 0,
    h: 0,
    tip: { x: 0, y: 0 },
    progress: peeled ? 1 : 0,
    animating: false,
    animFrom: { x: 0, y: 0 },
    animTo: { x: 0, y: 0 },
    animStart: 0,
    animDuration: 620,
    animTargetPeel: false,
    dragging: false,
    dragMode: 'undecided' as 'undecided' | 'peel' | 'prev',
    pointerId: -1,
    downX: 0,
    downY: 0,
    downTime: 0,
    lastX: 0,
    lastTime: 0,
    velX: 0,
    peeledProp: peeled,
    photoKey,
    rafId: 0,
  });

  const drawFrame = useCallback((tx: number, ty: number, progress: number) => {
    const canvas = canvasRef.current;
    const frost = frostRef.current;
    const s = stateRef.current;
    if (!canvas || s.w < 2 || s.h < 2) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = s.w;
    const h = s.h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (progress >= 0.995) {
      if (frost) {
        frost.style.clipPath = 'polygon(0 0, 0 0, 0 0)';
        frost.style.opacity = '0';
      }
      return;
    }

    // Clamp tip so the fold stays physically attached near the sheet while still allowing full peel-off
    const cx = w;
    const cy = h;
    let vx = tx - cx;
    let vy = ty - cy;
    let dist = Math.hypot(vx, vy);
    if (dist < 4) {
      vx = -4;
      vy = -3.5;
      dist = Math.hypot(vx, vy);
    }
    const nx = vx / dist;
    const ny = vy / dist;
    const mx = (cx + tx) * 0.5;
    const my = (cy + ty) * 0.5;

    const rect: Point[] = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];

    const stayPoly = clipHalfPlane(rect, mx, my, nx, ny, 1);
    const peeledPoly = clipHalfPlane(rect, mx, my, nx, ny, -1);

    // Sync CSS backdrop-filter frost layer to exact remaining sheet polygon!
    if (frost) {
      if (stayPoly.length >= 3) {
        const pts = stayPoly
          .map(pt => `${((pt.x / w) * 100).toFixed(2)}% ${((pt.y / h) * 100).toFixed(2)}%`)
          .join(', ');
        frost.style.clipPath = `polygon(${pts})`;
        frost.style.opacity = String(Math.max(0, 1 - Math.max(0, (progress - 0.78) / 0.22)));
      } else {
        frost.style.clipPath = 'polygon(0 0, 0 0, 0 0)';
        frost.style.opacity = '0';
      }
    }

    // 1. Cast shadow onto the REVEALED photo right next to the crease line (peeled side)
    if (peeledPoly.length >= 3 && stayPoly.length >= 3) {
      ctx.save();
      tracePoly(ctx, peeledPoly);
      ctx.clip();
      const shadowDepth = Math.min(36, 12 + dist * 0.11);
      const sx = mx - nx * shadowDepth;
      const sy = my - ny * shadowDepth;
      const underGrad = ctx.createLinearGradient(mx, my, sx, sy);
      const shadowAlpha = Math.min(0.42, 0.16 + progress * 0.28);
      underGrad.addColorStop(0, `rgba(28, 16, 6, ${shadowAlpha.toFixed(3)})`);
      underGrad.addColorStop(0.35, `rgba(38, 22, 8, ${(shadowAlpha * 0.42).toFixed(3)})`);
      underGrad.addColorStop(1, 'rgba(38, 22, 8, 0)');
      ctx.fillStyle = underGrad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // 2. Draw remaining translucent glassine vellum sheet (stayPoly)
    if (stayPoly.length >= 3) {
      ctx.save();
      tracePoly(ctx, stayPoly);
      ctx.clip();

      // Base translucent warm frosted vellum wash
      const veilGrad = ctx.createLinearGradient(0, 0, w, h);
      veilGrad.addColorStop(0, 'rgba(250, 244, 232, 0.74)');
      veilGrad.addColorStop(0.55, 'rgba(245, 237, 222, 0.68)');
      veilGrad.addColorStop(1, 'rgba(238, 227, 208, 0.64)');
      ctx.fillStyle = veilGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle parchment fiber grain texture
      if (!patternRef.current) {
        patternRef.current = createGlassinePattern(ctx);
      }
      if (patternRef.current) {
        ctx.fillStyle = patternRef.current;
        ctx.fillRect(0, 0, w, h);
      }

      // Delicate inner warm border frame of the glassine sheet
      ctx.strokeStyle = 'rgba(255, 251, 242, 0.62)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(4, 4, w - 8, h - 8);

      // Gentle ambient shadow cast by the curled-over flap onto the remaining sheet
      const flapShadowDepth = Math.min(72, 18 + dist * 0.22);
      const fsGrad = ctx.createLinearGradient(mx, my, mx + nx * flapShadowDepth, my + ny * flapShadowDepth);
      fsGrad.addColorStop(0, 'rgba(66, 44, 20, 0.24)');
      fsGrad.addColorStop(0.45, 'rgba(72, 48, 22, 0.08)');
      fsGrad.addColorStop(1, 'rgba(72, 48, 22, 0)');
      ctx.fillStyle = fsGrad;
      ctx.fillRect(0, 0, w, h);

      // Delicate watermark hint centered on sheet, fading out smoothly once peel starts
      const hintAlpha = Math.max(0, 1 - progress * 4.5);
      if (hintAlpha > 0.02) {
        ctx.save();
        ctx.globalAlpha = hintAlpha;
        ctx.fillStyle = 'rgba(104, 77, 46, 0.76)';
        ctx.font = '500 11.5px "Noto Serif SC", "Songti SC", Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // Subtle pill backing
        const label = '轻滑卷角 · 掀开硫酸纸';
        const metrics = ctx.measureText(label);
        const pw = metrics.width + 26;
        const ph = 26;
        const px = w * 0.5 - pw * 0.5;
        const py = h * 0.5 - ph * 0.5;
        ctx.fillStyle = 'rgba(253, 248, 238, 0.72)';
        ctx.strokeStyle = 'rgba(138, 108, 72, 0.28)';
        ctx.lineWidth = 1;
        traceRoundedRect(ctx, px, py, pw, ph, 13);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = 'rgba(92, 66, 38, 0.86)';
        ctx.fillText(label, w * 0.5, h * 0.5 + 0.5);
        ctx.restore();
      }

      ctx.restore();
    }

    // 3. Draw the curled-back underside flap (exact reflection of peeledPoly across fold axis L)
    if (peeledPoly.length >= 3) {
      const reflected = peeledPoly.map(p => reflectPoint(p, mx, my, nx, ny));
      // Compute maximum depth of the reflected flap perpendicular to crease line L
      let maxD = 1;
      for (let i = 0; i < reflected.length; i += 1) {
        const d = (reflected[i].x - mx) * nx + (reflected[i].y - my) * ny;
        if (d > maxD) maxD = d;
      }

      // Soft lifted drop shadow beneath the curled flap (clipped neatly around sheet)
      ctx.save();
      ctx.beginPath();
      ctx.rect(-10, -10, w + 20, h + 20);
      ctx.clip();

      ctx.save();
      ctx.shadowColor = 'rgba(32, 18, 6, 0.32)';
      ctx.shadowBlur = Math.min(24, 9 + dist * 0.06);
      ctx.shadowOffsetX = nx * 4;
      ctx.shadowOffsetY = ny * 5;
      tracePoly(ctx, reflected);
      ctx.fillStyle = 'rgba(246, 238, 222, 0.68)';
      ctx.fill();
      ctx.restore();

      // Cylindrical specular shading across the semi-translucent curled glassine underside
      ctx.save();
      tracePoly(ctx, reflected);
      ctx.clip();

      const curlGrad = ctx.createLinearGradient(
        mx,
        my,
        mx + nx * maxD,
        my + ny * maxD
      );
      // Realistic rolled-tube lighting: soft crease shade -> bright satin ridge -> translucent warm tip
      curlGrad.addColorStop(0.0, 'rgba(176, 152, 118, 0.86)');
      curlGrad.addColorStop(0.08, 'rgba(232, 220, 198, 0.90)');
      curlGrad.addColorStop(0.20, 'rgba(255, 253, 248, 0.96)');
      curlGrad.addColorStop(0.35, 'rgba(250, 244, 230, 0.88)');
      curlGrad.addColorStop(0.68, 'rgba(240, 229, 208, 0.78)');
      curlGrad.addColorStop(0.93, 'rgba(228, 214, 188, 0.74)');
      curlGrad.addColorStop(1.0, 'rgba(255, 250, 240, 0.90)');
      ctx.fillStyle = curlGrad;
      ctx.fillRect(-w, -h, w * 3, h * 3);

      // Subtle paper fiber grain on underside too
      if (patternRef.current) {
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = patternRef.current;
        ctx.fillRect(-w, -h, w * 3, h * 3);
        ctx.globalAlpha = 1;
      }

      // Crisp luminous crease highlight ridge running right along the curved spine
      const spineW = Math.min(18, Math.max(6, maxD * 0.24));
      const spineGrad = ctx.createLinearGradient(mx, my, mx + nx * spineW, my + ny * spineW);
      spineGrad.addColorStop(0, 'rgba(128, 98, 62, 0.22)');
      spineGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.58)');
      spineGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = spineGrad;
      ctx.fillRect(-w, -h, w * 3, h * 3);
      ctx.restore();

      // Delicate sunlit paper edge rim along the lifted flap boundary
      ctx.save();
      tracePoly(ctx, reflected);
      ctx.strokeStyle = 'rgba(255, 251, 242, 0.84)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }
  }, []);

  const startAnimateTo = useCallback((targetTip: Point, duration: number, targetPeel: boolean) => {
    const s = stateRef.current;
    s.animating = true;
    s.animFrom = { ...s.tip };
    s.animTo = targetTip;
    s.animStart = performance.now();
    s.animDuration = duration;
    s.animTargetPeel = targetPeel;
  }, []);

  // Reset cleanly whenever photoKey or peeled prop changes
  useEffect(() => {
    const s = stateRef.current;
    const keyChanged = s.photoKey !== photoKey;
    s.photoKey = photoKey;
    s.peeledProp = peeled;

    if (peeled) {
      if (keyChanged || s.w < 2) {
        s.progress = 1;
        s.animating = false;
        setSettledHidden(true);
      } else if (!s.animating || !s.animTargetPeel) {
        // Animate smoothly peeling off when toggled externally
        setSettledHidden(false);
        startAnimateTo(tipForProgress(1, s.w, s.h), 520, true);
      }
    } else {
      setSettledHidden(false);
      if (s.w >= 2) {
        if (keyChanged) {
          // Fresh sheet settles gently onto the new photo
          s.tip = tipForProgress(0.14, s.w, s.h);
          s.progress = 0.14;
          startAnimateTo(tipForProgress(0, s.w, s.h), 280, false);
        } else {
          // Turning vellum back on lays the sheet smoothly back down over the photo
          s.tip = tipForProgress(0.86, s.w, s.h);
          s.progress = 0.86;
          startAnimateTo(tipForProgress(0, s.w, s.h), 420, false);
        }
      } else {
        s.progress = 0;
      }
    }
  }, [photoKey, peeled, startAnimateTo]);

  // Measure container + run lightweight RAF loop (active during breathing idle, dragging, or animating)
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    const updateSize = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const s = stateRef.current;
      const firstInit = s.w < 2;
      s.w = rect.width;
      s.h = rect.height;
      if (firstInit) {
        s.tip = tipForProgress(s.peeledProp ? 1 : 0, s.w, s.h);
        s.progress = s.peeledProp ? 1 : 0;
      }
      drawFrame(s.tip.x, s.tip.y, s.progress);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(wrap);

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const tick = (now: number) => {
      const s = stateRef.current;
      if (s.w >= 2 && s.h >= 2) {
        if (s.animating) {
          const tRaw = Math.min(1, (now - s.animStart) / Math.max(1, s.animDuration));
          // Silky cubic ease-out for drag release, gentle S-curve for full tap peel
          const ease = s.animTargetPeel
            ? 1 - Math.pow(1 - tRaw, 2.7)
            : 1 - Math.pow(1 - tRaw, 3);

          // Add subtle natural arc lift during peel-off
          const arcY = s.animTargetPeel ? Math.sin(tRaw * Math.PI) * Math.min(s.w, s.h) * 0.14 : 0;
          s.tip = {
            x: s.animFrom.x + (s.animTo.x - s.animFrom.x) * ease,
            y: s.animFrom.y + (s.animTo.y - s.animFrom.y) * ease - arcY,
          };
          s.progress = s.animTargetPeel
            ? Math.max(progressFromTip(s.tip.x, s.tip.y, s.w, s.h), ease)
            : progressFromTip(s.tip.x, s.tip.y, s.w, s.h);

          drawFrame(s.tip.x, s.tip.y, s.progress);

          if (tRaw >= 1) {
            s.animating = false;
            if (s.animTargetPeel) {
              s.progress = 1;
              drawFrame(s.tip.x, s.tip.y, 1);
              setSettledHidden(true);
              if (!s.peeledProp) onPeelComplete();
            } else {
              s.progress = 0;
            }
          }
        } else if (!s.dragging && !s.peeledProp && !settledHidden) {
          // Subtle living breeze flutter at the lifted bottom-right corner
          const breathe = reduceMotion ? 0 : Math.sin(now * 0.0021) * 4.5;
          s.tip = tipForProgress(0, s.w, s.h, breathe);
          s.progress = 0;
          drawFrame(s.tip.x, s.tip.y, 0);
        }
      }
      s.rafId = window.requestAnimationFrame(tick);
    };

    stateRef.current.rafId = window.requestAnimationFrame(tick);
    return () => {
      ro.disconnect();
      window.cancelAnimationFrame(stateRef.current.rafId);
    };
  }, [drawFrame, onPeelComplete, settledHidden]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || peeled || settledHidden) return;
    // Prevent parent VintageAlbumStage swipe from fighting interactive page-curl
    event.stopPropagation();
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const s = stateRef.current;
    s.w = rect.width;
    s.h = rect.height;
    s.dragging = true;
    s.dragMode = 'undecided';
    s.animating = false;
    s.pointerId = event.pointerId;
    s.downX = event.clientX;
    s.downY = event.clientY;
    s.lastX = event.clientX;
    s.downTime = performance.now();
    s.lastTime = s.downTime;
    s.velX = 0;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    if (!s.dragging || s.pointerId !== event.pointerId) return;
    event.stopPropagation();

    const dx = event.clientX - s.downX;
    const dy = event.clientY - s.downY;
    const now = performance.now();
    const dt = Math.max(8, now - s.lastTime);
    s.velX = (event.clientX - s.lastX) / dt;
    s.lastX = event.clientX;
    s.lastTime = now;

    if (s.dragMode === 'undecided') {
      if (Math.hypot(dx, dy) < 8) return;
      // Rightward horizontal swipe on a covered sheet -> previous page
      if (dx > 16 && dx > Math.abs(dy) * 1.4 && onSwipePrev) {
        s.dragMode = 'prev';
        return;
      }
      s.dragMode = 'peel';
    }

    if (s.dragMode === 'peel') {
      // Smooth continuous diagonal peel relative to grab point (zero jump regardless of start position)
      const startTip = tipForProgress(0, s.w, s.h);
      const tx = Math.min(s.w - 8, startTip.x + dx * 1.5 - Math.max(0, -dy) * 0.35);
      const ty = Math.min(s.h - 8, startTip.y + dy * 1.25 - Math.max(0, -dx) * 0.42);
      s.tip = { x: tx, y: ty };
      s.progress = progressFromTip(tx, ty, s.w, s.h);
      drawFrame(tx, ty, s.progress);
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const s = stateRef.current;
    if (!s.dragging || s.pointerId !== event.pointerId) return;
    event.stopPropagation();
    s.dragging = false;
    s.pointerId = -1;

    const dx = event.clientX - s.downX;
    const dy = event.clientY - s.downY;
    const moved = Math.hypot(dx, dy);
    const elapsed = performance.now() - s.downTime;

    if (cancelled) {
      startAnimateTo(tipForProgress(0, s.w, s.h), 260, false);
      return;
    }

    if (s.dragMode === 'prev') {
      if (dx > 48 && onSwipePrev) {
        onHaptic?.();
        onSwipePrev();
      }
      return;
    }

    // Tap anywhere on the glassine sheet -> graceful full corner-peel animation
    if (moved < 12 && elapsed < 360) {
      onHaptic?.();
      startAnimateTo(tipForProgress(1, s.w, s.h), 620, true);
      return;
    }

    // Drag release: finish peeling if past 24% OR flicked briskly left
    if (s.progress >= 0.24 || s.velX < -0.45) {
      onHaptic?.();
      const remaining = Math.max(0.2, 1 - s.progress);
      startAnimateTo(tipForProgress(1, s.w, s.h), Math.round(240 + remaining * 320), true);
    } else {
      // Gently lay the translucent sheet back onto the photo
      startAnimateTo(tipForProgress(0, s.w, s.h), 300, false);
    }
  };

  if (settledHidden && peeled) return null;

  return (
    <div
      ref={wrapRef}
      className="vt-vellum-curl"
      role="button"
      tabIndex={peeled ? -1 : 0}
      aria-label="轻触或从右下角滑开硫酸纸查看照片"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={e => finishPointer(e, false)}
      onPointerCancel={e => finishPointer(e, true)}
      onKeyDown={e => {
        if ((e.key === 'Enter' || e.key === ' ') && !peeled) {
          e.preventDefault();
          onHaptic?.();
          const s = stateRef.current;
          startAnimateTo(tipForProgress(1, s.w, s.h), 620, true);
        }
      }}
    >
      <div ref={frostRef} className="vt-vellum-curl__frost" aria-hidden="true" />
      <canvas ref={canvasRef} className="vt-vellum-curl__canvas" aria-hidden="true" />
    </div>
  );
}
