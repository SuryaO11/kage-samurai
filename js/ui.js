/* UI helpers — auto-escaping templates, toasts, busy buttons and form error rendering. */
(function () {
  "use strict";

  const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
  }

  /** Trusted HTML marker — only produced by html`` or raw() on developer-controlled strings. */
  function SafeHtml(value) {
    this.value = value;
  }
  SafeHtml.prototype.toString = function () {
    return this.value;
  };

  function renderValue(v) {
    if (v === null || v === undefined || v === false) return "";
    if (v instanceof SafeHtml) return v.value;
    if (Array.isArray(v)) return v.map(renderValue).join("");
    return escapeHtml(v);
  }

  /** Tagged template that escapes every interpolation unless it is already SafeHtml. */
  function html(strings, ...values) {
    let out = strings[0];
    for (let i = 0; i < values.length; i++) out += renderValue(values[i]) + strings[i + 1];
    return new SafeHtml(out);
  }

  const raw = (value) => new SafeHtml(String(value));

  /* ───────── Toasts ───────── */
  let toastTimer = null;
  function toast(message, type) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.dataset.type = type || "info";
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-visible"), type === "error" ? 4200 : 2600);
  }

  /* ───────── Busy buttons ───────── */
  function setBusy(button, busy, busyLabel) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      button.innerHTML = html`<span class="spinner" aria-hidden="true"></span><span>${busyLabel || "Working…"}</span>`.toString();
    } else {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      if (button.dataset.idleLabel) button.textContent = button.dataset.idleLabel;
      delete button.dataset.idleLabel;
    }
  }

  /* ───────── Forms ───────── */
  function formValues(form) {
    const out = {};
    new FormData(form).forEach((value, key) => {
      out[key] = typeof value === "string" ? value : "";
    });
    return out;
  }

  function setFieldError(form, name, message) {
    const input = form.elements.namedItem(name);
    const slot = form.querySelector(`[data-error-for="${name}"]`);
    const targets = input && typeof input.length === "number" && !input.tagName ? Array.from(input) : [input];
    targets.forEach((el) => {
      if (!el || !el.setAttribute) return;
      if (message) el.setAttribute("aria-invalid", "true");
      else el.removeAttribute("aria-invalid");
    });
    if (slot) slot.textContent = message || "";
  }

  /** Shows errors for the given fields; clears all others. Focuses the first invalid field. */
  function showFieldErrors(form, errors, { focus = true } = {}) {
    const names = new Set();
    Array.from(form.elements).forEach((el) => el.name && names.add(el.name));
    names.forEach((name) => setFieldError(form, name, errors[name]));
    if (focus) {
      const first = Array.from(form.elements).find((el) => el.name && errors[el.name]);
      if (first) first.focus();
    }
  }

  function setFormAlert(form, message, type) {
    const alert = form.querySelector("[data-form-alert]");
    if (!alert) return;
    alert.textContent = message || "";
    alert.dataset.type = type || "error";
    alert.hidden = !message;
  }

  function formatDate(ms) {
    return new Date(ms).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  }

  window.KageUI = { escapeHtml, html, raw, toast, setBusy, formValues, setFieldError, showFieldErrors, setFormAlert, formatDate };
})();
