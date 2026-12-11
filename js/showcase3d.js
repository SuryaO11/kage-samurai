/* 3D Showcase — CSS-3D ring carousel (hero) and an interactive display-case viewer (product inspect).
 * Pure CSS transforms driven by pointer / keyboard input: no WebGL, works on mobile, honors reduced motion.
 */
(function () {
  "use strict";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const { html } = window.KageUI;

  const mod = (n, m) => ((n % m) + m) % m;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ───────────────────────── Ring carousel ───────────────────────── */

  function createRing(root, items, { onChange, onSelect }) {
    const stage = root.querySelector(".ring__stage");
    const spinner = root.querySelector(".ring__spinner");
    const n = items.length;
    const step = 360 / n;

    spinner.innerHTML = html`${items.map((item, i) => html`
      <figure class="ring__item" data-index="${i}">
        <img src="${item.image}" alt="" draggable="false" />
        <figcaption>${item.name}</figcaption>
      </figure>`)}`.toString();
    const nodes = Array.from(spinner.children);

    let radius = 300;
    let angle = 0; // current rotation (deg)
    let target = 0; // snap target
    let velocity = 0;
    let dragging = false;
    let moved = 0;
    let lastX = 0;
    let rafId = null;
    let autoTimer = null;
    let visible = true;
    let current = -1;

    function layout() {
      const w = stage.clientWidth || 320;
      const itemW = clamp(w * 0.46, 130, 260);
      root.style.setProperty("--ring-item-w", `${itemW}px`);
      radius = Math.round((itemW / 2) / Math.tan(Math.PI / n) * 1.08);
      nodes.forEach((node, i) => {
        node.style.transform = `rotateY(${i * step}deg) translateZ(${radius}px)`;
      });
      apply();
    }

    function apply() {
      spinner.style.transform = `translateZ(${-radius}px) rotateY(${-angle}deg)`;
      nodes.forEach((node, i) => {
        // Distance from the front (0 = facing viewer) drives depth cueing.
        const diff = Math.abs(((i * step - angle) % 360 + 540) % 360 - 180);
        const facing = 1 - diff / 180;
        node.style.opacity = String(0.15 + 0.85 * Math.pow(facing, 2.2));
        node.classList.toggle("is-front", diff < step / 2);
      });
      const idx = mod(Math.round(angle / step), n);
      if (idx !== current) {
        current = idx;
        onChange(items[idx], idx);
      }
    }

    function loop() {
      if (!dragging) {
        if (Math.abs(velocity) > 0.05) {
          angle += velocity;
          velocity *= 0.92;
          target = Math.round(angle / step) * step;
        } else {
          velocity = 0;
          angle += (target - angle) * 0.12;
          if (Math.abs(target - angle) < 0.02) {
            angle = target;
            apply();
            rafId = null;
            return;
          }
        }
      }
      apply();
      rafId = requestAnimationFrame(loop);
    }

    function kick() {
      if (rafId === null) rafId = requestAnimationFrame(loop);
    }

    function go(delta) {
      target = (Math.round(angle / step) + delta) * step;
      velocity = 0;
      if (reducedMotion.matches) {
        angle = target;
        apply();
      } else kick();
      restartAuto();
    }

    function goTo(index) {
      const cur = Math.round(angle / step);
      const delta = ((index - mod(cur, n)) % n + n + Math.floor(n / 2)) % n - Math.floor(n / 2);
      go(delta);
    }

    function restartAuto() {
      clearInterval(autoTimer);
      if (reducedMotion.matches) return;
      autoTimer = setInterval(() => {
        if (!dragging && visible && !document.hidden && !root.matches(":hover") && !root.contains(document.activeElement)) go(1);
      }, 4500);
    }

    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      dragging = true;
      moved = 0;
      lastX = e.clientX;
      velocity = 0;
      stage.setPointerCapture(e.pointerId);
      stage.classList.add("is-dragging");
      kick();
    });
    stage.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      moved += Math.abs(dx);
      const delta = -dx * (180 / (stage.clientWidth || 360));
      angle += delta;
      velocity = delta;
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      stage.classList.remove("is-dragging");
      if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
      target = Math.round(angle / step) * step;
      if (reducedMotion.matches) velocity = 0;
      kick();
      restartAuto();
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);

    // Click (not drag): front item opens, side items rotate into view.
    stage.addEventListener("click", (e) => {
      if (moved > 6) return;
      const fig = e.target.closest(".ring__item");
      if (!fig) return;
      const idx = Number(fig.dataset.index);
      if (idx === current) onSelect(items[idx]);
      else goTo(idx);
    });

    stage.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        go(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        go(-1);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect(items[current]);
      }
    });

    root.querySelector("[data-ring-prev]").addEventListener("click", () => go(-1));
    root.querySelector("[data-ring-next]").addEventListener("click", () => go(1));

    if ("IntersectionObserver" in window) {
      new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
      }).observe(root);
    }
    window.addEventListener("resize", layout);
    layout();
    restartAuto();

    return { next: () => go(1), prev: () => go(-1), current: () => items[current] };
  }

  /* ───────────────────────── Display-case viewer ───────────────────────── */

  const LAYERS = 7; // stacked planes give the image physical thickness when rotated

  function createViewer(root) {
    const object = root.querySelector(".viewer__object");
    const stage = root.querySelector(".viewer__stage");
    let glare = null;

    let rotX = -8;
    let rotY = -18;
    let velX = 0;
    let velY = 0;
    let zoom = 1;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let idleSince = performance.now();
    let rafId = null;
    let active = false;
    const pointers = new Map();
    let pinchStart = 0;
    let pinchZoom = 1;

    function load(src) {
      object.innerHTML = Array.from({ length: LAYERS }, (_, i) => {
        const depth = LAYERS - 1 - i; // 0 = front
        return html`<img class="viewer__layer ${depth === 0 ? "viewer__layer--front" : ""}" src="${src}" alt="" draggable="false" data-depth="${depth}" />`;
      }).join("") + '<div class="viewer__glare" aria-hidden="true"></div>';
      glare = object.querySelector(".viewer__glare");
      object.querySelectorAll(".viewer__layer").forEach((img) => {
        const d = Number(img.dataset.depth);
        img.style.transform = `translateZ(${-d * 2.2}px)`;
        img.style.filter = d === 0 ? "none" : `brightness(${0.55 - d * 0.05})`;
      });
      reset(true);
    }

    function reset(instant) {
      rotX = -8;
      rotY = -18;
      velX = velY = 0;
      zoom = 1;
      idleSince = performance.now();
      if (instant) render(performance.now());
    }

    function render(now) {
      let rx = rotX;
      let ry = rotY;
      if (!dragging && !reducedMotion.matches && now - idleSince > 1800) {
        // Gentle idle sway so the piece feels alive.
        const t = (now - idleSince - 1800) / 1000;
        ry += Math.sin(t * 0.7) * 14;
        rx += Math.sin(t * 0.5) * 3;
      }
      object.style.transform = `scale(${zoom}) rotateX(${rx}deg) rotateY(${ry}deg)`;
      if (!glare) return;
      const sheen = clamp(50 + ry * 1.4, -20, 120);
      glare.style.setProperty("--sheen", `${sheen}%`);
      glare.style.opacity = String(clamp(Math.abs(ry) / 60, 0.1, 0.7));
      root.style.setProperty("--shadow-x", `${(-ry * 0.6).toFixed(1)}px`);
    }

    function loop(now) {
      if (!active) {
        rafId = null;
        return;
      }
      if (!dragging && (Math.abs(velX) > 0.01 || Math.abs(velY) > 0.01)) {
        rotY += velY;
        rotX = clamp(rotX + velX, -35, 35);
        velX *= 0.93;
        velY *= 0.93;
      }
      render(now);
      rafId = requestAnimationFrame(loop);
    }

    function setZoom(z) {
      zoom = clamp(z, 0.7, 1.8);
      idleSince = performance.now();
      if (!active || reducedMotion.matches) render(performance.now());
    }

    function nudge(dx, dy) {
      rotY += dx;
      rotX = clamp(rotX + dy, -35, 35);
      idleSince = performance.now();
      render(performance.now());
    }

    stage.addEventListener("pointerdown", (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture(e.pointerId);
      if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values());
        pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
        pinchZoom = zoom;
        dragging = false;
        return;
      }
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      velX = velY = 0;
      root.classList.add("is-dragging");
    });
    stage.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && pinchStart) {
        const [a, b] = Array.from(pointers.values());
        setZoom(pinchZoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinchStart));
        return;
      }
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      velY = dx * 0.45;
      velX = -dy * 0.3;
      rotY += velY;
      rotX = clamp(rotX + velX, -35, 35);
      idleSince = performance.now();
      if (reducedMotion.matches) render(performance.now());
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchStart = 0;
      if (pointers.size === 0) {
        dragging = false;
        root.classList.remove("is-dragging");
        idleSince = performance.now();
        if (reducedMotion.matches) velX = velY = 0;
      }
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);

    stage.addEventListener("keydown", (e) => {
      const map = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] };
      if (map[e.key]) {
        e.preventDefault();
        nudge(map[e.key][0], map[e.key][1]);
      } else if (e.key === "+" || e.key === "=") setZoom(zoom + 0.15);
      else if (e.key === "-") setZoom(zoom - 0.15);
      else if (e.key === "0") reset(true);
    });

    root.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-viewer]");
      if (!btn) return;
      const action = btn.dataset.viewer;
      if (action === "left") nudge(-30, 0);
      if (action === "right") nudge(30, 0);
      if (action === "zoom-in") setZoom(zoom + 0.2);
      if (action === "zoom-out") setZoom(zoom - 0.2);
      if (action === "reset") reset(true);
    });

    return {
      load,
      start() {
        active = true;
        if (rafId === null) rafId = requestAnimationFrame(loop);
      },
      stop() {
        active = false;
      }
    };
  }

  window.KageShowcase = { createRing, createViewer };
})();
