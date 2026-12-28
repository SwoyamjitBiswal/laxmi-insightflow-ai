import React, { useEffect, useRef } from 'react';

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Full-screen HTML5 Canvas Paper Burn transition shown after valid Login or Sign Up.
 * Burns away a textured parchment/charred layer with glowing embers and rising sparks
 * before handing control cleanly to the authenticated dashboard.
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

    if (prefersReducedMotion()) {
      const quickTimer = setTimeout(finish, 80);
      return () => clearTimeout(quickTimer);
    }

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
    const maxRadius = Math.hypot(cx, cy) * 1.28;

    // Precompute deterministic organic jagged perimeter offsets
    const POINTS = 120;
    const noiseA = Array.from({ length: POINTS }, (_, i) =>
      Math.sin(i * 0.7) * 0.08 + Math.cos(i * 1.9) * 0.05 + Math.sin(i * 3.7) * 0.03
    );

    const sparks = [];
    const durationMs = 950;
    const startTime = performance.now();
    let rafId = 0;

    const drawFrame = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Accelerate burn slightly after initial ignition
      const eased = progress * progress * (3 - 2 * progress);
      const baseRadius = 18 + eased * maxRadius;

      ctx.clearRect(0, 0, w, h);

      // 1. Textured warm parchment / scorched paper sheet covering screen
      ctx.save();
      const bgGrad = ctx.createRadialGradient(cx, cy, Math.max(10, baseRadius * 0.5), cx, cy, maxRadius);
      bgGrad.addColorStop(0, '#3a2414');
      bgGrad.addColorStop(0.35, '#2b1d12');
      bgGrad.addColorStop(0.75, '#1c1510');
      bgGrad.addColorStop(1, '#0c0a09');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle paper fiber lines
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.045)';
      ctx.lineWidth = 1;
      for (let y = 0; y < h; y += 22) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Compute jagged burn contour points
      const pts = [];
      for (let i = 0; i < POINTS; i++) {
        const angle = (i / POINTS) * Math.PI * 2;
        const wobble = 1 + noiseA[i] + Math.sin(elapsed * 0.015 + i * 0.9) * 0.028;
        const r = Math.max(4, baseRadius * wobble);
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

      // 2. Charred dark soot halo outside the burning front
      traceContour(1.06);
      ctx.strokeStyle = 'rgba(12, 10, 9, 0.9)';
      ctx.lineWidth = 28;
      ctx.stroke();

      // 3. Burn out the expanding interior hole cleanly
      ctx.globalCompositeOperation = 'destination-out';
      traceContour(1.0);
      ctx.fillStyle = '#000';
      ctx.fill();
      ctx.restore();

      // 4. Glowing ember + flame rim on the ragged edge
      if (progress < 0.96) {
        ctx.save();
        traceContour(1.015);
        ctx.strokeStyle = 'rgba(234, 88, 12, 0.85)';
        ctx.lineWidth = 10;
        ctx.shadowColor = '#f97316';
        ctx.shadowBlur = 22;
        ctx.stroke();

        traceContour(1.0);
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.95)';
        ctx.lineWidth = 3.5;
        ctx.shadowColor = '#fef08a';
        ctx.shadowBlur = 12;
        ctx.stroke();
        ctx.restore();
      }

      // 5. Emit & animate rising glowing fire sparks along the burn rim
      if (progress < 0.85) {
        for (let s = 0; s < 5; s++) {
          const p = pts[Math.floor(Math.random() * POINTS)];
          if (p.x >= -20 && p.x <= w + 20 && p.y >= -20 && p.y <= h + 20) {
            sparks.push({
              x: p.x,
              y: p.y,
              vx: (Math.random() - 0.5) * 90,
              vy: -60 - Math.random() * 140,
              size: 1.4 + Math.random() * 2.6,
              life: 1.0,
            });
          }
        }
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.x += sp.vx * 0.016;
        sp.y += sp.vy * 0.016;
        sp.vy -= 2.2;
        sp.life -= 0.032;
        if (sp.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.fillStyle = sp.life > 0.5 ? `rgba(253, 224, 71, ${sp.life})` : `rgba(249, 115, 22, ${sp.life})`;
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
 * Draws a crisp spiderweb fracture flash and explodes polygons into tumbling glass shards
 * without ever blocking clicks on the newly mounted module.
 */
export function GlassShatterOverlay({ triggerKey }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!triggerKey || prefersReducedMotion()) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Offset impact point near center-right (main workspace area)
    const ox = w * (w >= 768 ? 0.56 : 0.5) + (Math.random() - 0.5) * 80;
    const oy = h * 0.42 + (Math.random() - 0.5) * 60;
    const maxR = Math.hypot(w, h) * 0.72;

    const SECTORS = 14;
    const RINGS = 4;
    const ringRadii = [0, maxR * 0.16, maxR * 0.36, maxR * 0.65, maxR * 1.15];

    // Build jittered polar grid vertices
    const vertices = [];
    for (let rIdx = 0; rIdx <= RINGS; rIdx++) {
      const row = [];
      for (let sIdx = 0; sIdx < SECTORS; sIdx++) {
        if (rIdx === 0) {
          row.push({ x: ox, y: oy });
        } else {
          const baseAngle = (sIdx / SECTORS) * Math.PI * 2;
          const jitterAngle = baseAngle + (Math.random() - 0.5) * ((Math.PI * 2) / SECTORS) * 0.42;
          const jitterR = ringRadii[rIdx] * (0.86 + Math.random() * 0.28);
          row.push({
            x: ox + Math.cos(jitterAngle) * jitterR,
            y: oy + Math.sin(jitterAngle) * jitterR,
          });
        }
      }
      vertices.push(row);
    }

    // Build shards from polar quads/triangles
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
        const speed = 150 + (1 - Math.min(1, dist / maxR)) * 340 + Math.random() * 160;

        shards.push({
          cx,
          cy,
          local,
          vx: (dx / dist) * speed + (Math.random() - 0.5) * 90,
          vy: (dy / dist) * speed - 60 + (Math.random() - 0.5) * 80,
          rot: 0,
          vRot: (Math.random() - 0.5) * 5.2,
          tint: Math.random() > 0.45 ? 'rgba(186, 230, 253, ' : 'rgba(226, 232, 240, ',
          highlight: Math.random() > 0.5,
        });
      }
    }

    const crackDurationMs = 95;
    const totalDurationMs = 680;
    const startTime = performance.now();
    let lastTime = startTime;
    let rafId = 0;

    const draw = (now) => {
      const elapsed = now - startTime;
      const dt = Math.min(0.032, (now - lastTime) / 1000);
      lastTime = now;

      ctx.clearRect(0, 0, w, h);

      if (elapsed < crackDurationMs) {
        // Phase 1: Crisp spiderweb impact fracture lines across translucent glass pane
        const crackAlpha = 0.72 * (1 - (elapsed / crackDurationMs) * 0.25);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = `rgba(224, 242, 254, ${crackAlpha})`;
        ctx.lineWidth = 1.4;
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
      } else {
        // Phase 2: Flying, tumbling glass shards with specular shine & gravity
        const flyProgress = Math.min(1, (elapsed - crackDurationMs) / (totalDurationMs - crackDurationMs));
        const alpha = Math.max(0, 1 - flyProgress * flyProgress);

        for (const sh of shards) {
          sh.cx += sh.vx * dt;
          sh.cy += sh.vy * dt;
          sh.vy += 1450 * dt;
          sh.rot += sh.vRot * dt;

          ctx.save();
          ctx.translate(sh.cx, sh.cy);
          ctx.rotate(sh.rot);
          ctx.scale(1, Math.max(0.35, Math.abs(Math.cos(sh.rot * 1.4))));

          ctx.beginPath();
          sh.local.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          });
          ctx.closePath();

          ctx.fillStyle = `${sh.tint}${(0.22 * alpha).toFixed(3)})`;
          ctx.fill();

          if (sh.highlight) {
            ctx.strokeStyle = `rgba(255, 255, 255, ${(0.65 * alpha).toFixed(3)})`;
            ctx.lineWidth = 1.1;
          } else {
            ctx.strokeStyle = `rgba(125, 211, 252, ${(0.45 * alpha).toFixed(3)})`;
            ctx.lineWidth = 0.9;
          }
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
