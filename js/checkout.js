/* Checkout & order confirmation views (authenticated routes). */
(function () {
  "use strict";

  const R = window.KageRules;
  const Api = window.KageApi;
  const { html, toast, setBusy, formValues, showFieldErrors, setFieldError, setFormAlert, formatDate } = window.KageUI;
  const DRAFT_KEY = "kage_checkout_draft";

  function newKey() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "k-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }

  function readDraft() {
    try {
      const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}");
      return d && typeof d === "object" ? d : {};
    } catch {
      return {};
    }
  }

  function saveDraft(values) {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(values));
    } catch {
      /* ignore */
    }
  }

  function field(name, label, value, opts) {
    const o = opts || {};
    return html`
      <div class="field ${o.wide ? "field--wide" : ""}">
        <label for="c-${name}">${label}${o.optional ? html` <span class="muted">(optional)</span>` : ""}</label>
        <input id="c-${name}" name="${name}" type="${o.type || "text"}" autocomplete="${o.autocomplete || "off"}"
          value="${value || ""}" maxlength="${o.max || 120}" aria-describedby="ce-${name}" ${o.optional ? "" : html`required`} />
        <p class="field__error" id="ce-${name}" data-error-for="${name}"></p>
      </div>`;
  }

  function summaryTemplate(summary) {
    const { totals } = summary;
    return html`
      <h2 class="summary__title">Order summary</h2>
      <ul class="summary__lines">
        ${summary.lines.map((l) => html`
          <li class="summary__line ${l.issue ? "is-issue" : ""}">
            ${l.item ? html`<img src="${l.item.image}" alt="" />` : html`<span class="summary__ph" aria-hidden="true">?</span>`}
            <div>
              <p class="summary__name">${l.item ? l.item.name : "Unknown item"}</p>
              <p class="muted">${l.qty} × ${R.formatRyo(l.unitPrice)}</p>
              ${l.issue ? html`<p class="cart-item__issue">${l.issue === "exceeds" ? `Only ${l.live.maxQty} available` : l.issue === "soldout" ? "Sold out" : "No longer available"}</p>` : ""}
            </div>
            <strong>${R.formatRyo(l.lineTotal)}</strong>
          </li>`)}
      </ul>
      <dl class="summary__totals">
        <div><dt>Subtotal</dt><dd>${R.formatRyo(totals.subtotal)}</dd></div>
        <div><dt>Shipping</dt><dd>${totals.shipping === 0 ? "Free" : R.formatRyo(totals.shipping)}</dd></div>
        <div class="summary__grand"><dt>Total</dt><dd data-testid="checkout-total">${R.formatRyo(totals.total)}</dd></div>
      </dl>
      ${summary.issues.length ? html`<p class="form-alert" role="alert">Some items need attention before you can place the order.
        <button type="button" class="link-btn" data-edit-cart>Review loadout</button></p>` : ""}
      <button type="button" class="btn btn--ghost btn--sm btn--full" data-edit-cart>Edit loadout</button>`;
  }

  function render(container) {
    const Cart = window.SamuraiCart;
    const user = window.KageAuth.user;
    let idempotencyKey = newKey();
    let submitting = false;

    const draft = readDraft();
    const initial = { fullName: user.name, country: "Japan", paymentMethod: "cod", ...draft };

    function renderEmpty() {
      container.innerHTML = html`
        <section class="page" aria-labelledby="checkout-title">
          <p class="eyebrow">Commission</p>
          <h1 id="checkout-title" class="page-title">Checkout</h1>
          <div class="empty-state">
            <p>Your loadout is empty — there is nothing to commission yet.</p>
            <a class="btn btn--crimson" href="#armory">Browse the armory</a>
          </div>
        </section>`.toString();
    }

    if (!Cart.getSummary().lines.length) {
      renderEmpty();
      return () => {};
    }

    container.innerHTML = html`
      <section class="page" aria-labelledby="checkout-title">
        <p class="eyebrow">Commission</p>
        <h1 id="checkout-title" class="page-title">Checkout</h1>
        <div class="checkout">
          <form id="checkout-form" class="form checkout__form" novalidate>
            <p class="form-alert" data-form-alert role="alert" hidden></p>
            <fieldset>
              <legend>Delivery address</legend>
              <div class="form-grid">
                ${field("fullName", "Full name", initial.fullName, { autocomplete: "name", max: 80, wide: true })}
                ${field("address", "Street address", initial.address, { autocomplete: "street-address", max: 120, wide: true })}
                ${field("city", "City", initial.city, { autocomplete: "address-level2", max: 60 })}
                ${field("postalCode", "Postal code", initial.postalCode, { autocomplete: "postal-code", max: 10 })}
                ${field("country", "Country", initial.country, { autocomplete: "country-name", max: 56 })}
                ${field("phone", "Phone", initial.phone, { autocomplete: "tel", type: "tel", max: 20, optional: true })}
              </div>
            </fieldset>
            <fieldset>
              <legend>Payment</legend>
              <div class="pay-options">
                ${Object.entries(R.PAYMENT_METHODS).map(([value, label]) => html`
                  <label class="pay-option">
                    <input type="radio" name="paymentMethod" value="${value}" ${initial.paymentMethod === value ? html`checked` : ""} />
                    <span>${label}</span>
                  </label>`)}
              </div>
              <p class="muted small">No card details are collected. You pay the courier on delivery or by bank transfer after confirmation.</p>
              <p class="field__error" data-error-for="paymentMethod"></p>
            </fieldset>
            <button type="submit" class="btn btn--crimson btn--full" id="place-order">Place order</button>
          </form>
          <aside class="summary" id="checkout-summary" aria-live="polite"></aside>
        </div>
      </section>`.toString();

    const form = container.querySelector("#checkout-form");
    const summaryEl = container.querySelector("#checkout-summary");
    const placeBtn = container.querySelector("#place-order");

    function refreshSummary() {
      const summary = Cart.getSummary();
      if (!summary.lines.length && !submitting) {
        renderEmpty();
        return;
      }
      summaryEl.innerHTML = summaryTemplate(summary).toString();
      if (!submitting) placeBtn.disabled = !summary.canCheckout;
    }
    refreshSummary();

    summaryEl.addEventListener("click", (e) => {
      if (e.target.closest("[data-edit-cart]")) Cart.open();
    });

    // A changed cart is a different order → new idempotency key.
    const unsubscribe = Cart.subscribe(() => {
      idempotencyKey = newKey();
      if (container.contains(summaryEl)) refreshSummary();
    });

    const touched = new Set();
    form.addEventListener("input", (e) => {
      const values = formValues(form);
      saveDraft(values);
      if (touched.has(e.target.name)) setFieldError(form, e.target.name, R.validateCheckout(values).errors[e.target.name]);
    });
    form.addEventListener("focusout", (e) => {
      if (!e.target.name || !e.target.value) return;
      touched.add(e.target.name);
      setFieldError(form, e.target.name, R.validateCheckout(formValues(form)).errors[e.target.name]);
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (submitting) return;
      setFormAlert(form, "");
      const check = R.validateCheckout(formValues(form));
      showFieldErrors(form, check.errors);
      if (!check.valid) return;

      const summary = Cart.getSummary();
      if (!summary.lines.length) {
        renderEmpty();
        return;
      }
      if (!summary.canCheckout) {
        setFormAlert(form, "Some items in your loadout are unavailable. Review your loadout to continue.");
        return;
      }

      submitting = true;
      setBusy(placeBtn, true, "Placing order…");
      const { paymentMethod, ...shipping } = check.values;
      try {
        const { order } = await Api.post("/api/orders", {
          items: summary.lines.map((l) => ({ productId: l.id, qty: l.qty })),
          shipping,
          paymentMethod,
          expectedTotal: summary.totals.total,
          idempotencyKey
        });
        submitting = false;
        unsubscribe();
        Cart.clear();
        try {
          sessionStorage.removeItem(DRAFT_KEY);
        } catch {
          /* ignore */
        }
        window.dispatchEvent(new CustomEvent("kage:inventory-stale"));
        toast("Commission confirmed. The forge has received your order.", "success");
        location.hash = `#/orders/${order.id}?placed=1`;
      } catch (err) {
        submitting = false;
        setBusy(placeBtn, false);
        if (err.status === 401) return; // auth module + router redirect to sign-in; the draft is kept
        if (err.code === "VALIDATION_FAILED" && err.fields) {
          showFieldErrors(form, err.fields);
          setFormAlert(form, err.message);
        } else if (err.code === "ITEMS_UNAVAILABLE" || err.code === "PRICE_CHANGED") {
          setFormAlert(form, err.message);
          window.dispatchEvent(new CustomEvent("kage:inventory-stale"));
        } else {
          // Network/timeout: the same idempotency key makes a retry safe (no double orders).
          setFormAlert(form, `${err.message} Your order was not placed twice — it's safe to try again.`);
        }
        refreshSummary();
      }
    });

    return unsubscribe;
  }

  function renderOrder(container, id, params) {
    const placed = params.get("placed") === "1";
    container.innerHTML = html`
      <section class="page" aria-labelledby="order-title">
        <div class="skeleton-list" aria-label="Loading order"><span></span><span></span></div>
      </section>`.toString();

    async function load() {
      try {
        const { order } = await Api.get(`/api/orders/${encodeURIComponent(id)}`);
        if (!container.isConnected) return;
        const addr = order.shippingAddress;
        container.innerHTML = html`
          <section class="page" aria-labelledby="order-title">
            ${placed ? html`<div class="success-banner" role="status">
              <span class="success-banner__mark" aria-hidden="true">✓</span>
              <div><strong>Commission confirmed.</strong> The forge has received your order.</div></div>` : ""}
            <p class="eyebrow">Order ${order.id}</p>
            <h1 id="order-title" class="page-title">${placed ? "Thank you" : "Order details"}</h1>
            <p class="muted">Placed ${formatDate(order.createdAt)} · ${R.PAYMENT_METHODS[order.paymentMethod] || order.paymentMethod} · Status: ${order.status}</p>
            <div class="checkout">
              <div class="summary">
                <h2 class="summary__title">Items</h2>
                <ul class="summary__lines">
                  ${order.items.map((it) => html`
                    <li class="summary__line">
                      <span class="summary__ph" aria-hidden="true">${it.qty}×</span>
                      <div><p class="summary__name">${it.name}</p><p class="muted">${it.qty} × ${R.formatRyo(it.unitPrice)}</p></div>
                      <strong>${R.formatRyo(it.lineTotal)}</strong>
                    </li>`)}
                </ul>
                <dl class="summary__totals">
                  <div><dt>Subtotal</dt><dd>${R.formatRyo(order.subtotal)}</dd></div>
                  <div><dt>Shipping</dt><dd>${order.shipping === 0 ? "Free" : R.formatRyo(order.shipping)}</dd></div>
                  <div class="summary__grand"><dt>Total</dt><dd>${R.formatRyo(order.total)}</dd></div>
                </dl>
              </div>
              <div class="summary">
                <h2 class="summary__title">Deliver to</h2>
                <address class="address">
                  ${addr.fullName}<br />${addr.address}<br />${addr.postalCode} ${addr.city}<br />${addr.country}
                  ${addr.phone ? html`<br />${addr.phone}` : ""}
                </address>
                <div class="stack">
                  <a class="btn btn--crimson btn--full" href="#armory">Continue shopping</a>
                  <a class="btn btn--ghost btn--full" href="#/account">All orders</a>
                </div>
              </div>
            </div>
          </section>`.toString();
      } catch (err) {
        if (!container.isConnected || err.status === 401) return;
        container.innerHTML = html`
          <section class="page">
            <div class="error-state" role="alert">
              <p>${err.status === 404 ? "We couldn't find that order." : err.message}</p>
              ${err.status === 404 ? html`<a class="btn btn--ghost btn--sm" href="#/account">Your orders</a>`
                : html`<button type="button" class="btn btn--ghost btn--sm" data-retry>Retry</button>`}
            </div>
          </section>`.toString();
        const retry = container.querySelector("[data-retry]");
        if (retry) retry.addEventListener("click", load);
      }
    }
    load();
  }

  window.KageCheckout = { render, renderOrder };
})();
