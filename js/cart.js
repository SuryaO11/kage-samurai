/* Samurai Loadout Shopping Cart Module — add, remove, quantity limits, live stock & Ryō totals.
 *
 * Fixes vs. the original module:
 *  - localStorage contents are sanitized (corrupt JSON, bad qty, duplicate/unknown ids no longer crash or NaN totals)
 *  - quantity is capped per item AND by live stock; sold-out items cannot be added
 *  - badge, line list and totals are computed from the same lines (they used to disagree)
 *  - the closed drawer is `inert` (was tabbable while hidden) and focus is managed
 *  - carts stay in sync across tabs; checkout goes through the real, authenticated order API
 */
(function () {
  "use strict";

  const R = window.KageRules;
  const { html, toast } = window.KageUI;
  const STORAGE_KEY = "kage_samurai_loadout_v1"; // unchanged key keeps existing visitors' carts

  let lines = loadCart();
  let inventory = new Map(); // id -> live product from GET /api/products
  let inventoryStatus = "loading"; // loading | ready | error
  const listeners = new Set();
  let lastFocus = null;

  const els = {};

  /* ───────── Persistence ───────── */

  function sanitize(rawLines) {
    if (!Array.isArray(rawLines)) return [];
    const merged = new Map();
    rawLines.forEach((entry) => {
      if (!entry || typeof entry !== "object" || !R.isValidProductId(entry.id)) return;
      const qty = Math.floor(Number(entry.qty));
      if (!Number.isFinite(qty) || qty < 1) return;
      merged.set(entry.id, Math.min(R.LIMITS.maxQtyPerItem, (merged.get(entry.id) || 0) + qty));
    });
    return Array.from(merged, ([id, qty]) => ({ id, qty })).slice(0, R.LIMITS.maxCartLines);
  }

  function loadCart() {
    try {
      return sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"));
    } catch {
      return [];
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    } catch {
      // Storage may be unavailable (private mode / quota) — cart still works for this page view.
    }
  }

  function commit() {
    saveCart();
    emit();
  }

  function emit() {
    renderCart();
    listeners.forEach((fn) => fn());
  }

  /* ───────── Catalog lookups ───────── */

  function catalogItem(id) {
    return (window.ARMORY_ITEMS || []).find((item) => item.id === id) || null;
  }

  /** Max quantity allowed right now (stock-aware once inventory is known). */
  function maxQty(id) {
    const live = inventory.get(id);
    if (inventoryStatus === "ready") return live ? live.maxQty : 0;
    return R.LIMITS.maxQtyPerItem;
  }

  function qtyInCart(id) {
    const line = lines.find((l) => l.id === id);
    return line ? line.qty : 0;
  }

  /** Lines enriched with product data, prices and any blocking issue. */
  function getLines() {
    return lines.map((line) => {
      const item = catalogItem(line.id);
      const live = inventory.get(line.id);
      let issue = null;
      if (!item || (inventoryStatus === "ready" && !live)) issue = "unavailable";
      else if (inventoryStatus === "ready" && !live.available) issue = "soldout";
      else if (inventoryStatus === "ready" && line.qty > live.maxQty) issue = "exceeds";
      const unitPrice = live ? live.price : item ? item.price : 0;
      return {
        id: line.id,
        qty: line.qty,
        item,
        live,
        issue,
        unitPrice,
        lineTotal: unitPrice * line.qty,
        maxQty: maxQty(line.id)
      };
    });
  }

  /** Totals over purchasable lines (unavailable / sold-out lines are excluded and flagged). */
  function getSummary() {
    const all = getLines();
    const priced = all.filter((l) => l.item && l.issue !== "unavailable" && l.issue !== "soldout");
    const totals = R.computeTotals(priced);
    const weight = priced.reduce((sum, l) => sum + l.item.weightKg * l.qty, 0);
    return {
      lines: all,
      count: all.reduce((sum, l) => sum + l.qty, 0),
      totals,
      weight,
      issues: all.filter((l) => l.issue),
      canCheckout: all.length > 0 && inventoryStatus !== "loading" && all.every((l) => !l.issue)
    };
  }

  /* ───────── Mutations ───────── */

  function addItem(id, qty) {
    const amount = qty === undefined ? 1 : qty;
    const item = catalogItem(id);
    if (!item) {
      toast("That item is no longer available.", "error");
      return { ok: false, reason: "unavailable" };
    }
    if (!Number.isInteger(amount) || amount < 1) return { ok: false, reason: "invalid" };

    const limit = maxQty(id);
    if (limit === 0) {
      toast(`${item.name} is sold out.`, "error");
      return { ok: false, reason: "soldout" };
    }
    const current = qtyInCart(id);
    if (current >= limit) {
      toast(`You already have the maximum of ${limit} × ${item.name} in your loadout.`, "error");
      return { ok: false, reason: "limit" };
    }
    const next = Math.min(limit, current + amount);
    const added = next - current;
    const existing = lines.find((l) => l.id === id);
    if (existing) existing.qty = next;
    else if (lines.length >= R.LIMITS.maxCartLines) {
      toast("Your loadout is full. Remove an item first.", "error");
      return { ok: false, reason: "full" };
    } else lines.push({ id, qty: next });

    commit();
    setFeedback("");
    if (added < amount) toast(`Only ${added} more ${item.name} could be added (limit ${limit}).`, "info");
    else toast(`Added ${added > 1 ? added + " × " : ""}${item.name} to your loadout`, "success");
    bumpBadge();
    return { ok: true, added };
  }

  function setQty(id, qty) {
    const line = lines.find((l) => l.id === id);
    if (!line) return;
    if (qty <= 0) {
      removeItem(id);
      return;
    }
    const limit = Math.max(1, maxQty(id));
    line.qty = Math.min(qty, limit);
    commit();
  }

  function removeItem(id) {
    const item = catalogItem(id);
    lines = lines.filter((l) => l.id !== id);
    commit();
    if (item) setFeedback(`${item.name} removed.`);
  }

  function clearCart() {
    lines = [];
    commit();
  }

  /** Bring a line down to what's actually in stock (used from the cart warning). */
  function fixLine(id) {
    const live = inventory.get(id);
    if (!live || !live.available) removeItem(id);
    else setQty(id, live.maxQty);
  }

  function setInventory(products, status) {
    inventoryStatus = status;
    if (Array.isArray(products)) inventory = new Map(products.map((p) => [p.id, p]));
    emit();
  }

  /* ───────── Rendering ───────── */

  function setFeedback(message) {
    if (els.feedbackEl) els.feedbackEl.textContent = message;
  }

  function bumpBadge() {
    if (!els.badge) return;
    els.badge.classList.remove("is-bumped");
    void els.badge.offsetWidth; // restart animation
    els.badge.classList.add("is-bumped");
  }

  const ISSUE_TEXT = {
    unavailable: () => "No longer available — please remove.",
    soldout: () => "Sold out — please remove.",
    exceeds: (l) => `Only ${l.live.maxQty} available.`
  };

  function lineTemplate(l) {
    if (!l.item) {
      return html`
        <div class="cart-item cart-item--issue" data-cart-id="${l.id}">
          <div class="cart-item__img cart-item__img--missing" aria-hidden="true">?</div>
          <div>
            <div class="cart-item__top"><span class="cart-item__name">Unknown item</span></div>
            <p class="cart-item__issue">${ISSUE_TEXT.unavailable(l)}</p>
            <div class="cart-item__controls">
              <span></span>
              <button type="button" class="remove-btn" data-remove-id="${l.id}">Remove</button>
            </div>
          </div>
        </div>`;
    }
    const atMax = l.qty >= l.maxQty;
    const fixLabel = l.issue === "exceeds" ? `Set to ${l.live.maxQty}` : "Remove";
    return html`
      <div class="cart-item ${l.issue ? "cart-item--issue" : ""}" data-cart-id="${l.id}">
        <img src="${l.item.image}" alt="" class="cart-item__img" />
        <div>
          <div class="cart-item__top">
            <span class="cart-item__name">${l.item.name}</span>
            <span class="cart-item__price">${R.formatRyo(l.lineTotal)}</span>
          </div>
          <p class="cart-item__unit">${R.formatRyo(l.unitPrice)} each</p>
          ${l.issue ? html`<p class="cart-item__issue" role="alert">${ISSUE_TEXT[l.issue](l)}
            <button type="button" class="link-btn" data-fix-id="${l.id}">${fixLabel}</button></p>` : ""}
          <div class="cart-item__controls">
            <div class="qty-group" role="group" aria-label="Quantity for ${l.item.name}">
              <button type="button" class="qty-btn" data-qty-action="dec" data-id="${l.id}" aria-label="Decrease quantity of ${l.item.name}">&minus;</button>
              <span class="qty-val" aria-live="polite">${l.qty}</span>
              <button type="button" class="qty-btn" data-qty-action="inc" data-id="${l.id}"
                aria-label="Increase quantity of ${l.item.name}" ${atMax ? html`disabled title="Maximum ${l.maxQty} per order"` : ""}>+</button>
            </div>
            <button type="button" class="remove-btn" data-remove-id="${l.id}" aria-label="Remove ${l.item.name}">Remove</button>
          </div>
        </div>
      </div>`;
  }

  function renderCart() {
    if (!els.itemsWrap) return;
    const summary = getSummary();

    if (els.badge) {
      els.badge.textContent = String(summary.count);
      els.toggleBtn.setAttribute("aria-label", `Open loadout cart, ${summary.count} item${summary.count === 1 ? "" : "s"}`);
    }

    if (summary.lines.length === 0) {
      els.itemsWrap.innerHTML = html`
        <div class="cart-empty">
          <p>Your warrior loadout is empty.</p>
          <p>Select blades, armor, attire or accessories from the armory.</p>
          <button type="button" class="btn btn--ghost btn--sm" data-browse>Browse Armory</button>
        </div>`.toString();
    } else {
      els.itemsWrap.innerHTML = html`${summary.lines.map(lineTemplate)}`.toString();
    }

    const { totals } = summary;
    els.weightEl.textContent = `${summary.weight.toFixed(1)} kg`;
    els.subtotalEl.textContent = R.formatRyo(totals.subtotal);
    els.shippingEl.textContent = totals.subtotal === 0 ? "—" : totals.shipping === 0 ? "Free" : R.formatRyo(totals.shipping);
    els.totalEl.textContent = R.formatRyo(totals.total);
    const remaining = R.PRICING.freeShippingThreshold - totals.subtotal;
    els.shipHint.textContent = totals.subtotal > 0 && remaining > 0
      ? `Add ${R.formatRyo(remaining)} more for free shipping.`
      : "";

    els.checkoutBtn.disabled = !summary.canCheckout;
    els.clearBtn.disabled = summary.lines.length === 0;
    if (summary.issues.length) setFeedback("Resolve the highlighted items to continue.");
    else if (inventoryStatus === "error" && summary.lines.length) setFeedback("Live stock couldn't be checked — it will be verified at checkout.");
  }

  /* ───────── Drawer ───────── */

  function isOpen() {
    return !!els.drawer && els.drawer.classList.contains("is-open");
  }

  function openDrawer() {
    if (!els.drawer || isOpen()) return;
    lastFocus = document.activeElement;
    els.backdrop.hidden = false;
    els.drawer.inert = false;
    els.drawer.classList.add("is-open");
    els.drawer.setAttribute("aria-hidden", "false");
    els.toggleBtn.setAttribute("aria-expanded", "true");
    document.body.classList.add("has-overlay");
    requestAnimationFrame(() => els.closeBtn.focus());
  }

  function closeDrawer() {
    if (!els.drawer || !isOpen()) return;
    els.backdrop.hidden = true;
    els.drawer.classList.remove("is-open");
    els.drawer.setAttribute("aria-hidden", "true");
    els.drawer.inert = true;
    els.toggleBtn.setAttribute("aria-expanded", "false");
    document.body.classList.remove("has-overlay");
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }

  function trapFocus(e) {
    if (e.key !== "Tab" || !isOpen()) return;
    const focusables = Array.from(els.drawer.querySelectorAll("button:not([disabled]), [href], input"));
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  window.SamuraiCart = {
    init() {
      const $ = (id) => document.getElementById(id);
      els.drawer = $("cart-drawer");
      els.backdrop = $("cart-backdrop");
      els.itemsWrap = $("cart-items");
      els.badge = $("cart-badge");
      els.weightEl = $("cart-weight");
      els.subtotalEl = $("cart-subtotal");
      els.shippingEl = $("cart-shipping");
      els.shipHint = $("cart-ship-hint");
      els.totalEl = $("cart-total");
      els.feedbackEl = $("cart-feedback");
      els.toggleBtn = $("cart-toggle");
      els.closeBtn = $("cart-close");
      els.clearBtn = $("cart-clear");
      els.checkoutBtn = $("cart-checkout");

      els.drawer.inert = true;
      els.toggleBtn.addEventListener("click", openDrawer);
      const heroCartBtn = $("hero-open-cart");
      if (heroCartBtn) heroCartBtn.addEventListener("click", openDrawer);
      els.closeBtn.addEventListener("click", closeDrawer);
      els.backdrop.addEventListener("click", closeDrawer);
      els.clearBtn.addEventListener("click", () => {
        if (!lines.length) return;
        if (!window.confirm("Remove every item from your loadout?")) return;
        clearCart();
        setFeedback("Loadout cleared.");
      });
      els.checkoutBtn.addEventListener("click", () => {
        closeDrawer();
        location.hash = "#/checkout";
      });

      els.itemsWrap.addEventListener("click", (e) => {
        const qtyBtn = e.target.closest("[data-qty-action]");
        if (qtyBtn) {
          const id = qtyBtn.dataset.id;
          const delta = qtyBtn.dataset.qtyAction === "inc" ? 1 : -1;
          if (delta > 0 && qtyInCart(id) >= maxQty(id)) {
            toast(`Maximum ${maxQty(id)} per order for this item.`, "error");
            return;
          }
          setQty(id, qtyInCart(id) + delta);
          return;
        }
        const removeBtn = e.target.closest("[data-remove-id]");
        if (removeBtn) {
          removeItem(removeBtn.dataset.removeId);
          return;
        }
        const fixBtn = e.target.closest("[data-fix-id]");
        if (fixBtn) {
          fixLine(fixBtn.dataset.fixId);
          return;
        }
        if (e.target.closest("[data-browse]")) {
          closeDrawer();
          location.hash = "#armory";
        }
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && isOpen()) closeDrawer();
        trapFocus(e);
      });

      // Keep multiple tabs consistent.
      window.addEventListener("storage", (e) => {
        if (e.key !== STORAGE_KEY) return;
        lines = loadCart();
        emit();
      });

      renderCart();
    },
    add: addItem,
    setQty,
    remove: removeItem,
    clear: clearCart,
    fix: fixLine,
    open: openDrawer,
    close: closeDrawer,
    isOpen,
    getLines,
    getSummary,
    qtyInCart,
    maxQty,
    setInventory,
    inventoryStatus: () => inventoryStatus,
    inventory: (id) => inventory.get(id) || null,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  };
})();
