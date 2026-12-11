"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const R = require("../js/validation.js");

test("email validation", () => {
  for (const ok of ["a@b.co", "first.last+tag@sub.example.org", "  MiXeD@Example.com "]) assert.equal(R.validateEmail(ok), null, ok);
  for (const bad of ["", "   ", "a", "a@b", "a@b.c", "@b.com", "a@.com", "a@b..com", "a b@c.com", "a@b.com.", null, 42]) {
    assert.ok(R.validateEmail(bad), String(bad));
  }
  assert.equal(R.normalizeEmail("  MiXeD@Example.com "), "mixed@example.com");
});

test("password rules and strength", () => {
  assert.equal(R.validatePassword("Katana2024x"), null);
  assert.match(R.validatePassword(""), /required/);
  assert.match(R.validatePassword("abc"), /too weak/);
  assert.match(R.validatePassword("Password1"), /too common/);
  assert.match(R.validatePassword("A1" + "a".repeat(200)), /at most/);
  assert.equal(R.passwordStrength("").score, 0);
  assert.ok(R.passwordStrength("abc").score <= 1);
  assert.equal(R.passwordStrength("Very-Long-Pass-99!").score, 4);
});

test("registration requires matching confirmation when asked", () => {
  const r = R.validateRegistration({ name: "Tomoe", email: "t@g.jp", password: "Gozen1184x", confirmPassword: "nope" }, { requireConfirm: true });
  assert.equal(r.valid, false);
  assert.ok(r.errors.confirmPassword);
  assert.equal(R.validateRegistration({ name: " Tomoe  Gozen ", email: "t@g.jp", password: "Gozen1184x" }).values.name, "Tomoe Gozen");
});

test("quantity limits", () => {
  assert.equal(R.isValidQty(1), true);
  assert.equal(R.isValidQty(R.LIMITS.maxQtyPerItem), true);
  for (const bad of [0, -1, 1.5, "2", NaN, R.LIMITS.maxQtyPerItem + 1]) assert.equal(R.isValidQty(bad), false, String(bad));
  assert.equal(R.maxQtyFor(3), 3);
  assert.equal(R.maxQtyFor(100), R.LIMITS.maxQtyPerItem);
  assert.equal(R.maxQtyFor(0), 0);
  assert.equal(R.maxQtyFor(undefined), 0);
});

test("totals use integer math and the shipping threshold", () => {
  assert.deepEqual(R.computeTotals([]), { count: 0, subtotal: 0, shipping: 0, total: 0 });
  assert.deepEqual(R.computeTotals([{ unitPrice: 185, qty: 3 }]), { count: 3, subtotal: 555, shipping: 30, total: 585 });
  const t = R.computeTotals([{ unitPrice: 500, qty: 2 }]);
  assert.equal(t.shipping, 0);
  assert.equal(t.total, 1000);
  assert.equal(R.formatRyo(12345), "12,345 Ryō");
});
