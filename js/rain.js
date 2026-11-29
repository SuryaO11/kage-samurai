/* Canvas Rain Module — High-DPI, smooth cursor wind, zero per-frame allocations. */
(function () {
  "use strict";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

  let canvas = null;
  let ctx = null;
  let rafId = null;
  let width = 0;
  let height = 0;
  let drops = [];
  let windOffset = 0;
  let targetWind = 0;

  function resetDrop(drop, scatterY) {
    const depth = Math.random();
    drop.x = Math.random() * (width + 160) - 80;
    drop.y = scatterY ? Math.random() * height : -Math.random() * 140 - 20;
    drop.len = 10 + depth * 22;
    drop.speed = 6 + depth * 11;
    drop.wind = 1.1 + depth * 1.4;
    drop.alpha = 0.07 + depth * 0.18;
    drop.width = 0.6 + depth * 0.65;
  }

  function resize() {
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const maxDrops = width < 768 ? 45 : 110;
    const count = Math.min(maxDrops, Math.max(24, Math.floor((width * height) / 11000)));
    while (drops.length < count) {
      const d = {};
      resetDrop(d, true);
      drops.push(d);
    }
    drops.length = count;
  }

  function onPointerMove(e) {
    if (!width) return;
    const nx = (e.clientX / width) * 2 - 1;
    targetWind = nx * 1.5;
  }

  function drawFrame() {
    if (!ctx) return;
    windOffset += (targetWind - windOffset) * 0.05;
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = "round";

    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      const w = d.wind + windOffset;
      d.x -= w;
      d.y += d.speed;

      if (d.y - d.len > height || d.x < -100 || d.x > width + 100) {
        resetDrop(d, false);
      }

      ctx.strokeStyle = `rgba(236, 227, 211, ${d.alpha})`;
      ctx.lineWidth = d.width;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x + w * 1.8, d.y - d.len);
      ctx.stroke();
    }
    rafId = requestAnimationFrame(drawFrame);
  }

  function start() {
    if (rafId !== null || reducedMotion.matches || document.hidden) return;
    rafId = requestAnimationFrame(drawFrame);
  }

  function stop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function onVisibility() {
    if (document.hidden) stop();
    else start();
  }

  window.SamuraiRain = {
    init(canvasEl) {
      if (!canvasEl) return;
      canvas = canvasEl;
      ctx = canvas.getContext("2d");
      resize();
      window.addEventListener("resize", resize);
      document.addEventListener("visibilitychange", onVisibility);
      if (finePointer.matches) {
        window.addEventListener("pointermove", onPointerMove, { passive: true });
      }
      start();
    },
    destroy() {
      stop();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointermove", onPointerMove);
    }
  };
})();
