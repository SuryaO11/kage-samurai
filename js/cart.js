/* Samurai Loadout Shopping Cart Module — Add, remove, quantity, weight & Ryō totals. */
(function () {
  "use strict";

  const STORAGE_KEY = "kage_samurai_loadout_v1";
  let cart = loadCart();

  const els = {
    drawer: null,
    backdrop: null,
    itemsWrap: null,
    badge: null,
    weightEl: null,
    totalEl: null,
    feedbackEl: null,
    toggleBtn: null,
    toastEl: null
  };

  let toastTimer = null;

  function loadCart() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Ignore storage restrictions in private mode
    }
  }

  function findCatalogItem(id) {
    return (window.ARMORY_ITEMS || []).find((item) => item.id === id);
  }

  function showToast(message) {
    if (!els.toastEl) return;
    els.toastEl.textContent = message;
    els.toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toastEl.classList.remove("is-visible");
    }, 2200);
  }

  function renderCart() {
    if (!els.itemsWrap) return;

    const totalCount = cart.reduce((sum, entry) => sum + entry.qty, 0);
    let totalCost = 0;
    let totalWeight = 0;

    if (els.badge) els.badge.textContent = String(totalCount);

    if (cart.length === 0) {
      els.itemsWrap.innerHTML =
        '<div class="cart-empty"><p>Your warrior loadout is empty.</p><p>Select blades, armor, or command gear from the armory.</p></div>';
    } else {
      els.itemsWrap.innerHTML = cart
        .map((entry) => {
          const item = findCatalogItem(entry.id);
          if (!item) return "";
          totalCost += item.price * entry.qty;
          totalWeight += item.weightKg * entry.qty;

          return `
            <div class="cart-item" data-cart-id="${item.id}">
              <img src="${item.image}" alt="${item.name}" class="cart-item__img" />
              <div>
                <div class="cart-item__top">
                  <span class="cart-item__name">${item.name}</span>
                  <span class="cart-item__price">${item.price * entry.qty} Ryō</span>
                </div>
                <div class="cart-item__controls">
                  <div class="qty-group">
                    <button type="button" class="qty-btn" data-qty-action="dec" data-id="${item.id}" aria-label="Decrease quantity">&minus;</button>
                    <span class="qty-val">${entry.qty}</span>
                    <button type="button" class="qty-btn" data-qty-action="inc" data-id="${item.id}" aria-label="Increase quantity">+</button>
                  </div>
                  <button type="button" class="remove-btn" data-remove-id="${item.id}">Remove</button>
                </div>
              </div>
            </div>
          `;
        })
        .join("");
    }

    if (els.weightEl) els.weightEl.textContent = `${totalWeight.toFixed(1)} kg`;
    if (els.totalEl) els.totalEl.textContent = `${totalCost.toLocaleString("en-US")} Ryō`;
  }

  function addItem(id) {
    const item = findCatalogItem(id);
    if (!item) return;

    const existing = cart.find((entry) => entry.id === id);
    if (existing) existing.qty += 1;
    else cart.push({ id, qty: 1 });

    saveCart();
    renderCart();
    if (els.feedbackEl) els.feedbackEl.textContent = "";
    showToast(`Added ${item.name} to your loadout`);
  }

  function updateQty(id, delta) {
    const existing = cart.find((entry) => entry.id === id);
    if (!existing) return;

    existing.qty += delta;
    if (existing.qty <= 0) {
      cart = cart.filter((entry) => entry.id !== id);
    }
    saveCart();
    renderCart();
  }

  function removeItem(id) {
    cart = cart.filter((entry) => entry.id !== id);
    saveCart();
    renderCart();
  }

  function clearCart() {
    cart = [];
    saveCart();
    renderCart();
    if (els.feedbackEl) els.feedbackEl.textContent = "Loadout cleared.";
  }

  function checkout() {
    if (cart.length === 0) {
      if (els.feedbackEl) els.feedbackEl.textContent = "Add at least one item before commissioning.";
      return;
    }
    const count = cart.reduce((sum, e) => sum + e.qty, 0);
    cart = [];
    saveCart();
    renderCart();
    if (els.feedbackEl) {
      els.feedbackEl.textContent = `Commission confirmed for ${count} piece${count > 1 ? "s" : ""}. The forge has received your order.`;
    }
  }

  function openDrawer() {
    if (!els.drawer || !els.backdrop) return;
    els.backdrop.hidden = false;
    els.drawer.classList.add("is-open");
    els.drawer.setAttribute("aria-hidden", "false");
    if (els.toggleBtn) els.toggleBtn.setAttribute("aria-expanded", "true");
  }

  function closeDrawer() {
    if (!els.drawer || !els.backdrop) return;
    els.backdrop.hidden = true;
    els.drawer.classList.remove("is-open");
    els.drawer.setAttribute("aria-hidden", "true");
    if (els.toggleBtn) els.toggleBtn.setAttribute("aria-expanded", "false");
  }

  window.SamuraiCart = {
    init() {
      els.drawer = document.getElementById("cart-drawer");
      els.backdrop = document.getElementById("cart-backdrop");
      els.itemsWrap = document.getElementById("cart-items");
      els.badge = document.getElementById("cart-badge");
      els.weightEl = document.getElementById("cart-weight");
      els.totalEl = document.getElementById("cart-total");
      els.feedbackEl = document.getElementById("cart-feedback");
      els.toggleBtn = document.getElementById("cart-toggle");
      els.toastEl = document.getElementById("toast");

      const closeBtn = document.getElementById("cart-close");
      const heroCartBtn = document.getElementById("hero-open-cart");
      const clearBtn = document.getElementById("cart-clear");
      const checkoutBtn = document.getElementById("cart-checkout");

      if (els.toggleBtn) els.toggleBtn.addEventListener("click", openDrawer);
      if (heroCartBtn) heroCartBtn.addEventListener("click", openDrawer);
      if (closeBtn) closeBtn.addEventListener("click", closeDrawer);
      if (els.backdrop) els.backdrop.addEventListener("click", closeDrawer);
      if (clearBtn) clearBtn.addEventListener("click", clearCart);
      if (checkoutBtn) checkoutBtn.addEventListener("click", checkout);

      if (els.itemsWrap) {
        els.itemsWrap.addEventListener("click", (e) => {
          const qtyBtn = e.target.closest("[data-qty-action]");
          if (qtyBtn) {
            const delta = qtyBtn.dataset.qtyAction === "inc" ? 1 : -1;
            updateQty(qtyBtn.dataset.id, delta);
            return;
          }
          const removeBtn = e.target.closest("[data-remove-id]");
          if (removeBtn) {
            removeItem(removeBtn.dataset.removeId);
          }
        });
      }

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && els.drawer && els.drawer.classList.contains("is-open")) {
          closeDrawer();
        }
      });

      renderCart();
    },
    add: addItem,
    open: openDrawer,
    close: closeDrawer
  };
})();
