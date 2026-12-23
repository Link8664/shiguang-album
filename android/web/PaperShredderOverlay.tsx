import { useEffect, useRef } from 'react';

export type ShredderPayload = {
  id: string;
  src: string;
  /** Photo bounding box relative to the stage container. */
  rect: { left: number; top: number; width: number; height: number };
};

type Strip = {
  index: number;
  vx: number;
  vy: number;
  gravity: number;
  phase: number;
  freq: number;
  amp: number;
  twistSpeed: number;
  twistPhase: number;
  delay: number;
  curlBias: number;
};

type Speck = {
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

const STRIP_COUNT = 18;
const DURATION_MS = 860;

/**
 * High-DPI Canvas2D physical paper shredder effect:
 * - Brushed metallic cutter head with dark recessed intake jaw and active amber LED
 * - Feeds the real photo into the slot with subtle roller micro-vibration
 * - Outputs 18 independent bending, twisting, cut-edge-lit photo ribbons under gravity
 * - Emits fine paper-fiber confetti specks along the blade teeth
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
    // Place the metallic shredder head across the upper third of the photo frame so the photo
    // visually feeds into the slot and cascades downward as curling shredded ribbons.
    const slotY = Math.max(36, Math.min(stageH * 0.36, pTop + pH * 0.24));
    const headPad = 24;
    const headLeft = Math.max(10, pLeft - headPad);
    const headRight = Math.min(stageW - 10, pLeft + pW + headPad);
    const headW = Math.max(120, headRight - headLeft);
    const headH = 26;

    // Seed deterministic per-strip physical variation
    const strips: Strip[] = Array.from({ length: STRIP_COUNT }, (_, i) => {
      const centerNorm = (i / (STRIP_COUNT - 1)) * 2 - 1; // -1 .. +1
      const jitter = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
      const rand = jitter - Math.floor(jitter);
      const jitter2 = Math.sin(i * 78.233 + 1.732) * 19341.23;
      const rand2 = jitter2 - Math.floor(jitter2);
      return {
        index: i,
        vx: centerNorm * (26 + rand * 38) + (rand2 - 0.5) * 22,
        vy: 30 + rand * 48,
        gravity: 560 + rand2 * 360,
        phase: rand * Math.PI * 2,
        freq: 6.5 + rand2 * 4.5,
        amp: 3.5 + rand * 5.2,
        twistSpeed: (rand > 0.5 ? 1 : -1) * (2.6 + rand2 * 3.4),
        twistPhase: rand2 * Math.PI,
        delay: rand * 0.06,
        curlBias: centerNorm * 14 + (rand - 0.5) * 12,
      };
    });

    const specks: Speck[] = [];
    const tones = ['rgba(255,252,244,0.92)', 'rgba(235,228,212,0.85)', 'rgba(210,198,176,0.78)'];

    const img = new Image();
    img.crossOrigin = 'anonymous';
    let loaded = false;
    let raf = 0;
    let startTime = 0;
    let lastTime = 0;
    let finished = false;

    const spawnSpecks = (count: number) => {
      for (let k = 0; k < count; k++) {
        specks.push({
          x: pLeft + Math.random() * pW,
          y: slotY + 4 + (Math.random() - 0.5) * 6,
          vx: (Math.random() - 0.5) * 110,
          vy: 25 + Math.random() * 95,
          size: 1.6 + Math.random() * 2.8,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 14,
          life: 0,
          maxLife: 0.36 + Math.random() * 0.34,
          tone: tones[k % tones.length],
        });
      }
    };

    const drawCutterHead = (alpha: number, feedActive: boolean, tSec: number) => {
      if (alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      const yTop = slotY - headH * 0.5;
      const r = 9;

      // Soft cast shadow onto the emerging ribbons below
      const dropGrad = ctx.createLinearGradient(0, yTop + headH, 0, yTop + headH + 22);
      dropGrad.addColorStop(0, 'rgba(0,0,0,0.52)');
      dropGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = dropGrad;
      ctx.fillRect(headLeft + 6, yTop + headH - 2, headW - 12, 22);

      // Brushed gunmetal housing body
      ctx.beginPath();
      ctx.roundRect(headLeft, yTop, headW, headH, r);
      const bodyGrad = ctx.createLinearGradient(0, yTop, 0, yTop + headH);
      bodyGrad.addColorStop(0, '#444b49');
      bodyGrad.addColorStop(0.22, '#2d3331');
      bodyGrad.addColorStop(0.72, '#1a1e1d');
      bodyGrad.addColorStop(1, '#111413');
      ctx.fillStyle = bodyGrad;
      ctx.fill();

      // Top brushed highlight bevel
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Recessed dark steel blade slot mouth
      const slotInset = 14;
      const mouthX = headLeft + slotInset;
      const mouthW = headW - slotInset * 2;
      const mouthH = 6;
      const mouthY = slotY - mouthH / 2 + 2;
      ctx.beginPath();
      ctx.roundRect(mouthX, mouthY, mouthW, mouthH, 3);
      ctx.fillStyle = '#060807';
      ctx.fill();

      // Subtle metallic teeth glints inside the mouth
      ctx.strokeStyle = feedActive ? 'rgba(255,220,196,0.34)' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      for (let i = 1; i < STRIP_COUNT; i++) {
        const tx = pLeft + (pW * i) / STRIP_COUNT;
        if (tx > mouthX + 3 && tx < mouthX + mouthW - 3) {
          ctx.beginPath();
          ctx.moveTo(tx, mouthY + 1);
          ctx.lineTo(tx, mouthY + mouthH - 1);
          ctx.stroke();
        }
      }

      // Active cutter status LED (warm crimson/amber pulse while shredding)
      const ledX = headRight - 10;
      const ledY = yTop + 8;
      const pulse = feedActive ? 0.72 + 0.28 * Math.sin(tSec * 42) : 0.25;
      ctx.beginPath();
      ctx.arc(ledX, ledY, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = feedActive ? `rgba(255,96,64,${pulse})` : 'rgba(130,150,142,0.5)';
      ctx.fill();
      if (feedActive) {
        ctx.beginPath();
        ctx.arc(ledX, ledY, 6, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,96,64,${pulse * 0.28})`;
        ctx.fill();
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      if (!startTime) {
        startTime = now;
        lastTime = now;
        spawnSpecks(18);
      }
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const elapsed = now - startTime;
      const u = Math.min(1, elapsed / DURATION_MS);
      const tSec = elapsed / 1000;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, stageW, stageH);

      // Feed progression: photo smoothly feeds through the cutter slot during u in [0.04 .. 0.62]
      const feedRaw = Math.max(0, Math.min(1, (u - 0.03) / 0.56));
      const feed = 1 - Math.pow(1 - feedRaw, 1.65);
      const feedActive = feedRaw > 0.01 && feedRaw < 0.98;
      if (feedActive && Math.random() < 0.55) spawnSpecks(2);

      // Cutter head fades in quickly, holds firm, then glides away cleanly at the end
      const headAlpha = u < 0.12 ? u / 0.12 : u > 0.80 ? Math.max(0, (1 - u) / 0.20) : 1;

      if (loaded && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        // Compute cover/contain source rect matching PhotoViewer's object-fit: contain box (pW x pH)
        const srcW = iw;
        const srcH = ih;

        // 1) UPPER UNSHREDDED PHOTO FEEDING INTO THE SLOT (drawn above slotY, shrinking upward into the jaw)
        const remainingFrac = 1 - feed;
        if (remainingFrac > 0.005) {
          const jitterX = feedActive ? (Math.sin(tSec * 95) * 0.75) : 0;
          const visibleH = pH * remainingFrac;
          const drawTop = slotY - visibleH;
          const srcBottomH = srcH * remainingFrac;
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, stageW, slotY + 2);
          ctx.clip();

          // Soft shadow under the feeding photo
          ctx.shadowColor = 'rgba(0,0,0,0.34)';
          ctx.shadowBlur = 16;
          ctx.shadowOffsetY = 6;
          ctx.drawImage(
            img,
            0, 0, srcW, srcBottomH,
            pLeft + jitterX, drawTop, pW, visibleH,
          );
          ctx.shadowColor = 'transparent';

          // Subtle intake shadow gradient right above the metallic blade mouth
          const intakeShade = ctx.createLinearGradient(0, slotY - 18, 0, slotY + 2);
          intakeShade.addColorStop(0, 'rgba(0,0,0,0)');
          intakeShade.addColorStop(1, 'rgba(0,0,0,0.36)');
          ctx.fillStyle = intakeShade;
          ctx.fillRect(pLeft + jitterX, slotY - 18, pW, 20);
          ctx.restore();
        }

        // 2) EMERGING 18 SHREDDED RIBBONS BELOW THE SLOT (with bending wave, 3D twist, and gravity drop)
        if (feed > 0.005) {
          const stripW = pW / STRIP_COUNT;
          const srcStripW = srcW / STRIP_COUNT;
          const releasedTime = Math.max(0, (u - 0.42) * (DURATION_MS / 1000));
          const ribbonAlpha = u > 0.72 ? Math.max(0, 1 - (u - 0.72) / 0.28) : 1;

          ctx.save();
          ctx.beginPath();
          ctx.rect(0, slotY + 1, stageW, stageH - slotY);
          ctx.clip();

          for (const s of strips) {
            const localFeed = Math.max(0, Math.min(1, (feed - s.delay) / (1 - s.delay)));
            if (localFeed <= 0.01) continue;

            const ribbonH = pH * localFeed;
            const dropT = Math.max(0, releasedTime - s.delay * 0.35);
            const dropY = s.vy * dropT + 0.5 * s.gravity * dropT * dropT;
            const driftX = s.vx * dropT + s.curlBias * localFeed * 0.45;
            const topY = slotY + 2 + dropY;

            // Divide each ribbon into 6 vertical curl segments so it waves like real paper instead of a stiff plank!
            const segs = 6;
            const segH = ribbonH / segs;
            const srcRibbonH = srcH * localFeed;
            const srcStartY = srcH - srcRibbonH;
            const srcSegH = srcRibbonH / segs;

            for (let seg = 0; seg < segs; seg++) {
              const segFrac = seg / segs; // 0 near cutter -> 1 at loose dangling tip
              const curlWeight = segFrac * segFrac;
              const waveX = Math.sin(tSec * s.freq + s.phase + seg * 0.68) * s.amp * (0.25 + curlWeight);
              const twist = Math.cos(tSec * s.twistSpeed + s.twistPhase + seg * 0.42);
              const perspScale = 0.62 + 0.38 * Math.abs(twist);
              const drawW = Math.max(1.5, (stripW - 1.1) * perspScale);
              const cx = pLeft + s.index * stripW + stripW * 0.5 + driftX * (0.35 + segFrac * 0.75) + waveX;
              const sy = topY + seg * segH;

              if (sy > stageH + 24) continue;
              ctx.save();
              ctx.globalAlpha = ribbonAlpha * (0.94 - segFrac * 0.08);
              ctx.drawImage(
                img,
                s.index * srcStripW,
                srcStartY + seg * srcSegH,
                srcStripW,
                Math.max(1, srcSegH + 0.6),
                cx - drawW * 0.5,
                sy,
                drawW,
                segH + 0.9,
              );

              // Subtle 3D shading + crisp white paper cut-edge highlight
              const shade = (1 - perspScale) * 0.38;
              if (shade > 0.02) {
                ctx.fillStyle = twist >= 0 ? `rgba(255,250,240,${shade * 0.45})` : `rgba(10,14,12,${shade})`;
                ctx.fillRect(cx - drawW * 0.5, sy, drawW, segH + 0.8);
              }
              ctx.fillStyle = 'rgba(255,252,244,0.38)';
              ctx.fillRect(cx - drawW * 0.5, sy, 0.9, segH + 0.5);
              ctx.restore();
            }
          }
          ctx.restore();
        }
      }

      // 3) PAPER FIBER DUST / CONFETTI SPECKS
      for (let i = specks.length - 1; i >= 0; i--) {
        const sp = specks[i];
        sp.life += dt;
        if (sp.life >= sp.maxLife) {
          specks.splice(i, 1);
          continue;
        }
        sp.vy += 380 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.rot += sp.vrot * dt;
        const a = 1 - sp.life / sp.maxLife;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(sp.x, sp.y);
        ctx.rotate(sp.rot);
        ctx.fillStyle = sp.tone;
        ctx.fillRect(-sp.size * 0.5, -sp.size * 0.35, sp.size, sp.size * 0.7);
        ctx.restore();
      }

      // 4) BRUSHED METALLIC CUTTER HEAD ON TOP OF THE SLOT
      drawCutterHead(headAlpha, feedActive, tSec);

      ctx.restore();

      if (u < 1) {
        raf = requestAnimationFrame(tick);
      } else if (!finished) {
        finished = true;
        doneRef.current?.();
      }
    };

    img.onload = () => { loaded = true; };
    img.src = payload.src;
    if (img.complete && img.naturalWidth > 0) loaded = true;
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
    };
  }, [payload.id]);

  return (
    <canvas
      ref={canvasRef}
      className="photo-viewer__shred-canvas"
      aria-hidden="true"
    />
  );
}
