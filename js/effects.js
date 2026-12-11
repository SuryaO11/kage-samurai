/* Interactive 3D Effects Module — Cursor lantern glow, 3D scene parallax,
 * 3D perspective card tilt with glare sheen, and magnetic button pull.
 */
(function () {
  "use strict";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

  function canAnimate() {
    return !reducedMotion.matches && finePointer.matches;
  }

  /* 1. Soft lantern cursor glow + 3D background depth drift */
  function initSceneAndCursor() {
    if (!canAnimate()) return;

    const glow = document.getElementById("cursor-glow");
    const depthLayers = Array.from(document.querySelectorAll("[data-depth]"));

    let targetX = window.innerWidth / 2;
    let targetY = window.innerHeight / 2;
    let currentX = targetX;
    let currentY = targetY;

    window.addEventListener(
      "pointermove",
      (e) => {
        targetX = e.clientX;
        targetY = e.clientY;
        if (glow) glow.classList.add("is-active");
      },
      { passive: true }
    );

    document.addEventListener("pointerleave", () => {
      if (glow) glow.classList.remove("is-active");
    });

    function tick() {
      currentX += (targetX - currentX) * 0.1;
      currentY += (targetY - currentY) * 0.1;

      if (glow) {
        glow.style.transform = `translate3d(${currentX - 170}px, ${currentY - 170}px, 0)`;
      }

      const nx = (currentX / window.innerWidth) * 2 - 1;
      const ny = (currentY / window.innerHeight) * 2 - 1;

      depthLayers.forEach((layer) => {
        const depth = Number(layer.dataset.depth) || 0;
        const tx = nx * depth;
        const ty = ny * (depth * 0.45);

        if (layer.classList.contains("moon")) {
          layer.style.transform = `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px))`;
        } else if (layer.classList.contains("wordmark")) {
          layer.style.transform = `translate3d(calc(-50% + ${tx}px), ${ty}px, 0)`;
        } else {
          layer.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        }
      });

      // Stop when the tab is hidden (the loop used to run forever in background tabs).
      if (document.hidden) {
        running = false;
        return;
      }
      requestAnimationFrame(tick);
    }

    let running = true;
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !running) {
        running = true;
        requestAnimationFrame(tick);
      }
    });
    requestAnimationFrame(tick);
  }

  /* 2. Attach smooth 3D perspective tilt + specular glare to any card */
  function bindTiltCards(root = document) {
    if (!canAnimate()) return;

    const cards = root.querySelectorAll("[data-tilt]");
    cards.forEach((card) => {
      if (card.dataset.tiltBound === "true") return;
      card.dataset.tiltBound = "true";

      const maxTilt = Number(card.dataset.tilt) || 12;

      card.addEventListener("pointermove", (e) => {
        const rect = card.getBoundingClientRect();
        const px = (e.clientX - rect.left) / rect.width;
        const py = (e.clientY - rect.top) / rect.height;

        const rotY = (px - 0.5) * (maxTilt * 2);
        const rotX = (0.5 - py) * (maxTilt * 2);

        card.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
        card.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
        card.style.transition = "transform 0.08s ease-out";
        card.style.transform = `perspective(1000px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateY(-4px)`;
      });

      card.addEventListener("pointerleave", () => {
        card.style.transition = "transform 0.5s cubic-bezier(0.22, 1, 0.36, 1)";
        card.style.transform = "perspective(1000px) rotateX(0deg) rotateY(0deg) translateY(0)";
      });
    });
  }

  /* 3. Subtle magnetic pull on hero / primary CTA buttons */
  function bindMagneticButtons(root = document) {
    if (!canAnimate()) return;

    const buttons = root.querySelectorAll(".magnetic");
    buttons.forEach((btn) => {
      if (btn.dataset.magBound === "true") return;
      btn.dataset.magBound = "true";

      btn.addEventListener("pointermove", (e) => {
        const rect = btn.getBoundingClientRect();
        const dx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
        const dy = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
        btn.style.transform = `translate3d(${(dx * 6).toFixed(1)}px, ${(dy * 5).toFixed(1)}px, 0)`;
      });

      btn.addEventListener("pointerleave", () => {
        btn.style.transform = "translate3d(0, 0, 0)";
      });
    });
  }

  window.SamuraiEffects = {
    init() {
      initSceneAndCursor();
      bindTiltCards(document);
      bindMagneticButtons(document);
    },
    refresh(root) {
      bindTiltCards(root || document);
      bindMagneticButtons(root || document);
    }
  };
})();
