import { useEffect, useRef } from 'react';

export type ShredderPayload = {
  id: string;
  src: string;
  /** Photo bounding box relative to the stage container. */
  rect: { left: number; top: number; width: number; height: number };
};

type Vec2 = { x: number; y: number };

type Shard = {
  /** Vertices in photo-local coordinates (0..pW, 0..pH). */
  pts: [Vec2, Vec2, Vec2];
  cx: number;
  cy: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  rotSpeed: number;
  tiltXSpeed: number;
  tiltYSpeed: number;
  tiltPhase: number;
  delay: number;
  distNorm: number;
  glint: number;
};

type Dust = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
  tone: string;
};

const COLS = 5;
const ROWS = 6;
const DURATION_MS = 780;

function seeded(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * High-DPI Canvas2D organic shatter / fractured-shard disintegration effect:
 * - Builds a jittered non-uniform triangular polygon mesh (60 irregular shards, zero straight grid bars)
 * - Phase 1 (0–100ms): radial hairline fracture veins race from the upper swipe impact epicenter
 * - Phase 2 (100–780ms): real photo polygons burst apart with 3D tumble foreshortening, beveled edge
 *   specular glints, air drag, gravity, and fine sparkling micro-fragments
 */
export default function PaperShredderOverlay({
  payload,
  onDone,
}: {
  payload: ShredderPayload;
  onDone?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const stageW = parent.clientWidth || window.innerWidth;
    const stageH = parent.clientHeight || window.innerHeight;
    canvas.width = Math.max(1, Math.round(stageW * dpr));
    canvas.height = Math.max(1, Math.round(stageH * dpr));
    canvas.style.width = `${stageW}px`;
    canvas.style.height = `${stageH}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { left: pLeft, top: pTop, width: pW, height: pH } = payload.rect;
    const seedBase = payload.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17);

    // Impact epicenter sits slightly above center, matching the upward swipe-to-shred gesture
    const epiX = pW * (0.44 + seeded(seedBase + 1) * 0.12);
    const epiY = pH * (0.28 + seeded(seedBase + 2) * 0.12);
    const maxDist = Math.max(1, Math.hypot(Math.max(epiX, pW - epiX), Math.max(epiY, pH - epiY)));

    // Build heavily jittered vertex lattice so every shard is an organic, irregular jagged polygon
    const grid: Vec2[][] = [];
    const cellW = pW / COLS;
    const cellH = pH / ROWS;
    for (let r = 0; r <= ROWS; r++) {
      const row: Vec2[] = [];
      for (let c = 0; c <= COLS; c++) {
        const idx = r * (COLS + 1) + c;
        let x = c * cellW;
        let y = r * cellH;
        const rx = seeded(seedBase + idx * 3.17) - 0.5;
        const ry = seeded(seedBase + idx * 5.41 + 11) - 0.5;
        if (c > 0 && c < COLS) x += rx * cellW * 0.78;
        if (r > 0 && r < ROWS) y += ry * cellH * 0.78;
        // Gently pull interior vertices slightly toward the impact zone for sharper central fractures
        if (c > 0 && c < COLS && r > 0 && r < ROWS) {
          const dx = epiX - x;
          const dy = epiY - y;
          const pull = 0.08 * Math.exp(-Math.hypot(dx, dy) / (maxDist * 0.55));
          x += dx * pull;
          y += dy * pull;
        }
        row.push({ x, y });
      }
      grid.push(row);
    }

    const shards: Shard[] = [];
    const pushTriangle = (a: Vec2, b: Vec2, c: Vec2, k: number) => {
      const cx = (a.x + b.x + c.x) / 3;
      const cy = (a.y + b.y + c.y) / 3;
      const dx = cx - epiX;
      const dy = cy - epiY;
      const dist = Math.hypot(dx, dy);
      const distNorm = Math.min(1, dist / maxDist);
      const dirX = dist > 1 ? dx / dist : (seeded(seedBase + k * 7) - 0.5);
      const dirY = dist > 1 ? dy / dist : -1;

      const r1 = seeded(seedBase + k * 13.3 + 3);
      const r2 = seeded(seedBase + k * 19.7 + 7);
      const r3 = seeded(seedBase + k * 29.1 + 13);

      // Radial burst + upward swipe carry-through + organic scatter
      const burst = (195 + (1 - distNorm) * 210) * (0.68 + r1 * 0.65);
      const vx = dirX * burst + (r2 - 0.5) * 140;
      const vy = dirY * burst * 0.85 - (110 + (1 - distNorm) * 135) + (r3 - 0.5) * 90;

      shards.push({
        pts: [a, b, c],
        cx,
        cy,
        vx,
        vy,
        gravity: 780 + r2 * 480,
        drag: 0.7 + r3 * 1.15,
        rotSpeed: (r1 > 0.5 ? 1 : -1) * (3.2 + r2 * 6.8),
        tiltXSpeed: (r2 > 0.5 ? 1 : -1) * (3.6 + r3 * 5.8),
        tiltYSpeed: (r3 > 0.5 ? 1 : -1) * (4.1 + r1 * 6.2),
        tiltPhase: r1 * Math.PI * 2,
        delay: distNorm * 0.085 + r3 * 0.025,
        distNorm,
        glint: 0.35 + r2 * 0.65,
      });
    };

    let triIndex = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const tl = grid[r][c];
        const tr = grid[r][c + 1];
        const bl = grid[r + 1][c];
        const br = grid[r + 1][c + 1];
        const flip = seeded(seedBase + (r * COLS + c) * 9.3) > 0.5;
        if (flip) {
          pushTriangle(tl, tr, br, triIndex++);
          pushTriangle(tl, br, bl, triIndex++);
        } else {
          pushTriangle(tl, tr, bl, triIndex++);
          pushTriangle(tr, br, bl, triIndex++);
        }
      }
    }

    // Sparkling micro-fragments & paper/glass dust along fracture lines
    const tones = [
      'rgba(255,250,242,0.92)',
      'rgba(255,214,194,0.86)',
      'rgba(232,238,235,0.82)',
      'rgba(255,156,126,0.75)',
    ];
    const dust: Dust[] = Array.from({ length: 42 }, (_, i) => {
      const s = shards[i % shards.length];
      const ang = seeded(seedBase + i * 17.3) * Math.PI * 2;
      const spd = 85 + seeded(seedBase + i * 23.1) * 260;
      return {
        x: pLeft + s.cx + (seeded(seedBase + i * 4.7) - 0.5) * 18,
        y: pTop + s.cy + (seeded(seedBase + i * 8.9) - 0.5) * 18,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 95,
        size: 1.5 + seeded(seedBase + i * 11.1) * 3.4,
        rot: ang,
        vrot: (seeded(seedBase + i * 6.3) - 0.5) * 16,
        life: 0,
        maxLife: 0.38 + seeded(seedBase + i * 14.9) * 0.34,
        tone: tones[i % tones.length],
      };
    });

    const img = new Image();
    img.crossOrigin = 'anonymous';
    let loaded = false;
    let raf = 0;
    let startTime = 0;
    let lastTime = 0;
    let finished = false;

    const tick = (now: number) => {
      if (!startTime) {
        startTime = now;
        lastTime = now;
      }
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const elapsed = now - startTime;
      const u = Math.min(1, elapsed / DURATION_MS);

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, stageW, stageH);

      const crackPhase = u < 0.14 ? u / 0.14 : 1;

      if (loaded && img.naturalWidth > 0 && img.naturalHeight > 0) {
        // Compute cover/contain drawing coordinates matching the photo's natural aspect
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;

        for (const s of shards) {
          const activeU = Math.max(0, (u - s.delay) / Math.max(0.01, 1 - s.delay));

          if (activeU <= 0.04) {
            // Still momentarily intact before the fracture wave reaches this shard
            const recoilY = -5 * Math.sin(Math.min(1, u / 0.12) * Math.PI);
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(pLeft + s.pts[0].x, pTop + s.pts[0].y + recoilY);
            ctx.lineTo(pLeft + s.pts[1].x, pTop + s.pts[1].y + recoilY);
            ctx.lineTo(pLeft + s.pts[2].x, pTop + s.pts[2].y + recoilY);
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(img, 0, 0, iw, ih, pLeft, pTop + recoilY, pW, pH);
            ctx.restore();

            // Glowing fracture crack veins racing outward from the impact zone
            if (crackPhase > 0.05) {
              const crackAlpha = Math.max(0, (1 - s.distNorm * 0.55) * Math.sin(crackPhase * Math.PI) * 0.85);
              if (crackAlpha > 0.02) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(pLeft + s.pts[0].x, pTop + s.pts[0].y + recoilY);
                ctx.lineTo(pLeft + s.pts[1].x, pTop + s.pts[1].y + recoilY);
                ctx.lineTo(pLeft + s.pts[2].x, pTop + s.pts[2].y + recoilY);
                ctx.closePath();
                ctx.strokeStyle = `rgba(255,246,236,${crackAlpha.toFixed(3)})`;
                ctx.lineWidth = 1.25;
                ctx.stroke();
                ctx.restore();
              }
            }
            continue;
          }

          // Shattered & flying in 3D space
          const t = activeU * (DURATION_MS / 1000);
          const dragFactor = (1 - Math.exp(-s.drag * t)) / s.drag;
          const dx = s.vx * dragFactor;
          const dy = s.vy * dragFactor + 0.5 * s.gravity * t * t;
          const rot = s.rotSpeed * t;

          // Simulated 3D tumble foreshortening
          const cosY = Math.cos(s.tiltYSpeed * t + s.tiltPhase);
          const cosX = Math.cos(s.tiltXSpeed * t + s.tiltPhase * 0.7);
          const scaleX = (cosY >= 0 ? 1 : -1) * Math.max(0.24, Math.abs(cosY));
          const scaleY = (cosX >= 0 ? 1 : -1) * Math.max(0.28, Math.abs(cosX));
          const shrink = Math.max(0.32, 1 - activeU * 0.42);
          const alpha = activeU < 0.58 ? 1 : Math.max(0, 1 - (activeU - 0.58) / 0.42);
          if (alpha <= 0.01) continue;

          const worldCx = pLeft + s.cx + dx;
          const worldCy = pTop + s.cy + dy;
          if (worldCy > stageH + 140 || worldCy < -160 || worldCx < -160 || worldCx > stageW + 160) continue;

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(worldCx, worldCy);
          ctx.rotate(rot);
          ctx.scale(scaleX * shrink, scaleY * shrink);

          // Shard polygon in local-centroid space
          ctx.beginPath();
          ctx.moveTo(s.pts[0].x - s.cx, s.pts[0].y - s.cy);
          ctx.lineTo(s.pts[1].x - s.cx, s.pts[1].y - s.cy);
          ctx.lineTo(s.pts[2].x - s.cx, s.pts[2].y - s.cy);
          ctx.closePath();

          ctx.save();
          ctx.clip();
          ctx.drawImage(img, 0, 0, iw, ih, -s.cx, -s.cy, pW, pH);

          // Subtle directional shading as the shard tilts toward/away from the light
          const tiltLight = (1 - Math.abs(cosY * cosX)) * 0.28;
          if (tiltLight > 0.03) {
            ctx.fillStyle = cosY > 0
              ? `rgba(255,252,246,${(tiltLight * s.glint).toFixed(3)})`
              : `rgba(12,16,15,${(tiltLight * 0.85).toFixed(3)})`;
            ctx.fillRect(-s.cx, -s.cy, pW, pH);
          }
          ctx.restore();

          // Crisp fractured-edge rim highlight (gives a tactile torn-paper / crystal shard finish)
          const edgeLight = 0.28 + (1 - Math.abs(cosY)) * 0.55;
          ctx.strokeStyle = `rgba(255,248,238,${(edgeLight * alpha).toFixed(3)})`;
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.restore();
        }
      } else {
        // Fallback abstract geometric shards if the image hasn't decoded yet
        const alpha = Math.max(0, 1 - u);
        for (const s of shards) {
          const t = u * (DURATION_MS / 1000);
          const dx = s.vx * t * 0.7;
          const dy = s.vy * t * 0.7 + 0.5 * s.gravity * t * t;
          ctx.save();
          ctx.globalAlpha = alpha * 0.85;
          ctx.translate(pLeft + s.cx + dx, pTop + s.cy + dy);
          ctx.rotate(s.rotSpeed * t);
          ctx.beginPath();
          ctx.moveTo(s.pts[0].x - s.cx, s.pts[0].y - s.cy);
          ctx.lineTo(s.pts[1].x - s.cx, s.pts[1].y - s.cy);
          ctx.lineTo(s.pts[2].x - s.cx, s.pts[2].y - s.cy);
          ctx.closePath();
          ctx.fillStyle = '#dce0dc';
          ctx.fill();
          ctx.restore();
        }
      }

      // Brief warm shockwave glow at the impact point right as the photo shatters
      if (u < 0.22) {
        const ringU = u / 0.22;
        const radius = 14 + ringU * Math.min(pW, pH) * 0.42;
        const ringAlpha = (1 - ringU) * 0.42;
        ctx.save();
        ctx.beginPath();
        ctx.arc(pLeft + epiX, pTop + epiY, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,214,192,${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.8, 3.2 * (1 - ringU));
        ctx.stroke();
        ctx.restore();
      }

      // Flying micro-fragments & sparkling dust motes
      if (u > 0.04) {
        for (const d of dust) {
          d.life += dt;
          if (d.life >= d.maxLife) continue;
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          d.vx *= Math.max(0.88, 1 - dt * 2.2);
          d.vy += 680 * dt;
          d.rot += d.vrot * dt;
          const fade = Math.max(0, 1 - d.life / d.maxLife);
          ctx.save();
          ctx.globalAlpha = fade;
          ctx.translate(d.x, d.y);
          ctx.rotate(d.rot);
          ctx.fillStyle = d.tone;
          // Draw tiny diamond/triangle micro-flakes instead of squares
          ctx.beginPath();
          ctx.moveTo(0, -d.size);
          ctx.lineTo(d.size * 0.75, 0);
          ctx.lineTo(0, d.size * 0.85);
          ctx.lineTo(-d.size * 0.65, 0.15 * d.size);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }

      // Draw the horizontal brushed-gunmetal shredder feed slot across the top during shatter
      {
        const headW = Math.min(stageW - 24, Math.max(pW + 22, 220));
        const headLeft = (stageW - headW) * 0.5;
        const headH = 26;
        const slotY = Math.max(20, Math.min(pTop + 4, 48));
        const yTop = slotY - headH * 0.5;
        const headAlpha = u < 0.72 ? 1 : Math.max(0, 1 - (u - 0.72) / 0.28);
        if (headAlpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = headAlpha;
          const dropGrad = ctx.createLinearGradient(0, yTop + headH, 0, yTop + headH + 18);
          dropGrad.addColorStop(0, 'rgba(0,0,0,0.48)');
          dropGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = dropGrad;
          ctx.fillRect(headLeft + 6, yTop + headH - 2, headW - 12, 18);

          ctx.beginPath();
          ctx.roundRect(headLeft, yTop, headW, headH, 8);
          const bodyGrad = ctx.createLinearGradient(0, yTop, 0, yTop + headH);
          bodyGrad.addColorStop(0, '#444b49');
          bodyGrad.addColorStop(0.24, '#2d3331');
          bodyGrad.addColorStop(0.76, '#1a1e1d');
          bodyGrad.addColorStop(1, '#111413');
          ctx.fillStyle = bodyGrad;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.22)';
          ctx.lineWidth = 1;
          ctx.stroke();

          const mouthX = headLeft + 14;
          const mouthW = headW - 28;
          const mouthH = 6;
          const mouthY = slotY - mouthH * 0.5 + 1;
          ctx.beginPath();
          ctx.roundRect(mouthX, mouthY, mouthW, mouthH, 3);
          ctx.fillStyle = '#060807';
          ctx.fill();

          ctx.strokeStyle = 'rgba(255,216,192,0.34)';
          ctx.lineWidth = 1;
          for (let tx = mouthX + 10; tx < mouthX + mouthW - 6; tx += 12) {
            ctx.beginPath();
            ctx.moveTo(tx, mouthY + 1);
            ctx.lineTo(tx, mouthY + mouthH - 1);
            ctx.stroke();
          }

          const pulse = 0.72 + 0.28 * Math.sin((elapsed / 1000) * 40);
          const ledX = headLeft + headW - 10;
          const ledY = yTop + 8;
          ctx.beginPath();
          ctx.arc(ledX, ledY, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255,90,58,${pulse.toFixed(3)})`;
          ctx.fill();
          ctx.beginPath();
          ctx.arc(ledX, ledY, 6, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255,90,58,${(pulse * 0.28).toFixed(3)})`;
          ctx.fill();
          ctx.restore();
        }
      }

      ctx.restore();

      if (u < 1) {
        raf = requestAnimationFrame(tick);
      } else if (!finished) {
        finished = true;
        doneRef.current?.();
      }
    };

    img.onload = () => {
      loaded = true;
    };
    img.src = payload.src;
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
    };
  }, [payload]);

  return <canvas ref={canvasRef} className="photo-viewer__shred-canvas" aria-hidden="true" />;
}
