/* Auth module — session state, expiry handling, and the sign-in / register / account views. */
(function () {
  "use strict";

  const R = window.KageRules;
  const Api = window.KageApi;
  const { html, toast, setBusy, formValues, showFieldErrors, setFieldError, setFormAlert, formatDate } = window.KageUI;

  const state = { user: null, expiresAt: 0, status: "loading" }; // loading | ready | error
  const listeners = new Set();
  let expiryTimer = null;

  function emit() {
    listeners.forEach((fn) => fn(state));
  }

  function setUser(user, expiresAt) {
    state.user = user || null;
    state.expiresAt = user ? expiresAt || 0 : 0;
    state.status = "ready";
    scheduleExpiry();
    emit();
  }

  /** Warn & sign out locally the moment the server-side session lapses. */
  function scheduleExpiry() {
    clearTimeout(expiryTimer);
    if (!state.user || !state.expiresAt) return;
    const ms = state.expiresAt - Date.now();
    // setTimeout overflows above ~24.8 days; sessions are much shorter, but guard anyway.
    expiryTimer = setTimeout(() => refresh({ silent: false }), Math.min(Math.max(ms + 500, 0), 2147483000));
  }

  function handleExpired() {
    if (!state.user) return;
    setUser(null);
    toast("Your session has expired. Please sign in again.", "error");
  }

  async function refresh({ silent } = { silent: true }) {
    try {
      const data = await Api.get("/api/auth/me", { skipAuthEvent: true });
      const hadUser = !!state.user;
      if (data.user) setUser(data.user, data.expiresAt);
      else {
        setUser(null);
        if ((hadUser || data.sessionExpired) && !silent) toast("Your session has expired. Please sign in again.", "error");
        else if (data.sessionExpired && !hadUser && silent) toast("Your previous session expired. Please sign in again.", "info");
      }
    } catch (err) {
      // Keep whatever we knew; surface the problem only on first load.
      if (state.status === "loading") {
        state.status = "error";
        emit();
      }
    }
  }

  async function logout() {
    try {
      await Api.post("/api/auth/logout", {}, { skipAuthEvent: true });
    } catch {
      // Even if the network fails, forget the session locally; the cookie expires server-side.
    }
    setUser(null);
    toast("You have been signed out.", "info");
  }

  /* ───────── Header account link ───────── */

  function renderAccountLink() {
    const link = document.getElementById("account-link");
    if (!link) return;
    if (state.user) {
      const first = state.user.name.split(" ")[0];
      link.href = "#/account";
      link.textContent = first.length > 14 ? first.slice(0, 13) + "…" : first;
      link.setAttribute("aria-label", `Your account (${state.user.name})`);
    } else {
      link.href = "#/login";
      link.textContent = "Sign in";
      link.removeAttribute("aria-label");
    }
  }

  /* ───────── Views ───────── */

  function safeNext(next) {
    // Only allow in-app routes; prevents open redirects like //evil.com.
    return typeof next === "string" && /^\/[a-z0-9/_-]*$/i.test(next) && !next.startsWith("//") ? next : "/account";
  }

  function passwordField(name, label, autocomplete) {
    return html`
      <div class="field">
        <label for="f-${name}">${label}</label>
        <div class="field__pw">
          <input id="f-${name}" name="${name}" type="password" autocomplete="${autocomplete}"
            maxlength="${R.LIMITS.passwordMax}" aria-describedby="e-${name}" required />
          <button type="button" class="field__reveal" data-reveal="f-${name}" aria-label="Show password" aria-pressed="false">Show</button>
        </div>
        <p class="field__error" id="e-${name}" data-error-for="${name}"></p>
      </div>`;
  }

  function textField(name, label, type, autocomplete, extra) {
    return html`
      <div class="field">
        <label for="f-${name}">${label}</label>
        <input id="f-${name}" name="${name}" type="${type}" autocomplete="${autocomplete}"
          aria-describedby="e-${name}" ${extra || ""} required />
        <p class="field__error" id="e-${name}" data-error-for="${name}"></p>
      </div>`;
  }

  function bindReveal(root) {
    root.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-reveal]");
      if (!btn) return;
      const input = document.getElementById(btn.dataset.reveal);
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Hide" : "Show";
      btn.setAttribute("aria-pressed", String(show));
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
  }

  /** Validate a field on blur, then live once the user has touched it. */
  function liveValidate(form, validate) {
    const touched = new Set();
    const run = (name) => {
      const errors = validate(formValues(form));
      setFieldError(form, name, errors[name]);
    };
    form.addEventListener("focusout", (e) => {
      const name = e.target.name;
      if (!name || !e.target.value) return;
      touched.add(name);
      run(name);
    });
    form.addEventListener("input", (e) => {
      const name = e.target.name;
      if (touched.has(name)) run(name);
      if (name === "password" && touched.has("confirmPassword")) run("confirmPassword");
    });
  }

  function renderLogin(container, params) {
    const next = safeNext(params.get("next"));
    const reason = params.get("reason");
    const notice = reason === "expired"
      ? "Your session has expired. Please sign in again."
      : reason === "auth" ? "Please sign in to continue." : "";

    container.innerHTML = html`
      <section class="auth-card" aria-labelledby="login-title">
        <p class="eyebrow">Return to the dojo</p>
        <h1 id="login-title" class="page-title">Sign in</h1>
        ${notice ? html`<p class="notice" role="status">${notice}</p>` : ""}
        <form id="login-form" class="form" novalidate>
          <p class="form-alert" data-form-alert role="alert" hidden></p>
          ${textField("email", "Email", "email", "email", html`maxlength="${R.LIMITS.emailMax}" inputmode="email" autocapitalize="off" spellcheck="false"`)}
          ${passwordField("password", "Password", "current-password")}
          <button type="submit" class="btn btn--crimson btn--full">Sign in</button>
        </form>
        <p class="auth-card__alt">New to KAGE? <a href="#/register?next=${encodeURIComponent(next)}">Create an account</a></p>
      </section>`.toString();

    const form = container.querySelector("#login-form");
    bindReveal(form);
    liveValidate(form, (v) => R.validateLogin(v).errors);
    form.elements.email.focus();

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      setFormAlert(form, "");
      const { valid, errors, values } = R.validateLogin(formValues(form));
      showFieldErrors(form, errors);
      if (!valid) return;

      const btn = form.querySelector('button[type="submit"]');
      setBusy(btn, true, "Signing in…");
      try {
        const data = await Api.post("/api/auth/login", values, { skipAuthEvent: true });
        setUser(data.user, data.expiresAt);
        toast(`Welcome back, ${data.user.name.split(" ")[0]}.`, "success");
        location.hash = "#" + next;
      } catch (err) {
        setBusy(btn, false);
        if (err.code === "VALIDATION_FAILED" && err.fields) showFieldErrors(form, err.fields);
        else {
          setFormAlert(form, err.message);
          if (err.code === "INVALID_CREDENTIALS") {
            form.elements.password.value = "";
            form.elements.password.focus();
          }
        }
      }
    });
  }

  function renderRegister(container, params) {
    const next = safeNext(params.get("next"));
    container.innerHTML = html`
      <section class="auth-card" aria-labelledby="register-title">
        <p class="eyebrow">Join the clan</p>
        <h1 id="register-title" class="page-title">Create account</h1>
        <form id="register-form" class="form" novalidate>
          <p class="form-alert" data-form-alert role="alert" hidden></p>
          ${textField("name", "Full name", "text", "name", html`maxlength="${R.LIMITS.nameMax}"`)}
          ${textField("email", "Email", "email", "email", html`maxlength="${R.LIMITS.emailMax}" inputmode="email" autocapitalize="off" spellcheck="false"`)}
          ${passwordField("password", "Password", "new-password")}
          <div class="pw-meter" aria-live="polite">
            <div class="pw-meter__bar"><span id="pw-meter-fill" data-score="0"></span></div>
            <span id="pw-meter-label" class="pw-meter__label"></span>
          </div>
          <ul class="pw-rules" id="pw-rules">
            ${R.passwordChecks("").map((c) => html`<li data-rule="${c.id}">${c.label}</li>`)}
          </ul>
          ${passwordField("confirmPassword", "Confirm password", "new-password")}
          <button type="submit" class="btn btn--crimson btn--full">Create account</button>
        </form>
        <p class="auth-card__alt">Already have an account? <a href="#/login?next=${encodeURIComponent(next)}">Sign in</a></p>
      </section>`.toString();

    const form = container.querySelector("#register-form");
    const validate = (v) => R.validateRegistration(v, { requireConfirm: true }).errors;
    bindReveal(form);
    liveValidate(form, validate);
    form.elements.name.focus();

    const fill = container.querySelector("#pw-meter-fill");
    const label = container.querySelector("#pw-meter-label");
    form.elements.password.addEventListener("input", () => {
      const pw = form.elements.password.value;
      const strength = R.passwordStrength(pw);
      fill.dataset.score = String(strength.score);
      label.textContent = strength.label ? `Strength: ${strength.label}` : "";
      R.passwordChecks(pw).forEach((c) => {
        container.querySelector(`[data-rule="${c.id}"]`).classList.toggle("is-met", c.ok);
      });
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      setFormAlert(form, "");
      const result = R.validateRegistration(formValues(form), { requireConfirm: true });
      showFieldErrors(form, result.errors);
      if (!result.valid) return;

      const btn = form.querySelector('button[type="submit"]');
      setBusy(btn, true, "Creating account…");
      try {
        const data = await Api.post("/api/auth/register", result.values, { skipAuthEvent: true });
        setUser(data.user, data.expiresAt);
        toast(`Account created. Welcome, ${data.user.name.split(" ")[0]}!`, "success");
        location.hash = "#" + next;
      } catch (err) {
        setBusy(btn, false);
        if (err.fields) showFieldErrors(form, err.fields);
        if (err.code === "EMAIL_TAKEN") {
          setFormAlert(form, err.message);
        } else if (!err.fields) setFormAlert(form, err.message);
      }
    });
  }

  function orderRow(o) {
    const count = o.items.reduce((s, i) => s + i.qty, 0);
    return html`
      <li>
        <a class="order-row" href="#/orders/${o.id}">
          <span class="order-row__id">${o.id}</span>
          <span>${formatDate(o.createdAt)}</span>
          <span>${count} piece${count === 1 ? "" : "s"}</span>
          <strong>${R.formatRyo(o.total)}</strong>
        </a>
      </li>`;
  }

  function renderAccount(container) {
    const user = state.user;
    container.innerHTML = html`
      <section class="page" aria-labelledby="account-title">
        <div class="page__head">
          <div>
            <p class="eyebrow">Warrior profile</p>
            <h1 id="account-title" class="page-title">${user.name}</h1>
            <p class="muted">${user.email}${user.createdAt ? html` · Member since ${formatDate(user.createdAt)}` : ""}</p>
          </div>
          <button type="button" id="logout-btn" class="btn btn--ghost">Sign out</button>
        </div>
        <h2 class="section-title section-title--sm">Your commissions</h2>
        <div id="orders-wrap" class="orders" aria-live="polite">
          <div class="skeleton-list" aria-label="Loading orders"><span></span><span></span><span></span></div>
        </div>
      </section>`.toString();

    container.querySelector("#logout-btn").addEventListener("click", async (e) => {
      setBusy(e.currentTarget, true, "Signing out…");
      // Leave the protected page first so the route guard doesn't treat this as an expired session.
      location.hash = "#/";
      await logout();
    });

    const wrap = container.querySelector("#orders-wrap");
    async function load() {
      wrap.innerHTML = html`<div class="skeleton-list" aria-label="Loading orders"><span></span><span></span><span></span></div>`.toString();
      try {
        const { orders } = await Api.get("/api/orders");
        if (!wrap.isConnected) return;
        wrap.innerHTML = orders.length
          ? html`<ul class="order-list">${orders.map(orderRow)}</ul>`.toString()
          : html`<div class="empty-state"><p>No commissions yet.</p><a class="btn btn--crimson btn--sm" href="#armory">Browse the armory</a></div>`.toString();
      } catch (err) {
        if (!wrap.isConnected || err.status === 401) return;
        wrap.innerHTML = html`<div class="error-state" role="alert"><p>${err.message}</p>
          <button type="button" class="btn btn--ghost btn--sm" data-retry>Retry</button></div>`.toString();
        wrap.querySelector("[data-retry]").addEventListener("click", load);
      }
    }
    load();
  }

  window.KageAuth = {
    async init() {
      window.addEventListener("kage:unauthorized", (e) => {
        if (state.user && e.detail && (e.detail.code === "SESSION_EXPIRED" || e.detail.code === "AUTH_REQUIRED")) handleExpired();
      });
      // Re-check when the tab regains focus (sessions may lapse or be revoked meanwhile).
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && state.user) refresh({ silent: false });
      });
      listeners.add(renderAccountLink);
      await refresh({ silent: true });
      renderAccountLink();
    },
    get user() {
      return state.user;
    },
    get status() {
      return state.status;
    },
    refresh,
    logout,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    renderLogin,
    renderRegister,
    renderAccount
  };
})();
