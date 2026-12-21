import React, { useEffect, useRef } from 'react';

export default function LiveBackground({ enabled = true }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const mouse = { x: width * 0.5, y: height * 0.5, active: false };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const goldPalette = [
      'rgba(251, 191, 36, ', // amber-400
      'rgba(245, 158, 11, ', // amber-500
      'rgba(253, 224, 71, ', // yellow-300
      'rgba(254, 240, 138, ', // yellow-200
    ];

    // Floating Golden Rupee (₹) Symbols
    const rupeeCount = Math.min(48, Math.max(24, Math.floor((width * height) / 36000)));
    const rupees = Array.from({ length: rupeeCount }, (_, idx) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vy: -(0.35 + Math.random() * 0.75), // gently floats upward
      vx: (Math.random() - 0.5) * 0.35,
      size: 16 + Math.random() * 26,
      alpha: 0.22 + Math.random() * 0.48,
      rotation: (Math.random() - 0.5) * 0.35,
      rotSpeed: (Math.random() - 0.5) * 0.005,
      swayPhase: Math.random() * Math.PI * 2,
      swayAmp: 0.25 + Math.random() * 0.45,
      colorPrefix: goldPalette[idx % goldPalette.length],
    }));

    // Subtle Golden Sparkle Dust
    const sparkCount = Math.min(55, Math.max(25, Math.floor((width * height) / 32000)));
    const sparks = Array.from({ length: sparkCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vy: -(0.2 + Math.random() * 0.45),
      r: 1.0 + Math.random() * 1.8,
      phase: Math.random() * Math.PI * 2,
    }));

    const onMouseMove = (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    };

    const onMouseLeave = () => {
      mouse.active = false;
    };

    window.addEventListener('resize', resize);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseleave', onMouseLeave);

    let tick = 0;

    const render = () => {
      tick += 0.02;
      ctx.clearRect(0, 0, width, height);

      // Interactive soft golden cursor aura
      if (mouse.active) {
        const grad = ctx.createRadialGradient(mouse.x, mouse.y, 0, mouse.x, mouse.y, 220);
        grad.addColorStop(0, 'rgba(251, 191, 36, 0.14)');
        grad.addColorStop(0.55, 'rgba(245, 158, 11, 0.05)');
        grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(mouse.x, mouse.y, 220, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw shimmering golden dust particles
      for (let i = 0; i < sparks.length; i++) {
        const s = sparks[i];
        s.y += s.vy;
        if (s.y < -10) {
          s.y = height + 10;
          s.x = Math.random() * width;
        }
        const shimmer = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(tick * 2.4 + s.phase));
        ctx.fillStyle = `rgba(253, 224, 71, ${shimmer.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw floating golden ₹ Rupee symbols
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (let i = 0; i < rupees.length; i++) {
        const r = rupees[i];
        r.y += r.vy;
        r.x += r.vx + Math.sin(tick + r.swayPhase) * r.swayAmp * 0.4;
        r.rotation += r.rotSpeed;

        if (r.y < -45) {
          r.y = height + 45;
          r.x = Math.random() * width;
        }
        if (r.x < -45) r.x = width + 45;
        if (r.x > width + 45) r.x = -45;

        // Gentle drift away/glow near mouse cursor
        let boost = 0;
        if (mouse.active) {
          const dx = r.x - mouse.x;
          const dy = r.y - mouse.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 170 && dist > 1) {
            boost = (1 - dist / 170) * 0.35;
            r.x += (dx / dist) * 0.45;
            r.y += (dy / dist) * 0.45;
          }
        }

        const pulse = 0.85 + 0.15 * Math.sin(tick * 1.6 + r.swayPhase);
        const finalAlpha = Math.min(0.9, (r.alpha + boost) * pulse);

        ctx.save();
        ctx.translate(r.x, r.y);
        ctx.rotate(r.rotation);

        // Warm golden outer glow
        ctx.shadowColor = 'rgba(245, 158, 11, 0.55)';
        ctx.shadowBlur = 14 + boost * 16;
        ctx.font = `700 ${Math.round(r.size)}px Inter, system-ui, sans-serif`;
        ctx.fillStyle = `${r.colorPrefix}${finalAlpha.toFixed(3)})`;
        ctx.fillText('₹', 0, 0);

        ctx.restore();
      }

      animationId = window.requestAnimationFrame(render);
    };

    animationId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(animationId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [enabled]);

  return (
    <div className="fixed inset-0 z-0 overflow-hidden pointer-events-none bg-slate-950 no-print" aria-hidden="true">
      {/* Warm golden & emerald ambient aurora orbs */}
      {enabled && (
        <>
          <div className="animate-orb-a absolute -top-28 -left-24 h-[38rem] w-[38rem] rounded-full bg-amber-500/18 blur-[125px]" />
          <div className="animate-orb-b absolute top-1/4 -right-28 h-[36rem] w-[36rem] rounded-full bg-yellow-500/14 blur-[125px]" />
          <div className="animate-orb-c absolute -bottom-32 left-1/3 h-[34rem] w-[34rem] rounded-full bg-emerald-500/12 blur-[120px]" />
        </>
      )}

      {/* Subtle golden grid */}
      <div
        className="absolute inset-0 opacity-[0.16]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(245,158,11,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(245,158,11,0.16) 1px, transparent 1px)',
          backgroundSize: '52px 52px',
          maskImage: 'radial-gradient(ellipse at center, black 40%, transparent 90%)',
          WebkitMaskImage: 'radial-gradient(ellipse at center, black 40%, transparent 90%)',
        }}
      />

      {/* Interactive HTML5 Canvas Floating Golden ₹ Symbols */}
      {enabled && <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />}
    </div>
  );
}
