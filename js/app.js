/* Main App Controller — hash router with auth guards, armory grid & filters, live stock,
 * 3D hero ring and the product inspection modal (3D display case + quantity selection).
 */
(function () {
  "use strict";

  const R = window.KageRules;
  const Api = window.KageApi;
  const { html, toast } = window.KageUI;
  const Cart = window.SamuraiCart;
  const Auth = window.KageAuth;

  const items = window.ARMORY_ITEMS || [];
  const CATEGORIES = [
    ["all", "All Gear"],
    ["blades", "Blades"],
    ["armor", "Armor"],
    ["attire", "Attire"],
    ["accessories", "Accessories"]
  ];
  const TITLE = "KAGE — Samurai Armory & Loadout";

  let activeFilter = "all";
  let inspectingId = null;
  let viewer = null;
  let pageCleanup = null;
  let inventoryError = "";
  let inventoryLoadedAt = 0;
  let redirectReason = null;

  const els = {};

  /* ───────────────────────── Inventory (live stock) ───────────────────────── */

  async function loadInventory() {
    if (Cart.inventoryStatus() !== "ready") Cart.setInventory(null, "loading");
    try {
      const { products } = await Api.get("/api/products");
      inventoryError = "";
      inventoryLoadedAt = Date.now();
      Cart.setInventory(products, "ready");
    } catch (err) {
      inventoryError = err.message;
      // Keep the last good snapshot if we have one; otherwise mark stock unknown.
      if (Cart.inventoryStatus() !== "ready") Cart.setInventory(null, "error");
    }
    renderStockBanner();
  }

  function renderStockBanner() {
    if (!inventoryError) {
      els.stockBanner.hidden = true;
      return;
    }
    els.stockBanner.hidden = false;
    els.stockBanner.innerHTML = html`<span>Live stock couldn't be loaded: ${inventoryError}</span>
      <button type="button" class="btn btn--ghost btn--sm" data-retry-stock>Retry</button>`.toString();
  }

  function stockInfo(id) {
    const status = Cart.inventoryStatus();
    const live = Cart.inventory(id);
    if (status === "loading") return { state: "loading", label: "Checking stock…" };
    if (status === "error") return { state: "unknown", label: "" };
    if (!live) return { state: "soldout", label: "Unavailable" };
    if (!live.available) return { state: "soldout", label: "Sold out" };
    if (live.stock <= 3) return { state: "low", label: `Only ${live.stock} left` };
    return { state: "in", label: "In stock" };
  }

  /* ───────────────────────── Armory grid ───────────────────────── */

  function createCardHTML(item) {
    return html`
      <article class="gear-card" data-tilt="10" data-id="${item.id}">
        <div class="gear-card__media">
          <img src="${item.image}" alt="${item.name}" class="gear-card__img" loading="lazy" />
          <span class="gear-card__badge">${item.categoryLabel}</span>
          <span class="stock-pill" data-stock></span>
        </div>
        <div class="gear-card__body">
          <div class="gear-card__top">
            <h3 class="gear-card__title">${item.name}</h3>
            <span class="price-tag">${R.formatRyo(item.price)}</span>
          </div>
          <p class="gear-card__sub">${item.shortDesc}</p>
          <div class="gear-card__meta">
            <span>Weight: ${item.weightKg} kg</span>
            <span data-incart></span>
          </div>
          <div class="gear-card__actions">
            <a class="btn btn--ghost btn--sm" href="#/product/${item.id}" data-inspect="${item.id}">Inspect</a>
            <button type="button" class="btn btn--crimson btn--sm" data-add="${item.id}">Add to Kit</button>
          </div>
        </div>
      </article>`;
  }

  function renderFilters() {
    const counts = { all: items.length };
    items.forEach((i) => {
      counts[i.category] = (counts[i.category] || 0) + 1;
    });
    els.filterBar.innerHTML = html`${CATEGORIES.filter(([key]) => counts[key]).map(([key, label]) => html`
      <button type="button" class="filter-chip" data-filter="${key}" aria-pressed="${key === activeFilter}">${label} (${counts[key]})</button>`)}`.toString();
  }

  function renderGrid() {
    const filtered = activeFilter === "all" ? items : items.filter((item) => item.category === activeFilter);
    els.grid.innerHTML = filtered.length
      ? html`${filtered.map(createCardHTML)}`.toString()
      : html`<div class="empty-state"><p>No gear in this category yet.</p></div>`.toString();
    updateCardStates();
    if (window.SamuraiEffects) window.SamuraiEffects.refresh(els.grid);
  }

  /** Update stock pills / buttons in place (no re-render, so 3D tilt state is preserved). */
  function updateCardStates() {
    els.grid.querySelectorAll(".gear-card").forEach((card) => {
      const id = card.dataset.id;
      const info = stockInfo(id);
      const pill = card.querySelector("[data-stock]");
      pill.textContent = info.label;
      pill.dataset.state = info.state;
      pill.hidden = !info.label;

      const inCart = Cart.qtyInCart(id);
      const max = Cart.maxQty(id);
      const btn = card.querySelector("[data-add]");
      const soldOut = info.state === "soldout";
      btn.disabled = soldOut || (inCart > 0 && inCart >= max);
      btn.textContent = soldOut ? "Sold Out" : inCart > 0 && inCart >= max ? "Limit Reached" : "Add to Kit";
      card.querySelector("[data-incart]").textContent = inCart ? `${inCart} in loadout` : "";
      card.classList.toggle("is-soldout", soldOut);
    });
  }

  function setFilter(category) {
    if (!CATEGORIES.some(([key]) => key === category)) category = "all";
    activeFilter = category;
    document.body.dataset.category = category;
    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === category));
    });
    renderGrid();
  }

  /* ───────────────────────── Inspect modal ───────────────────────── */

  function openInspectModal(id) {
    const item = items.find((entry) => entry.id === id);
    if (!item) {
      toast("That item could not be found.", "error");
      history.replaceState(null, "", "#/");
      return;
    }
    inspectingId = item.id;
    els.mCategory.textContent = item.categoryLabel;
    els.mTitle.textContent = item.name;
    els.mDesc.textContent = item.shortDesc;
    els.mPrice.textContent = R.formatRyo(item.price);
    els.mWeight.textContent = `Weight: ${item.weightKg} kg`;
    els.mSpecs.innerHTML = html`${[
      ["Era", item.era],
      ["Material", item.material],
      ["Dimensions", item.dimensions],
      ["Tactical Role", item.tacticalRole]
    ].map(([label, val]) => html`<div><dt>${label}</dt><dd>${val}</dd></div>`)}`.toString();
    els.mQty.value = "1";
    els.mQtyError.textContent = "";
    viewer.load(item.image);
    els.mViewer.setAttribute("aria-label", `3D view of ${item.name}. Drag or use arrow keys to rotate, plus and minus to zoom.`);
    updateModalStock();
    document.title = `${item.name} · KAGE Armory`;

    if (!els.modal.open) {
      els.modal.showModal();
      document.body.classList.add("has-overlay");
    }
    viewer.start();
  }

  function updateModalStock() {
    if (!inspectingId) return;
    const info = stockInfo(inspectingId);
    const inCart = Cart.qtyInCart(inspectingId);
    const max = Cart.maxQty(inspectingId);
    const remaining = Math.max(0, max - inCart);

    const parts = [];
    if (info.state === "unknown") parts.push("Stock will be confirmed at checkout");
    else if (info.label) parts.push(info.label);
    if (inCart) parts.push(`${inCart} already in your loadout`);
    els.mStock.textContent = parts.join(" · ");
    els.mStock.dataset.state = info.state;

    const blocked = info.state === "soldout" || remaining === 0;
    els.mQty.max = String(Math.max(1, remaining));
    els.mQty.disabled = blocked;
    els.mQtyDec.disabled = blocked;
    els.mQtyInc.disabled = blocked;
    els.mAdd.disabled = blocked || info.state === "loading";
    els.mAdd.textContent = info.state === "soldout" ? "Sold Out" : remaining === 0 ? "Limit Reached" : "Add to Loadout";
    if (Number(els.mQty.value) > remaining && remaining > 0) els.mQty.value = String(remaining);
  }

  function readModalQty() {
    const remaining = Math.max(0, Cart.maxQty(inspectingId) - Cart.qtyInCart(inspectingId));
    const raw = els.mQty.value.trim();
    const qty = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(qty) || qty < 1 || qty > remaining) {
      return { ok: false, message: remaining > 0 ? `Choose a quantity from 1 to ${remaining}.` : "No more of this item can be added." };
    }
    return { ok: true, qty };
  }

  function stepQty(delta) {
    const remaining = Math.max(1, Cart.maxQty(inspectingId) - Cart.qtyInCart(inspectingId));
    const current = parseInt(els.mQty.value, 10) || 1;
    els.mQty.value = String(Math.min(remaining, Math.max(1, current + delta)));
    els.mQtyError.textContent = "";
  }

  function closeInspectModal() {
    if (els.modal.open) els.modal.close();
  }

  function onModalClosed() {
    viewer.stop();
    inspectingId = null;
    document.body.classList.remove("has-overlay");
    // Leave the product URL without adding a history entry.
    if (/^#\/product\//.test(location.hash)) {
      history.replaceState(null, "", "#/");
      document.title = TITLE;
    }
  }

  /* ───────────────────────── Router ───────────────────────── */

  const ROUTES = [
    { name: "home", re: /^\/?$/ },
    { name: "product", re: /^\/product\/([a-z0-9-]{1,40})$/ },
    { name: "login", re: /^\/login$/, guest: true, title: "Sign in" },
    { name: "register", re: /^\/register$/, guest: true, title: "Create account" },
    { name: "checkout", re: /^\/checkout$/, auth: true, title: "Checkout" },
    { name: "account", re: /^\/account$/, auth: true, title: "Your account" },
    { name: "order", re: /^\/orders\/([A-Za-z0-9-]{1,40})$/, auth: true, title: "Order" }
  ];

  function parseHash() {
    const hash = location.hash;
    if (!hash.startsWith("#/")) return { path: "/", params: new URLSearchParams(), anchor: hash.slice(1) || null };
    const [path, query] = hash.slice(1).split("?");
    return { path, params: new URLSearchParams(query || ""), anchor: null };
  }

  function matchRoute(path) {
    for (const route of ROUTES) {
      const m = path.match(route.re);
      if (m) return { route, args: m.slice(1) };
    }
    return null;
  }

  function replaceRoute(hash) {
    history.replaceState(null, "", hash);
    handleRoute();
  }

  function showHome(anchor) {
    if (pageCleanup) pageCleanup();
    pageCleanup = null;
    els.pageView.hidden = true;
    els.pageView.innerHTML = "";
    els.homeView.hidden = false;
    document.title = TITLE;
    if (anchor) {
      const target = document.getElementById(anchor);
      if (target) requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  function showPage(title, render) {
    closeInspectModal();
    if (pageCleanup) pageCleanup();
    pageCleanup = null;
    els.homeView.hidden = true;
    els.pageView.hidden = false;
    document.title = `${title} · KAGE Armory`;
    const cleanup = render(els.pageView);
    pageCleanup = typeof cleanup === "function" ? cleanup : null;
    window.scrollTo({ top: 0, behavior: "auto" });
    const heading = els.pageView.querySelector("h1");
    if (heading && !els.pageView.contains(document.activeElement)) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }

  function renderNotFound(container) {
    container.innerHTML = html`
      <section class="page page--center">
        <p class="eyebrow">404 · Lost on the road</p>
        <h1 class="page-title">This path leads nowhere</h1>
        <p class="muted">The page you were looking for doesn't exist.</p>
        <a class="btn btn--crimson" href="#/">Return to the armory</a>
      </section>`.toString();
  }

  function renderAuthUnavailable(container) {
    container.innerHTML = html`
      <section class="page page--center">
        <div class="error-state" role="alert">
          <p>We couldn't verify your session because the server is unreachable.</p>
          <button type="button" class="btn btn--ghost btn--sm" data-retry-auth>Retry</button>
        </div>
      </section>`.toString();
    container.querySelector("[data-retry-auth]").addEventListener("click", async (e) => {
      window.KageUI.setBusy(e.currentTarget, true, "Retrying…");
      await Auth.refresh();
      handleRoute();
    });
  }

  function handleRoute() {
    const { path, params, anchor } = parseHash();
    const matched = matchRoute(path);
    if (!matched) {
      showPage("Not found", renderNotFound);
      return;
    }
    const { route, args } = matched;

    if (route.auth && !Auth.user) {
      if (Auth.status === "error") {
        showPage("Connection problem", renderAuthUnavailable);
        return;
      }
      const reason = redirectReason || "auth";
      redirectReason = null;
      replaceRoute(`#/login?next=${encodeURIComponent(path)}&reason=${reason}`);
      return;
    }
    if (route.guest && Auth.user) {
      replaceRoute("#/account");
      return;
    }

    switch (route.name) {
      case "home":
        closeInspectModal();
        showHome(anchor);
        break;
      case "product":
        showHome(null);
        openInspectModal(args[0]);
        break;
      case "login":
        showPage(route.title, (c) => Auth.renderLogin(c, params));
        break;
      case "register":
        showPage(route.title, (c) => Auth.renderRegister(c, params));
        break;
      case "checkout":
        showPage(route.title, (c) => window.KageCheckout.render(c));
        if (Cart.inventoryStatus() !== "loading") loadInventory(); // re-verify stock before paying
        break;
      case "account":
        showPage(route.title, (c) => Auth.renderAccount(c));
        break;
      case "order":
        showPage(route.title, (c) => window.KageCheckout.renderOrder(c, args[0], params));
        break;
    }
  }

  /* ───────────────────────── Hero ring ───────────────────────── */

  function initHeroRing() {
    const root = document.getElementById("hero-ring");
    if (!root || !window.KageShowcase) return;
    const idxEl = root.querySelector("[data-ring-index]");
    const nameEl = root.querySelector("[data-ring-name]");
    const subEl = root.querySelector("[data-ring-sub]");
    const priceEl = root.querySelector("[data-ring-price]");
    const inspectBtn = root.querySelector("[data-ring-inspect]");
    const ring = window.KageShowcase.createRing(root, items, {
      onChange(item, index) {
        idxEl.textContent = String(index + 1).padStart(2, "0");
        nameEl.textContent = item.name;
        subEl.textContent = `${item.categoryLabel} · ${item.weightKg} kg`;
        priceEl.textContent = R.formatRyo(item.price);
      },
      onSelect(item) {
        location.hash = `#/product/${item.id}`;
      }
    });
    inspectBtn.addEventListener("click", () => {
      location.hash = `#/product/${ring.current().id}`;
    });
  }

  /* ───────────────────────── Boot ───────────────────────── */

  function cacheEls() {
    const $ = (id) => document.getElementById(id);
    Object.assign(els, {
      homeView: $("home-view"),
      pageView: $("page-view"),
      grid: $("armory-grid"),
      filterBar: $("filter-bar"),
      stockBanner: $("stock-banner"),
      netBanner: $("net-banner"),
      modal: $("inspect-modal"),
      mViewer: $("inspect-viewer"),
      mCategory: $("inspect-category"),
      mTitle: $("inspect-title"),
      mDesc: $("inspect-desc"),
      mSpecs: $("inspect-specs"),
      mPrice: $("inspect-price"),
      mWeight: $("inspect-weight"),
      mStock: $("inspect-stock"),
      mQty: $("inspect-qty"),
      mQtyDec: $("inspect-qty-dec"),
      mQtyInc: $("inspect-qty-inc"),
      mQtyError: $("inspect-qty-error"),
      mAdd: $("inspect-add"),
      mClose: $("inspect-close")
    });
  }

  function bindEvents() {
    // Filters (top nav pills + catalog chips are both [data-filter])
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-filter]");
      if (!btn) return;
      setFilter(btn.dataset.filter);
      if (btn.classList.contains("nav-pill")) {
        if (els.homeView.hidden || location.hash.startsWith("#/") && location.hash !== "#/") location.hash = "#armory";
        else document.getElementById("armory").scrollIntoView({ behavior: "smooth" });
      }
    });

    // Re-clicking a link to the current anchor (e.g. #armory) should still scroll.
    document.addEventListener("click", (e) => {
      const link = e.target.closest('a[href^="#"]');
      if (link && link.getAttribute("href") === location.hash && !location.hash.startsWith("#/")) {
        e.preventDefault();
        handleRoute();
      }
    });

    els.grid.addEventListener("click", (e) => {
      const addBtn = e.target.closest("[data-add]");
      if (addBtn) Cart.add(addBtn.dataset.add, 1);
    });

    els.stockBanner.addEventListener("click", (e) => {
      if (e.target.closest("[data-retry-stock]")) loadInventory();
    });

    // Modal
    els.mClose.addEventListener("click", closeInspectModal);
    els.modal.addEventListener("click", (e) => {
      if (e.target === els.modal) closeInspectModal();
    });
    els.modal.addEventListener("close", onModalClosed);
    els.mQtyDec.addEventListener("click", () => stepQty(-1));
    els.mQtyInc.addEventListener("click", () => stepQty(1));
    els.mQty.addEventListener("input", () => {
      els.mQtyError.textContent = "";
    });
    els.mAdd.addEventListener("click", () => {
      if (!inspectingId) return;
      const parsed = readModalQty();
      if (!parsed.ok) {
        els.mQtyError.textContent = parsed.message;
        els.mQty.focus();
        return;
      }
      const result = Cart.add(inspectingId, parsed.qty);
      if (result.ok) closeInspectModal();
    });

    // Cart / inventory / auth reactions
    Cart.subscribe(() => {
      updateCardStates();
      updateModalStock();
    });
    // Only a *signed-in* user losing their session is an expiry; the initial "not signed in"
    // result during boot must not be reported as "session expired".
    let wasSignedIn = !!Auth.user;
    Auth.onChange(() => {
      const lostSession = wasSignedIn && !Auth.user;
      wasSignedIn = !!Auth.user;
      if (!lostSession) return;
      const matched = matchRoute(parseHash().path);
      if (matched && matched.route.auth) {
        redirectReason = "expired";
        handleRoute();
      }
    });
    window.addEventListener("kage:inventory-stale", loadInventory);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && Date.now() - inventoryLoadedAt > 30000) loadInventory();
    });

    // Connectivity
    const updateNet = () => {
      els.netBanner.hidden = navigator.onLine;
      if (navigator.onLine && Cart.inventoryStatus() === "error") loadInventory();
    };
    window.addEventListener("online", updateNet);
    window.addEventListener("offline", updateNet);
    updateNet();

    window.addEventListener("hashchange", handleRoute);
  }

  async function init() {
    cacheEls();
    viewer = window.KageShowcase.createViewer(els.mViewer);
    renderFilters();
    if (window.SamuraiCart) Cart.init();
    renderGrid();
    bindEvents();
    initHeroRing();
    if (window.SamuraiRain) window.SamuraiRain.init(document.getElementById("rain-canvas"));
    if (window.SamuraiEffects) window.SamuraiEffects.init();

    loadInventory();
    await Auth.init(); // route guards need to know who we are
    document.body.classList.remove("is-booting");
    handleRoute();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
