import React, { useEffect, useRef } from 'react';

/**
 * Full-screen HTML5 Canvas Paper Burn transition shown after valid Login or Sign Up.
 * Renders a textured aged-parchment sheet that ignites at center with charred soot,
 * roaring golden-orange flames, and rising embers as it burns away to reveal the dashboard.
 */
export function PaperBurnOverlay({ active, onComplete }) {
  const canvasRef = useRef(null);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (!active) {
      completedRef.current = false;
      return;
    }

    const finish = () => {
      if (!completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current?.();
      }
    };

    const canvas = canvasRef.current;
    if (!canvas) {
      finish();
      return;
    }
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxRadius = Math.hypot(cx, cy) * 1.32;

    const POINTS = 140;
    const noiseA = Array.from({ length: POINTS }, (_, i) =>
      Math.sin(i * 0.65) * 0.09 + Math.cos(i * 1.85) * 0.06 + Math.sin(i * 3.9) * 0.035
    );

    const sparks = [];
    const durationMs = 1150;
    const startTime = performance.now();
    let rafId = 0;

    const drawFrame = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Slight ignition flash first (0..0.12), then rapid jagged burn expansion
      const burnProgress = Math.max(0, (progress - 0.06) / 0.94);
      const eased = burnProgress * burnProgress * (3 - 2 * burnProgress);
      const baseRadius = 10 + eased * maxRadius;

      ctx.clearRect(0, 0, w, h);

      // 1. Warm aged-parchment paper sheet covering the viewport
      ctx.save();
      const paperGrad = ctx.createRadialGradient(cx, cy, Math.max(12, baseRadius * 0.7), cx, cy, maxRadius);
      paperGrad.addColorStop(0, '#ead8b8');
      paperGrad.addColorStop(0.55, '#d6bc92');
      paperGrad.addColorStop(0.88, '#a67f53');
      paperGrad.addColorStop(1, '#5c3d24');
      ctx.fillStyle = paperGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle paper fiber grain & horizontal ledger lines
      ctx.strokeStyle = 'rgba(92, 61, 36, 0.14)';
      ctx.lineWidth = 1;
      for (let y = 16; y < h; y += 26) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Compute ragged organic burning edge points
      const pts = [];
      for (let i = 0; i < POINTS; i++) {
        const angle = (i / POINTS) * Math.PI * 2;
        const wobble = 1 + noiseA[i] + Math.sin(elapsed * 0.018 + i * 0.85) * 0.032;
        const r = Math.max(6, baseRadius * wobble);
        pts.push({
          x: cx + Math.cos(angle) * r,
          y: cy + Math.sin(angle) * r,
        });
      }

      const traceContour = (scale = 1) => {
        ctx.beginPath();
        for (let i = 0; i < POINTS; i++) {
          const p = pts[i];
          const px = cx + (p.x - cx) * scale;
          const py = cy + (p.y - cy) * scale;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      };

      // 2. Outer toasted sepia ring & dark charred ash border
      traceContour(1.09);
      ctx.strokeStyle = 'rgba(120, 53, 15, 0.65)';
      ctx.lineWidth = 44;
      ctx.stroke();

      traceContour(1.04);
      ctx.strokeStyle = 'rgba(17, 12, 9, 0.96)';
      ctx.lineWidth = 26;
      ctx.stroke();

      // 3. Burn through the interior hole to reveal the dark workspace underneath
      ctx.globalCompositeOperation = 'destination-out';
      traceContour(1.0);
      ctx.fillStyle = '#000';
      ctx.fill();
      ctx.restore();

      // 4. Multi-layer glowing flame rim around the jagged opening
      if (progress < 0.97) {
        ctx.save();
        traceContour(1.018);
        ctx.strokeStyle = 'rgba(234, 88, 12, 0.92)';
        ctx.lineWidth = 14;
        ctx.shadowColor = '#f97316';
        ctx.shadowBlur = 26;
        ctx.stroke();

        traceContour(1.005);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.98)';
        ctx.lineWidth = 5;
        ctx.shadowColor = '#fef08a';
        ctx.shadowBlur = 16;
        ctx.stroke();

        traceContour(1.0);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();
      }

      // 5. Rising glowing embers & ash sparks
      if (progress < 0.88) {
        for (let s = 0; s < 8; s++) {
          const p = pts[Math.floor(Math.random() * POINTS)];
          if (p.x >= -30 && p.x <= w + 30 && p.y >= -30 && p.y <= h + 30) {
            sparks.push({
              x: p.x,
              y: p.y,
              vx: (Math.random() - 0.5) * 120,
              vy: -80 - Math.random() * 180,
              size: 1.8 + Math.random() * 3.2,
              life: 1.0,
            });
          }
        }
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.x += sp.vx * 0.016;
        sp.y += sp.vy * 0.016;
        sp.vy -= 2.5;
        sp.life -= 0.028;
        if (sp.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.fillStyle = sp.life > 0.45 ? `rgba(254, 240, 138, ${sp.life})` : `rgba(249, 115, 22, ${sp.life})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
      }

      if (progress < 1) {
        rafId = requestAnimationFrame(drawFrame);
      } else {
        finish();
      }
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafId);
  }, [active]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[100] pointer-events-none w-screen h-screen"
    />
  );
}

/**
 * Full-screen HTML5 Canvas Glass Shatter transition when switching modules.
 * Flashes a frosted glass pane with bright spiderweb cracks, then explodes into
 * glossy tumbling polygonal shards without blocking interaction.
 */
export function GlassShatterOverlay({ triggerKey }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!triggerKey) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const ox = w * (w >= 768 ? 0.56 : 0.5) + (Math.random() - 0.5) * 80;
    const oy = h * 0.44 + (Math.random() - 0.5) * 60;
    const maxR = Math.hypot(w, h) * 0.78;

    const SECTORS = 16;
    const RINGS = 4;
    const ringRadii = [0, maxR * 0.14, maxR * 0.34, maxR * 0.64, maxR * 1.18];

    const vertices = [];
    for (let rIdx = 0; rIdx <= RINGS; rIdx++) {
      const row = [];
      for (let sIdx = 0; sIdx < SECTORS; sIdx++) {
        if (rIdx === 0) {
          row.push({ x: ox, y: oy });
        } else {
          const baseAngle = (sIdx / SECTORS) * Math.PI * 2;
          const jitterAngle = baseAngle + (Math.random() - 0.5) * ((Math.PI * 2) / SECTORS) * 0.45;
          const jitterR = ringRadii[rIdx] * (0.84 + Math.random() * 0.32);
          row.push({
            x: ox + Math.cos(jitterAngle) * jitterR,
            y: oy + Math.sin(jitterAngle) * jitterR,
          });
        }
      }
      vertices.push(row);
    }

    const shards = [];
    for (let rIdx = 0; rIdx < RINGS; rIdx++) {
      for (let sIdx = 0; sIdx < SECTORS; sIdx++) {
        const nextS = (sIdx + 1) % SECTORS;
        const p1 = vertices[rIdx][sIdx];
        const p2 = vertices[rIdx][nextS];
        const p3 = vertices[rIdx + 1][nextS];
        const p4 = vertices[rIdx + 1][sIdx];

        const poly = rIdx === 0 ? [p1, p3, p4] : [p1, p2, p3, p4];
        const cx = poly.reduce((acc, p) => acc + p.x, 0) / poly.length;
        const cy = poly.reduce((acc, p) => acc + p.y, 0) / poly.length;
        const local = poly.map((p) => ({ x: p.x - cx, y: p.y - cy }));

        const dx = cx - ox;
        const dy = cy - oy;
        const dist = Math.max(12, Math.hypot(dx, dy));
        const speed = 180 + (1 - Math.min(1, dist / maxR)) * 380 + Math.random() * 190;

        shards.push({
          cx,
          cy,
          local,
          vx: (dx / dist) * speed + (Math.random() - 0.5) * 110,
          vy: (dy / dist) * speed - 90 + (Math.random() - 0.5) * 90,
          rot: 0,
          vRot: (Math.random() - 0.5) * 6.2,
          tint: Math.random() > 0.4 ? 'rgba(186, 230, 253, ' : 'rgba(241, 245, 249, ',
          bright: Math.random() > 0.35,
        });
      }
    }

    const crackDurationMs = 175;
    const totalDurationMs = 880;
    const startTime = performance.now();
    let lastTime = startTime;
    let rafId = 0;

    const draw = (now) => {
      const elapsed = now - startTime;
      const dt = Math.min(0.032, (now - lastTime) / 1000);
      lastTime = now;

      ctx.clearRect(0, 0, w, h);

      if (elapsed < crackDurationMs) {
        // Phase 1: Impact flash + frosted glass sheet + bright spiderweb fracture cracks
        const t = elapsed / crackDurationMs;
        ctx.fillStyle = `rgba(224, 242, 254, ${(0.24 - t * 0.06).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);

        // Starburst impact glow
        const impactGrad = ctx.createRadialGradient(ox, oy, 2, ox, oy, 110);
        impactGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
        impactGrad.addColorStop(0.35, 'rgba(125, 211, 252, 0.55)');
        impactGrad.addColorStop(1, 'rgba(125, 211, 252, 0)');
        ctx.fillStyle = impactGrad;
        ctx.beginPath();
        ctx.arc(ox, oy, 110, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 2.0;
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 10;
        for (const sh of shards) {
          ctx.beginPath();
          sh.local.forEach((pt, idx) => {
            const x = sh.cx + pt.x;
            const y = sh.cy + pt.y;
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.closePath();
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // Phase 2: Flying glossy glass shards with sharp white specular edges
        const flyProgress = Math.min(1, (elapsed - crackDurationMs) / (totalDurationMs - crackDurationMs));
        const alpha = Math.max(0, 1 - flyProgress * flyProgress);

        for (const sh of shards) {
          sh.cx += sh.vx * dt;
          sh.cy += sh.vy * dt;
          sh.vy += 1550 * dt;
          sh.rot += sh.vRot * dt;

          ctx.save();
          ctx.translate(sh.cx, sh.cy);
          ctx.rotate(sh.rot);
          ctx.scale(1, Math.max(0.32, Math.abs(Math.cos(sh.rot * 1.5))));

          ctx.beginPath();
          sh.local.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          });
          ctx.closePath();

          ctx.fillStyle = `${sh.tint}${(0.44 * alpha).toFixed(3)})`;
          ctx.fill();

          ctx.strokeStyle = sh.bright
            ? `rgba(255, 255, 255, ${(0.9 * alpha).toFixed(3)})`
            : `rgba(125, 211, 252, ${(0.72 * alpha).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }
      }

      if (elapsed < totalDurationMs) {
        rafId = requestAnimationFrame(draw);
      } else {
        ctx.clearRect(0, 0, w, h);
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [triggerKey]);

  if (!triggerKey) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-50 pointer-events-none w-screen h-screen"
    />
  );
}
