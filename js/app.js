/* Main App Controller — Renders armory grid, handles filters & inspection modal. */
(function () {
  "use strict";

  const items = window.ARMORY_ITEMS || [];
  let activeFilter = "all";
  let inspectingId = null;

  const els = {
    grid: null,
    modal: null,
    mImg: null,
    mCategory: null,
    mTitle: null,
    mDesc: null,
    mSpecs: null,
    mPrice: null,
    mWeight: null,
    mAdd: null,
    mClose: null
  };

  function createCardHTML(item) {
    return `
      <article class="gear-card" data-tilt="10">
        <div class="gear-card__media">
          <img src="${item.image}" alt="${item.name}" class="gear-card__img" loading="lazy" />
          <span class="gear-card__badge">${item.categoryLabel}</span>
        </div>
        <div class="gear-card__body">
          <div class="gear-card__top">
            <h3 class="gear-card__title">${item.name}</h3>
            <span class="price-tag">${item.price} Ryō</span>
          </div>
          <p class="gear-card__sub">${item.shortDesc}</p>
          <div class="gear-card__meta">
            <span>Weight: ${item.weightKg} kg</span>
            <span>${item.category.toUpperCase()}</span>
          </div>
          <div class="gear-card__actions">
            <button type="button" class="btn btn--ghost btn--sm" data-inspect="${item.id}">Inspect</button>
            <button type="button" class="btn btn--crimson btn--sm" data-add="${item.id}">Add to Kit</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderGrid() {
    if (!els.grid) return;
    const filtered = activeFilter === "all"
      ? items
      : items.filter((item) => item.category === activeFilter);

    els.grid.innerHTML = filtered.map(createCardHTML).join("");

    // Bind 3D tilt animations to newly rendered cards
    if (window.SamuraiEffects) {
      window.SamuraiEffects.refresh(els.grid);
    }
  }

  function setFilter(category) {
    activeFilter = category;
    document.body.dataset.category = category;

    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === category));
    });

    renderGrid();
  }

  function openInspectModal(id) {
    const item = items.find((entry) => entry.id === id);
    if (!item || !els.modal) return;

    inspectingId = item.id;
    els.mImg.src = item.image;
    els.mImg.alt = item.name;
    els.mCategory.textContent = item.categoryLabel;
    els.mTitle.textContent = item.name;
    els.mDesc.textContent = item.shortDesc;
    els.mPrice.textContent = `${item.price} Ryō`;
    els.mWeight.textContent = `Weight: ${item.weightKg} kg`;

    els.mSpecs.innerHTML = [
      ["Era", item.era],
      ["Material", item.material],
      ["Dimensions", item.dimensions],
      ["Tactical Role", item.tacticalRole]
    ]
      .map(([label, val]) => `<div><dt>${label}</dt><dd>${val}</dd></div>`)
      .join("");

    if (!els.modal.open) els.modal.showModal();
  }

  function closeInspectModal() {
    if (els.modal && els.modal.open) els.modal.close();
  }

  function init() {
    els.grid = document.getElementById("armory-grid");
    els.modal = document.getElementById("inspect-modal");
    els.mImg = document.getElementById("inspect-img");
    els.mCategory = document.getElementById("inspect-category");
    els.mTitle = document.getElementById("inspect-title");
    els.mDesc = document.getElementById("inspect-desc");
    els.mSpecs = document.getElementById("inspect-specs");
    els.mPrice = document.getElementById("inspect-price");
    els.mWeight = document.getElementById("inspect-weight");
    els.mAdd = document.getElementById("inspect-add");
    els.mClose = document.getElementById("inspect-close");

    // Wire filter buttons (both top nav & catalog filter bar)
    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setFilter(btn.dataset.filter);
        if (btn.classList.contains("nav-pill")) {
          document.getElementById("armory").scrollIntoView({ behavior: "smooth" });
        }
      });
    });

    // Wire grid button clicks (Inspect & Add to Kit)
    if (els.grid) {
      els.grid.addEventListener("click", (e) => {
        const inspectBtn = e.target.closest("[data-inspect]");
        if (inspectBtn) {
          openInspectModal(inspectBtn.dataset.inspect);
          return;
        }
        const addBtn = e.target.closest("[data-add]");
        if (addBtn && window.SamuraiCart) {
          window.SamuraiCart.add(addBtn.dataset.add);
        }
      });
    }

    // Wire modal actions
    if (els.mClose) els.mClose.addEventListener("click", closeInspectModal);
    if (els.modal) {
      els.modal.addEventListener("click", (e) => {
        if (e.target === els.modal) closeInspectModal();
      });
    }
    if (els.mAdd) {
      els.mAdd.addEventListener("click", () => {
        if (inspectingId && window.SamuraiCart) {
          window.SamuraiCart.add(inspectingId);
          closeInspectModal();
        }
      });
    }

    // Boot modules
    renderGrid();
    if (window.SamuraiCart) window.SamuraiCart.init();
    if (window.SamuraiRain) window.SamuraiRain.init(document.getElementById("rain-canvas"));
    if (window.SamuraiEffects) window.SamuraiEffects.init();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
