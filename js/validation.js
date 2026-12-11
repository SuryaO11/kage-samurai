/* Shared validation & pricing rules — loaded by the browser (window.KageRules)
 * and by the Node server (require). One source of truth so client-side hints
 * and server-side enforcement can never drift apart.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KageRules = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const LIMITS = Object.freeze({
    nameMin: 2,
    nameMax: 60,
    emailMax: 254,
    passwordMin: 8,
    passwordMax: 128,
    maxQtyPerItem: 10,
    maxCartLines: 50
  });

  const PRICING = Object.freeze({
    freeShippingThreshold: 1000, // Ryō
    flatShipping: 30 // Ryō
  });

  const PAYMENT_METHODS = Object.freeze({
    cod: "Pay on delivery",
    bank: "Bank transfer"
  });

  const PRODUCT_ID_RE = /^[a-z0-9-]{1,40}$/;
  // Local part without whitespace/quotes/brackets; dot-separated domain labels; alphabetic TLD.
  const EMAIL_RE = /^[^\s@"(),:;<>[\\\]]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;
  const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

  const COMMON_PASSWORDS = new Set([
    "password1", "password12", "password123", "passw0rd", "passw0rd1", "qwerty123", "qwerty1234",
    "welcome1", "welcome123", "letmein1", "letmein123", "admin123", "admin1234", "iloveyou1",
    "abc12345", "abcd1234", "samurai1", "samurai123", "changeme1", "trustno1", "football1",
    "baseball1", "monkey123", "dragon123", "sunshine1", "princess1", "master123", "1q2w3e4r"
  ]);

  function str(value) {
    return typeof value === "string" ? value : "";
  }

  function normalizeEmail(value) {
    return str(value).trim().toLowerCase();
  }

  function cleanText(value) {
    return str(value).trim().replace(/\s+/g, " ");
  }

  function validateName(value) {
    const name = cleanText(value);
    if (!name) return "Name is required.";
    if (CONTROL_CHARS_RE.test(str(value))) return "Name contains invalid characters.";
    if (name.length < LIMITS.nameMin) return `Name must be at least ${LIMITS.nameMin} characters.`;
    if (name.length > LIMITS.nameMax) return `Name must be at most ${LIMITS.nameMax} characters.`;
    return null;
  }

  function validateEmail(value) {
    const email = normalizeEmail(value);
    if (!email) return "Email is required.";
    if (email.length > LIMITS.emailMax || !EMAIL_RE.test(email) || email.includes("..")) {
      return "Enter a valid email address, like name@example.com.";
    }
    return null;
  }

  /** Returns the list of unmet password rules (empty = rules satisfied). */
  function passwordChecks(value) {
    const pw = str(value);
    return [
      { id: "length", label: `At least ${LIMITS.passwordMin} characters`, ok: pw.length >= LIMITS.passwordMin },
      { id: "lower", label: "A lowercase letter", ok: /[a-z]/.test(pw) },
      { id: "upper", label: "An uppercase letter", ok: /[A-Z]/.test(pw) },
      { id: "digit", label: "A number", ok: /[0-9]/.test(pw) }
    ];
  }

  function validatePassword(value) {
    const pw = str(value);
    if (!pw) return "Password is required.";
    if (pw.length > LIMITS.passwordMax) return `Password must be at most ${LIMITS.passwordMax} characters.`;
    const missing = passwordChecks(pw).filter((c) => !c.ok);
    if (missing.length) {
      return "Password is too weak. It needs: " + missing.map((c) => c.label.toLowerCase()).join(", ") + ".";
    }
    if (COMMON_PASSWORDS.has(pw.toLowerCase())) {
      return "This password is too common. Choose something harder to guess.";
    }
    return null;
  }

  /** 0 (empty) – 4 (strong). Purely a UX hint; acceptance is validatePassword(). */
  function passwordStrength(value) {
    const pw = str(value);
    if (!pw) return { score: 0, label: "" };
    let score = passwordChecks(pw).filter((c) => c.ok).length - 1; // 0..3
    if (pw.length >= 12 && /[^A-Za-z0-9]/.test(pw)) score += 1;
    if (validatePassword(pw)) score = Math.min(score, 1);
    score = Math.max(1, Math.min(4, score));
    return { score, label: ["", "Weak", "Fair", "Good", "Strong"][score] };
  }

  function result(errors, values) {
    return { valid: Object.keys(errors).length === 0, errors, values };
  }

  function validateRegistration(input, options) {
    const data = input && typeof input === "object" ? input : {};
    const requireConfirm = !!(options && options.requireConfirm);
    const errors = {};
    const nameErr = validateName(data.name);
    const emailErr = validateEmail(data.email);
    const pwErr = validatePassword(data.password);
    if (nameErr) errors.name = nameErr;
    if (emailErr) errors.email = emailErr;
    if (pwErr) errors.password = pwErr;
    if (requireConfirm) {
      if (!str(data.confirmPassword)) errors.confirmPassword = "Please confirm your password.";
      else if (str(data.confirmPassword) !== str(data.password)) errors.confirmPassword = "Passwords do not match.";
    }
    return result(errors, {
      name: cleanText(data.name),
      email: normalizeEmail(data.email),
      password: str(data.password)
    });
  }

  function validateLogin(input) {
    const data = input && typeof input === "object" ? input : {};
    const errors = {};
    const emailErr = validateEmail(data.email);
    if (emailErr) errors.email = emailErr;
    if (!str(data.password)) errors.password = "Password is required.";
    else if (str(data.password).length > LIMITS.passwordMax) errors.password = "Incorrect email or password.";
    return result(errors, { email: normalizeEmail(data.email), password: str(data.password) });
  }

  const SHIPPING_FIELDS = {
    fullName: { label: "Full name", min: 2, max: 80 },
    address: { label: "Street address", min: 5, max: 120 },
    city: { label: "City", min: 2, max: 60 },
    postalCode: { label: "Postal code", min: 3, max: 10, pattern: /^[A-Za-z0-9][A-Za-z0-9 -]*$/ },
    country: { label: "Country", min: 2, max: 56 }
  };

  function validateCheckout(input) {
    const data = input && typeof input === "object" ? input : {};
    const errors = {};
    const values = {};
    Object.keys(SHIPPING_FIELDS).forEach((key) => {
      const rule = SHIPPING_FIELDS[key];
      const rawValue = str(data[key]);
      const value = cleanText(rawValue);
      values[key] = value;
      if (!value) errors[key] = `${rule.label} is required.`;
      else if (CONTROL_CHARS_RE.test(rawValue)) errors[key] = `${rule.label} contains invalid characters.`;
      else if (value.length < rule.min) errors[key] = `${rule.label} must be at least ${rule.min} characters.`;
      else if (value.length > rule.max) errors[key] = `${rule.label} must be at most ${rule.max} characters.`;
      else if (rule.pattern && !rule.pattern.test(value)) errors[key] = `Enter a valid ${rule.label.toLowerCase()}.`;
    });
    const phone = cleanText(data.phone);
    values.phone = phone;
    if (phone && !/^\+?[0-9 ()-]{7,20}$/.test(phone)) errors.phone = "Enter a valid phone number or leave it empty.";
    values.paymentMethod = str(data.paymentMethod);
    if (!Object.prototype.hasOwnProperty.call(PAYMENT_METHODS, values.paymentMethod)) {
      errors.paymentMethod = "Choose a payment method.";
    }
    return result(errors, values);
  }

  function isValidProductId(id) {
    return typeof id === "string" && PRODUCT_ID_RE.test(id);
  }

  function isValidQty(qty) {
    return Number.isInteger(qty) && qty >= 1 && qty <= LIMITS.maxQtyPerItem;
  }

  /** Highest quantity a shopper may hold for a product with the given stock. */
  function maxQtyFor(stock) {
    const s = Number.isInteger(stock) && stock > 0 ? stock : 0;
    return Math.min(LIMITS.maxQtyPerItem, s);
  }

  /** Integer-only totals. lines: [{ unitPrice, qty }] */
  function computeTotals(lines) {
    let subtotal = 0;
    let count = 0;
    (lines || []).forEach((line) => {
      subtotal += line.unitPrice * line.qty;
      count += line.qty;
    });
    const shipping = subtotal === 0 || subtotal >= PRICING.freeShippingThreshold ? 0 : PRICING.flatShipping;
    return { count, subtotal, shipping, total: subtotal + shipping };
  }

  function formatRyo(amount) {
    return `${Number(amount).toLocaleString("en-US")} Ryō`;
  }

  return {
    LIMITS,
    PRICING,
    PAYMENT_METHODS,
    normalizeEmail,
    cleanText,
    validateName,
    validateEmail,
    validatePassword,
    passwordChecks,
    passwordStrength,
    validateRegistration,
    validateLogin,
    validateCheckout,
    isValidProductId,
    isValidQty,
    maxQtyFor,
    computeTotals,
    formatRyo
  };
});
