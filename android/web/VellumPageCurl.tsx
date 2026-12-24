import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

type Point = { x: number; y: number };
type AnchorCorner = 'br' | 'tr';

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

type BezierCurlGeometry = {
  mode: 'bezier' | 'vertical';
  w: number;
  h: number;
  a: Point;
  f: Point;
  // Bezier key points (WeRead / iReader classic model)
  c: Point;
  e: Point;
  b: Point;
  d: Point;
  j: Point;
  hPt: Point;
  k: Point;
  i: Point;
  // Control points for split halves of the two quadratic Beziers
  ceMid: Point;
  ebMid: Point;
  jhMid: Point;
  hkMid: Point;
  // Unit normal pointing from revealed photo (f-side) across crease d->i toward remaining sheet (a-side)
  nx: number;
  ny: number;
  // Midpoint on roll crest d->i
  mx: number;
  my: number;
  // Curl width / depth
  curlDist: number;
};

function intersectLines(p1: Point, p2: Point, p3: Point, p4: Point): Point {
  const denom = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  if (Math.abs(denom) < 1e-4) {
    return { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  }
  const t = ((p1.x - p3.x) * (p3.y - p4.y) - (p1.y - p3.y) * (p3.x - p4.x)) / denom;
  return {
    x: p1.x + t * (p2.x - p1.x),
    y: p1.y + t * (p2.y - p1.y),
  };
}

function evalQuad(p0: Point, p1: Point, p2: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

/**
 * Classic WeRead / iReader Bezier page-curl geometry.
 * Given active corner f = (w, h) or (w, 0) and moving touch/tip point a = (ax, ay),
 * computes smooth C1-continuous Bezier roll edges (c-e-b and j-h-k) and roll crest (d->i).
 */
function computeBezierCurl(ax: number, ay: number, w: number, h: number, corner: AnchorCorner): BezierCurlGeometry {
  const fx = w;
  const fy = corner === 'tr' ? 0 : h;

  // Prevent exact coincidence with corner
  const safeAx = Math.min(w - 2, ax);
  const dyCorner = fy - ay;
  const dxCorner = fx - safeAx;

  // Near-horizontal middle-edge pull -> smooth pure vertical-axis cylinder curl (just like WeRead mid-page turn)
  if (Math.abs(dyCorner) < 4) {
    const foldX = Math.max(-w * 0.25, Math.min(w, (safeAx + fx) * 0.5));
    const flapX = Math.max(-w * 0.6, safeAx);
    const topP: Point = { x: foldX, y: 0 };
    const botP: Point = { x: foldX, y: h };
    const aPt: Point = { x: flapX, y: corner === 'tr' ? 0 : h };
    return {
      mode: 'vertical',
      w,
      h,
      a: aPt,
      f: { x: fx, y: fy },
      c: botP,
      e: botP,
      b: { x: flapX, y: h },
      d: botP,
      j: topP,
      hPt: topP,
      k: { x: flapX, y: 0 },
      i: topP,
      ceMid: botP,
      ebMid: { x: (foldX + flapX) * 0.5, y: h },
      jhMid: topP,
      hkMid: { x: (foldX + flapX) * 0.5, y: 0 },
      nx: -1,
      ny: 0,
      mx: foldX,
      my: h * 0.5,
      curlDist: Math.max(4, fx - safeAx),
    };
  }

  // Clamp ay slightly away from exact horizontal boundary so Bezier stays smooth
  const safeAy = corner === 'tr' ? Math.max(2, ay) : Math.min(h - 2, ay);
  const gx = (safeAx + fx) * 0.5;
  const gy = (safeAy + fy) * 0.5;

  const gxDiff = Math.abs(fx - gx) < 0.5 ? 0.5 : fx - gx;
  const gyDiff = Math.abs(fy - gy) < 0.5 ? (fy >= gy ? 0.5 : -0.5) : fy - gy;

  let ex = gx - ((fy - gy) * (fy - gy)) / gxDiff;
  const ey = fy;
  const hx = fx;
  let hy = gy - ((fx - gx) * (fx - gx)) / gyDiff;

  // Keep Bezier control points well-behaved for extreme angles
  ex = Math.max(-w * 2.4, Math.min(w, ex));
  hy = Math.max(-h * 2.4, Math.min(h * 3.4, hy));

  const cx = ex - (fx - ex) * 0.5;
  const cy = fy;
  const jx = fx;
  const jy = hy - (fy - hy) * 0.5;

  const a: Point = { x: safeAx, y: safeAy };
  const f: Point = { x: fx, y: fy };
  const c: Point = { x: cx, y: cy };
  const e: Point = { x: ex, y: ey };
  const j: Point = { x: jx, y: jy };
  const hPt: Point = { x: hx, y: hy };

  const b = intersectLines(a, e, c, j);
  const k = intersectLines(a, hPt, c, j);

  // Midpoints of the two Bezier arcs (roll crest endpoints d and i)
  const d: Point = {
    x: (c.x + 2 * e.x + b.x) * 0.25,
    y: (c.y + 2 * e.y + b.y) * 0.25,
  };
  const i: Point = {
    x: (j.x + 2 * hPt.x + k.x) * 0.25,
    y: (j.y + 2 * hPt.y + k.y) * 0.25,
  };

  // De Casteljau split control points at t = 0.5 for exact smooth halves
  const ceMid: Point = { x: (c.x + e.x) * 0.5, y: (c.y + e.y) * 0.5 };
  const ebMid: Point = { x: (e.x + b.x) * 0.5, y: (e.y + b.y) * 0.5 };
  const jhMid: Point = { x: (j.x + hPt.x) * 0.5, y: (j.y + hPt.y) * 0.5 };
  const hkMid: Point = { x: (hPt.x + k.x) * 0.5, y: (hPt.y + k.y) * 0.5 };

  const dist = Math.hypot(dxCorner, dyCorner);
  const nx = (safeAx - fx) / Math.max(1, dist);
  const ny = (safeAy - fy) / Math.max(1, dist);
  const mx = (d.x + i.x) * 0.5;
  const my = (d.y + i.y) * 0.5;

  return {
    mode: 'bezier',
    w,
    h,
    a,
    f,
    c,
    e,
    b,
    d,
    j,
    hPt,
    k,
    i,
    ceMid,
    ebMid,
    jhMid,
    hkMid,
    nx,
    ny,
    mx,
    my,
    curlDist: dist,
  };
}

/** Trace Region C: the revealed crisp photo area between curved roll d->i and corner f */
function traceRevealedPath(ctx: CanvasRenderingContext2D, g: BezierCurlGeometry) {
  ctx.beginPath();
  if (g.mode === 'vertical') {
    ctx.rect(g.mx, 0, g.w - g.mx, g.h);
    return;
  }
  ctx.moveTo(g.c.x, g.c.y);
  ctx.quadraticCurveTo(g.ceMid.x, g.ceMid.y, g.d.x, g.d.y);
  ctx.lineTo(g.i.x, g.i.y);
  ctx.quadraticCurveTo(g.jhMid.x, g.jhMid.y, g.j.x, g.j.y);
  ctx.lineTo(g.f.x, g.f.y);
  ctx.closePath();
}

/** Trace Region B: the curled-back translucent glassine flap with smooth Bezier roll edges */
function traceFlapPath(ctx: CanvasRenderingContext2D, g: BezierCurlGeometry) {
  ctx.beginPath();
  if (g.mode === 'vertical') {
    const left = Math.min(g.a.x, g.mx);
    const width = Math.abs(g.mx - g.a.x);
    ctx.rect(left, 0, width, g.h);
    return;
  }
  ctx.moveTo(g.d.x, g.d.y);
  ctx.quadraticCurveTo(g.ebMid.x, g.ebMid.y, g.b.x, g.b.y);
  ctx.lineTo(g.a.x, g.a.y);
  ctx.lineTo(g.k.x, g.k.y);
  ctx.quadraticCurveTo(g.hkMid.x, g.hkMid.y, g.i.x, g.i.y);
  ctx.closePath();
}

/** Sample Region A (remaining flat glassine sheet) as a CSS polygon() for synchronized backdrop-filter blur */
function stayCssPolygon(g: BezierCurlGeometry): string {
  const { w, h } = g;
  const pct = (p: Point) => `${((p.x / w) * 100).toFixed(2)}% ${((p.y / h) * 100).toFixed(2)}%`;

  if (g.mode === 'vertical') {
    const x = Math.max(0, Math.min(w, g.mx));
    if (x <= 0.5) return 'polygon(0 0, 0 0, 0 0)';
    return `polygon(0% 0%, ${((x / w) * 100).toFixed(2)}% 0%, ${((x / w) * 100).toFixed(2)}% 100%, 0% 100%)`;
  }

  const pts: Point[] = [];
  const isTop = g.f.y === 0;
  // Walk around the sheet boundary excluding the revealed corner C (from c -> d -> i -> j)
  if (!isTop) {
    // Bottom-right corner f=(w,h): (0,0) -> (w,0) -> j -> curve(i) -> d -> curve(c) -> (0,h)
    pts.push({ x: 0, y: 0 }, { x: w, y: 0 });
    for (let s = 0; s <= 5; s += 1) pts.push(evalQuad(g.j, g.jhMid, g.i, s / 5));
    for (let s = 0; s <= 5; s += 1) pts.push(evalQuad(g.d, g.ceMid, g.c, s / 5));
    pts.push({ x: 0, y: h });
  } else {
    // Top-right corner f=(w,0): (0,h) -> (w,h) -> j -> curve(i) -> d -> curve(c) -> (0,0)
    pts.push({ x: 0, y: h }, { x: w, y: h });
    for (let s = 0; s <= 5; s += 1) pts.push(evalQuad(g.j, g.jhMid, g.i, s / 5));
    for (let s = 0; s <= 5; s += 1) pts.push(evalQuad(g.d, g.ceMid, g.c, s / 5));
    pts.push({ x: 0, y: 0 });
  }
  return `polygon(${pts.map(pct).join(', ')})`;
}

/** Sample Region B (curled-back translucent glassine flap) as a CSS polygon() for second-layer blur */
function flapCssPolygon(g: BezierCurlGeometry): string {
  const { w, h } = g;
  const pct = (p: Point) => `${((p.x / w) * 100).toFixed(2)}% ${((p.y / h) * 100).toFixed(2)}%`;

  if (g.mode === 'vertical') {
    const l = Math.min(g.a.x, g.mx);
    const r = Math.max(g.a.x, g.mx);
    if (r - l < 1) return 'polygon(0 0, 0 0, 0 0)';
    return `polygon(${((l / w) * 100).toFixed(2)}% 0%, ${((r / w) * 100).toFixed(2)}% 0%, ${((r / w) * 100).toFixed(2)}% 100%, ${((l / w) * 100).toFixed(2)}% 100%)`;
  }

  const pts: Point[] = [];
  for (let s = 0; s <= 5; s += 1) pts.push(evalQuad(g.d, g.ebMid, g.b, s / 5));
  pts.push(g.a);
  for (let s = 0; s <= 5; s += 1) pts.push(evalQuad(g.k, g.hkMid, g.i, s / 5));
  return `polygon(${pts.map(pct).join(', ')})`;
}

/** Offscreen subtle glassine fiber & translucent micro-grain tile */
function createGlassinePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 96;
  tile.height = 96;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  tctx.clearRect(0, 0, 96, 96);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 60; i += 1) {
    const x = rand() * 96;
    const y = rand() * 96;
    const len = 6 + rand() * 14;
    const angle = (rand() - 0.5) * 0.9 - 0.35;
    tctx.strokeStyle = i % 2 === 0
      ? `rgba(255, 253, 248, ${(0.11 + rand() * 0.12).toFixed(3)})`
      : `rgba(176, 152, 118, ${(0.05 + rand() * 0.06).toFixed(3)})`;
    tctx.lineWidth = 0.6;
    tctx.beginPath();
    tctx.moveTo(x, y);
    tctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    tctx.stroke();
  }
  for (let i = 0; i < 75; i += 1) {
    tctx.fillStyle = i % 3 === 0 ? 'rgba(255,253,248,0.12)' : 'rgba(130,104,70,0.04)';
    tctx.fillRect(rand() * 96, rand() * 96, 1, 1);
  }
  return ctx.createPattern(tile, 'repeat');
}

function restTip(w: number, h: number, corner: AnchorCorner, breathe = 0): Point {
  const off = Math.min(w, h) * 0.15 + breathe;
  return corner === 'tr'
    ? { x: w - off, y: off * 0.86 }
    : { x: w - off, y: h - off * 0.86 };
}

function peelEndTip(w: number, h: number, corner: AnchorCorner, horizontal = false): Point {
  if (horizontal) {
    return { x: -w * 1.15, y: corner === 'tr' ? 1 : h - 1 };
  }
  return corner === 'tr'
    ? { x: -w * 1.12, y: h * 0.36 }
    : { x: -w * 1.12, y: h * 0.64 };
}

function progressFromTip(tx: number, ty: number, w: number, h: number, corner: AnchorCorner): number {
  const fx = w;
  const fy = corner === 'tr' ? 0 : h;
  const horizProgress = (fx - tx) / (w * 1.85);
  const diag = Math.hypot(w, h);
  const diagProgress = (Math.hypot(fx - tx, fy - ty) - Math.min(w, h) * 0.16) / (diag * 1.35);
  return Math.max(0, Math.min(1, Math.max(horizProgress, diagProgress)));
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
  const flapFrostRef = useRef<HTMLDivElement | null>(null);
  const patternRef = useRef<CanvasPattern | null>(null);

  const [settledHidden, setSettledHidden] = useState(peeled);

  const stateRef = useRef({
    w: 0,
    h: 0,
    corner: 'br' as AnchorCorner,
    horizontalPull: false,
    tip: { x: 0, y: 0 },
    progress: peeled ? 1 : 0,
    animating: false,
    animFrom: { x: 0, y: 0 },
    animTo: { x: 0, y: 0 },
    animStart: 0,
    animDuration: 580,
    animTargetPeel: false,
    dragging: false,
    dragMode: 'undecided' as 'undecided' | 'peel' | 'prev',
    pointerId: -1,
    downX: 0,
    downY: 0,
    downLocalY: 0,
    downTime: 0,
    lastX: 0,
    lastTime: 0,
    velX: 0,
    peeledProp: peeled,
    photoKey,
    rafId: 0,
  });

  const drawFrame = useCallback((tx: number, ty: number, progress: number, corner: AnchorCorner) => {
    const canvas = canvasRef.current;
    const frost = frostRef.current;
    const flapFrost = flapFrostRef.current;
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
      if (flapFrost) {
        flapFrost.style.clipPath = 'polygon(0 0, 0 0, 0 0)';
        flapFrost.style.opacity = '0';
      }
      return;
    }

    const g = computeBezierCurl(tx, ty, w, h, corner);
    const fadeOut = Math.max(0, 1 - Math.max(0, (progress - 0.78) / 0.22));

    // Sync double-sided frosted glassine blur layers to exact Bezier roll polygons
    if (frost) {
      frost.style.clipPath = stayCssPolygon(g);
      frost.style.opacity = String(fadeOut);
    }
    if (flapFrost) {
      flapFrost.style.clipPath = flapCssPolygon(g);
      flapFrost.style.opacity = String(fadeOut);
    }

    // 1. Cast soft shadow onto the REVEALED crisp photo right beneath the curved roll spine (d -> i)
    ctx.save();
    traceRevealedPath(ctx, g);
    ctx.clip();
    const underDepth = Math.min(34, 11 + g.curlDist * 0.085);
    const underGrad = ctx.createLinearGradient(
      g.mx,
      g.my,
      g.mx - g.nx * underDepth,
      g.my - g.ny * underDepth
    );
    const underAlpha = Math.min(0.28, 0.11 + progress * 0.17) * fadeOut;
    underGrad.addColorStop(0, `rgba(28, 16, 6, ${underAlpha.toFixed(3)})`);
    underGrad.addColorStop(0.42, `rgba(38, 22, 8, ${(underAlpha * 0.36).toFixed(3)})`);
    underGrad.addColorStop(1, 'rgba(38, 22, 8, 0)');
    ctx.fillStyle = underGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // 2. Single-layer translucent glassine vellum sheet (Region A = full sheet MINUS Region C)
    // Pure frosted tracing paper, zero text clutter.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    if (g.mode === 'vertical') {
      ctx.rect(g.mx, 0, Math.max(0, w - g.mx), h);
    } else {
      ctx.moveTo(g.c.x, g.c.y);
      ctx.quadraticCurveTo(g.ceMid.x, g.ceMid.y, g.d.x, g.d.y);
      ctx.lineTo(g.i.x, g.i.y);
      ctx.quadraticCurveTo(g.jhMid.x, g.jhMid.y, g.j.x, g.j.y);
      ctx.lineTo(g.f.x, g.f.y);
      ctx.closePath();
    }
    ctx.clip('evenodd');

    ctx.globalAlpha = fadeOut;
    const veilGrad = ctx.createLinearGradient(0, 0, w, h);
    veilGrad.addColorStop(0, 'rgba(252, 248, 240, 0.40)');
    veilGrad.addColorStop(0.55, 'rgba(248, 243, 232, 0.34)');
    veilGrad.addColorStop(1, 'rgba(244, 238, 224, 0.30)');
    ctx.fillStyle = veilGrad;
    ctx.fillRect(0, 0, w, h);

    if (!patternRef.current) {
      patternRef.current = createGlassinePattern(ctx);
    }
    if (patternRef.current) {
      ctx.globalAlpha = 0.65 * fadeOut;
      ctx.fillStyle = patternRef.current;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.globalAlpha = fadeOut;
    ctx.strokeStyle = 'rgba(255, 253, 248, 0.54)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
    ctx.restore();

    // 3. Curled-back translucent glassine flap (Region B) — translucent BOTH inside & out!
    const flapDepth = Math.max(
      14,
      (g.a.x - g.mx) * g.nx + (g.a.y - g.my) * g.ny
    );

    ctx.save();
    ctx.beginPath();
    ctx.rect(-18, -18, w + 36, h + 36);
    ctx.clip();

    // 3a. Soft drop shadow strictly OUTSIDE Region B via evenodd hole clip -> 0% opaque fill inside!
    ctx.save();
    ctx.beginPath();
    ctx.rect(-28, -28, w + 56, h + 56);
    if (g.mode === 'vertical') {
      const left = Math.min(g.a.x, g.mx);
      ctx.rect(left, 0, Math.abs(g.mx - g.a.x), h);
    } else {
      ctx.moveTo(g.d.x, g.d.y);
      ctx.quadraticCurveTo(g.ebMid.x, g.ebMid.y, g.b.x, g.b.y);
      ctx.lineTo(g.a.x, g.a.y);
      ctx.lineTo(g.k.x, g.k.y);
      ctx.quadraticCurveTo(g.hkMid.x, g.hkMid.y, g.i.x, g.i.y);
      ctx.closePath();
    }
    ctx.clip('evenodd');

    ctx.shadowColor = `rgba(34, 20, 8, ${(0.20 * fadeOut).toFixed(3)})`;
    ctx.shadowBlur = Math.min(18, 7 + g.curlDist * 0.045);
    ctx.shadowOffsetX = g.nx * 3;
    ctx.shadowOffsetY = g.ny * 4;
    traceFlapPath(ctx, g);
    ctx.fillStyle = 'rgba(0, 0, 0, 1)';
    ctx.fill();
    ctx.restore();

    // 3b. Translucent rolled glassine specular glaze across Region B
    ctx.save();
    traceFlapPath(ctx, g);
    ctx.clip();
    ctx.globalAlpha = fadeOut;

    const curlGrad = ctx.createLinearGradient(
      g.mx,
      g.my,
      g.mx + g.nx * flapDepth,
      g.my + g.ny * flapDepth
    );
    // Double-sided translucent tracing paper: subtle bend shade -> silky glassy highlight -> clear translucent tip
    curlGrad.addColorStop(0.0, 'rgba(170, 152, 128, 0.28)');
    curlGrad.addColorStop(0.10, 'rgba(248, 243, 234, 0.38)');
    curlGrad.addColorStop(0.22, 'rgba(255, 254, 250, 0.62)');
    curlGrad.addColorStop(0.38, 'rgba(252, 248, 240, 0.38)');
    curlGrad.addColorStop(0.72, 'rgba(248, 243, 232, 0.25)');
    curlGrad.addColorStop(0.94, 'rgba(244, 238, 226, 0.20)');
    curlGrad.addColorStop(1.0, 'rgba(255, 253, 248, 0.48)');
    ctx.fillStyle = curlGrad;
    ctx.fillRect(-w, -h, w * 3, h * 3);

    if (patternRef.current) {
      ctx.globalAlpha = 0.42 * fadeOut;
      ctx.fillStyle = patternRef.current;
      ctx.fillRect(-w, -h, w * 3, h * 3);
      ctx.globalAlpha = fadeOut;
    }

    // Soft curved cylindrical highlight band right along the Bezier spine d -> i
    const spineW = Math.min(20, Math.max(7, flapDepth * 0.26));
    const spineGrad = ctx.createLinearGradient(
      g.mx,
      g.my,
      g.mx + g.nx * spineW,
      g.my + g.ny * spineW
    );
    spineGrad.addColorStop(0, 'rgba(130, 102, 68, 0.14)');
    spineGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.50)');
    spineGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = spineGrad;
    ctx.fillRect(-w, -h, w * 3, h * 3);
    ctx.restore();

    // Delicate sunlit translucent edge rim around the curved glassine flap
    ctx.save();
    ctx.globalAlpha = fadeOut;
    traceFlapPath(ctx, g);
    ctx.strokeStyle = 'rgba(255, 253, 248, 0.72)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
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
        setSettledHidden(false);
        startAnimateTo(peelEndTip(s.w, s.h, s.corner, s.horizontalPull), 500, true);
      }
    } else {
      setSettledHidden(false);
      s.corner = 'br';
      s.horizontalPull = false;
      if (s.w >= 2) {
        if (keyChanged) {
          s.tip = { x: s.w * 0.72, y: s.h * 0.76 };
          s.progress = 0.12;
          startAnimateTo(restTip(s.w, s.h, 'br'), 280, false);
        } else {
          s.tip = { x: -s.w * 0.45, y: s.h * 0.52 };
          s.progress = 0.72;
          startAnimateTo(restTip(s.w, s.h, 'br'), 420, false);
        }
      } else {
        s.progress = 0;
      }
    }
  }, [photoKey, peeled, startAnimateTo]);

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
        s.tip = s.peeledProp ? peelEndTip(s.w, s.h, 'br') : restTip(s.w, s.h, 'br');
        s.progress = s.peeledProp ? 1 : 0;
      }
      drawFrame(s.tip.x, s.tip.y, s.progress, s.corner);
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
          const ease = s.animTargetPeel
            ? 1 - Math.pow(1 - tRaw, 2.6)
            : 1 - Math.pow(1 - tRaw, 3);

          // Graceful WeRead arc curvature when peeling off from a corner
          const arcSign = s.corner === 'tr' ? 1 : -1;
          const arcY = s.animTargetPeel && !s.horizontalPull
            ? Math.sin(tRaw * Math.PI) * Math.min(s.w, s.h) * 0.16 * arcSign
            : 0;
          s.tip = {
            x: s.animFrom.x + (s.animTo.x - s.animFrom.x) * ease,
            y: s.animFrom.y + (s.animTo.y - s.animFrom.y) * ease + arcY,
          };
          s.progress = s.animTargetPeel
            ? Math.max(progressFromTip(s.tip.x, s.tip.y, s.w, s.h, s.corner), ease)
            : progressFromTip(s.tip.x, s.tip.y, s.w, s.h, s.corner);

          drawFrame(s.tip.x, s.tip.y, s.progress, s.corner);

          if (tRaw >= 1) {
            s.animating = false;
            if (s.animTargetPeel) {
              s.progress = 1;
              drawFrame(s.tip.x, s.tip.y, 1, s.corner);
              setSettledHidden(true);
              if (!s.peeledProp) onPeelComplete();
            } else {
              s.progress = 0;
              s.corner = 'br';
              s.horizontalPull = false;
            }
          }
        } else if (!s.dragging && !s.peeledProp && !settledHidden) {
          const breathe = reduceMotion ? 0 : Math.sin(now * 0.0021) * 3.8;
          s.tip = restTip(s.w, s.h, 'br', breathe);
          s.progress = 0;
          drawFrame(s.tip.x, s.tip.y, 0, 'br');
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
    s.downLocalY = event.clientY - rect.top;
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
      if (Math.hypot(dx, dy) < 7) return;
      // Rightward swipe -> previous photo
      if (dx > 16 && dx > Math.abs(dy) * 1.4 && onSwipePrev) {
        s.dragMode = 'prev';
        return;
      }
      s.dragMode = 'peel';
      // WeRead / iReader zone selection:
      // Upper 35% -> top-right corner curl; middle band horizontal drag -> full vertical-axis page turn; lower zone -> bottom-right curl
      const relY = s.downLocalY / Math.max(1, s.h);
      if (relY < 0.35 || (dy > 14 && Math.abs(dy) > Math.abs(dx) * 0.9)) {
        s.corner = 'tr';
        s.horizontalPull = false;
      } else if (relY <= 0.65 && Math.abs(dy) < Math.abs(dx) * 0.55) {
        s.corner = 'br';
        s.horizontalPull = true;
      } else {
        s.corner = 'br';
        s.horizontalPull = false;
      }
    }

    if (s.dragMode === 'peel') {
      if (s.horizontalPull) {
        // Pure horizontal page turn from right edge anywhere in middle band (zero jump from any grab x)
        const tx = Math.min(s.w - 6, s.w - 22 + dx * 1.45);
        s.tip = { x: tx, y: s.h - 1 };
      } else if (s.corner === 'tr') {
        const start = restTip(s.w, s.h, 'tr');
        const tx = Math.min(s.w - 6, start.x + dx * 1.45);
        const ty = Math.max(4, Math.min(s.h - 8, start.y + dy * 1.25 + Math.max(0, -dx) * 0.2));
        s.tip = { x: tx, y: ty };
      } else {
        const start = restTip(s.w, s.h, 'br');
        const tx = Math.min(s.w - 6, start.x + dx * 1.45);
        const ty = Math.min(s.h - 4, Math.max(8, start.y + dy * 1.25 - Math.max(0, -dx) * 0.2));
        s.tip = { x: tx, y: ty };
      }
      s.progress = progressFromTip(s.tip.x, s.tip.y, s.w, s.h, s.corner);
      drawFrame(s.tip.x, s.tip.y, s.progress, s.corner);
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
      startAnimateTo(restTip(s.w, s.h, s.corner), 260, false);
      return;
    }

    if (s.dragMode === 'prev') {
      if (dx > 48 && onSwipePrev) {
        onHaptic?.();
        onSwipePrev();
      }
      return;
    }

    // Tap anywhere on the sheet -> smooth WeRead curved page flip off the spine
    if (moved < 12 && elapsed < 360) {
      onHaptic?.();
      s.corner = s.downLocalY < s.h * 0.35 ? 'tr' : 'br';
      s.horizontalPull = false;
      s.tip = restTip(s.w, s.h, s.corner);
      startAnimateTo(peelEndTip(s.w, s.h, s.corner, false), 560, true);
      return;
    }

    if (s.progress >= 0.22 || s.velX < -0.42) {
      onHaptic?.();
      const remaining = Math.max(0.18, 1 - s.progress);
      startAnimateTo(
        peelEndTip(s.w, s.h, s.corner, s.horizontalPull),
        Math.round(220 + remaining * 300),
        true
      );
    } else {
      startAnimateTo(restTip(s.w, s.h, s.corner), 280, false);
    }
  };

  if (settledHidden && peeled) return null;

  return (
    <div
      ref={wrapRef}
      className="vt-vellum-curl"
      role="button"
      tabIndex={peeled ? -1 : 0}
      aria-label="硫酸纸保护膜"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={e => finishPointer(e, false)}
      onPointerCancel={e => finishPointer(e, true)}
      onKeyDown={e => {
        if ((e.key === 'Enter' || e.key === ' ') && !peeled) {
          e.preventDefault();
          onHaptic?.();
          const s = stateRef.current;
          s.corner = 'br';
          s.horizontalPull = false;
          startAnimateTo(peelEndTip(s.w, s.h, 'br', false), 560, true);
        }
      }}
    >
      <div ref={frostRef} className="vt-vellum-curl__frost" aria-hidden="true" />
      <div ref={flapFrostRef} className="vt-vellum-curl__flap-frost" aria-hidden="true" />
      <canvas ref={canvasRef} className="vt-vellum-curl__canvas" aria-hidden="true" />
    </div>
  );
}
