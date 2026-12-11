"use strict";
/* End-to-end tests: real Chrome (via playwright-core) against a fresh in-memory server per test. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startServer } = require("./helpers");

let chromium;
try {
  ({ chromium } = require("playwright-core"));
} catch {
  chromium = null;
}

const SHOTS = path.join(__dirname, "..", "test-results");
const PASSWORD = "Shogun-Steel-77";
let browser;

before(async () => {
  if (!chromium) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL || "chrome" });
});
after(async () => {
  if (browser) await browser.close();
});

/** Fresh server + page; collects console errors so every test also asserts "no JS errors". */
async function setup(t, { serverOptions, viewport, expectConsoleErrors } = {}) {
  if (!browser) {
    t.skip("Chrome/playwright-core not available");
    return null;
  }
  const srv = await startServer(serverOptions);
  const context = await browser.newContext({ viewport: viewport || { width: 1280, height: 860 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // Failed requests we intentionally provoke (401/409/aborted) are logged by Chrome as resource errors.
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on("dialog", (d) => d.accept());
  t.after(async () => {
    if (!expectConsoleErrors) assert.deepEqual(errors, [], "unexpected console errors");
    await context.close();
    await srv.stop();
  });
  const go = async (hash = "") => {
    await page.goto(srv.base + "/" + hash);
    await page.waitForFunction(() => document.querySelectorAll(".gear-card").length > 0);
  };
  return { page, srv, go, errors };
}

const badge = (page) => page.locator("#cart-badge").innerText();
const stockReady = (page) => page.waitForFunction(() => !document.querySelector('.stock-pill[data-state="loading"]'));

async function register(page, { name = "Tomoe Gozen", email, password = PASSWORD } = {}) {
  await page.goto(page.url().split("#")[0] + "#/register");
  await page.fill("#f-name", name);
  await page.fill("#f-email", email);
  await page.fill("#f-password", password);
  await page.fill("#f-confirmPassword", password);
  await page.click('#register-form button[type="submit"]');
}

async function fillShipping(page) {
  await page.fill("#c-address", "3 Sanjo-dori Ohashi");
  await page.fill("#c-city", "Kyoto");
  await page.fill("#c-postalCode", "604-8004");
}

/* ───────────────────────── Catalog & 3D ───────────────────────── */

test("catalog renders all products, filter counts are correct and filters work", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  assert.equal(await page.locator(".gear-card").count(), 12);
  const chips = await page.locator("#filter-bar .filter-chip").allInnerTexts();
  assert.deepEqual(chips.map((c) => c.toUpperCase()), ["ALL GEAR (12)", "BLADES (3)", "ARMOR (3)", "ATTIRE (3)", "ACCESSORIES (3)"]);
  await page.click('#filter-bar [data-filter="attire"]');
  assert.equal(await page.locator(".gear-card").count(), 3);
  assert.equal(await page.locator('#filter-bar [data-filter="attire"]').getAttribute("aria-pressed"), "true");
  await page.click('.topbar__nav [data-filter="blades"]');
  assert.equal(await page.locator(".gear-card").count(), 3);
  await page.screenshot({ path: path.join(SHOTS, "desktop-home.png") });
});

test("hero 3D ring rotates with buttons and keyboard, and opens the inspector", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  const name = page.locator("[data-ring-name]");
  const first = await name.innerText();
  await page.click("[data-ring-next]");
  await page.waitForFunction((n) => document.querySelector("[data-ring-name]").textContent !== n, first);
  const second = await name.innerText();
  await page.focus(".ring__stage");
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction((n) => document.querySelector("[data-ring-name]").textContent === n, first);
  await page.click("[data-ring-inspect]");
  await page.waitForSelector("#inspect-modal[open]");
  assert.equal(await page.locator("#inspect-title").innerText(), first);
  assert.notEqual(first, second);
});

test("product inspector: 3D viewer rotates on drag, deep links work, unknown product handled", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go("#/product/kabuto");
  await page.waitForSelector("#inspect-modal[open]");
  assert.equal(await page.locator("#inspect-title").innerText(), "Suji-Bachi Kabuto");
  assert.equal(await page.locator(".viewer__layer").count(), 7);
  const before = await page.locator(".viewer__object").getAttribute("style");
  const box = await page.locator(".viewer__stage").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 20, { steps: 8 });
  await page.mouse.up();
  const afterDrag = await page.locator(".viewer__object").getAttribute("style");
  assert.notEqual(before, afterDrag, "object transform changes on drag");
  await page.screenshot({ path: path.join(SHOTS, "desktop-inspector.png") });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("#inspect-modal").open);
  assert.equal(new URL(page.url()).hash, "#/");

  await page.goto(s.srv.base + "/#/product/no-such-blade");
  await page.waitForSelector("#toast.is-visible");
  assert.match(await page.locator("#toast").innerText(), /could not be found/);
});

/* ───────────────────────── Cart ───────────────────────── */

test("add to cart updates badge, quantities, line prices and totals; persists across refresh", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  await stockReady(page);
  await page.click('.gear-card[data-id="katana"] [data-add]');
  assert.equal(await badge(page), "1");
  await page.click('.gear-card[data-id="tanto"] [data-add]');
  await page.click('.gear-card[data-id="tanto"] [data-add]');
  assert.equal(await badge(page), "3");

  await page.click("#cart-toggle");
  await page.waitForSelector("#cart-drawer.is-open");
  // 420 + 2*185 = 790 → +30 shipping = 820
  assert.equal(await page.locator("#cart-subtotal").innerText(), "790 Ryō");
  assert.equal(await page.locator("#cart-shipping").innerText(), "30 Ryō");
  assert.equal(await page.locator("#cart-total").innerText(), "820 Ryō");
  assert.match(await page.locator("#cart-ship-hint").innerText(), /210 Ryō more for free shipping/);
  assert.equal(await page.locator('[data-cart-id="tanto"] .cart-item__price').innerText(), "370 Ryō");

  await page.click('[data-qty-action="inc"][data-id="katana"]');
  assert.equal(await page.locator("#cart-total").innerText(), "1,210 Ryō"); // 840+370, free shipping
  assert.equal(await page.locator("#cart-shipping").innerText(), "Free");
  await page.click('[data-qty-action="dec"][data-id="tanto"]');
  assert.equal(await badge(page), "3");
  assert.equal(await page.locator("#cart-subtotal").innerText(), "1,025 Ryō");

  await page.reload();
  await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
  await page.click("#cart-toggle");
  await page.click('[data-remove-id="tanto"]');
  assert.equal(await badge(page), "2");
  await page.click('[data-qty-action="dec"][data-id="katana"]');
  await page.click('[data-qty-action="dec"][data-id="katana"]');
  assert.equal(await badge(page), "0");
  assert.match(await page.locator("#cart-items").innerText(), /loadout is empty/);
  assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
  assert.equal(await page.locator("#cart-total").innerText(), "0 Ryō");
});

test("quantity limits: stock-capped items, per-item max, and invalid inspector input", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  await stockReady(page);
  // Menpo has stock 2.
  await page.click('.gear-card[data-id="menpo"] [data-add]');
  await page.click('.gear-card[data-id="menpo"] [data-add]');
  const menpoBtn = page.locator('.gear-card[data-id="menpo"] [data-add]');
  assert.equal(await menpoBtn.isDisabled(), true);
  assert.equal(await menpoBtn.innerText(), "LIMIT REACHED");

  // Inspector rejects invalid quantities.
  await page.goto(s.srv.base + "/#/product/katana");
  await page.waitForSelector("#inspect-modal[open]");
  for (const bad of ["0", "11", "-3"]) {
    await page.fill("#inspect-qty", bad);
    await page.click("#inspect-add");
    assert.match(await page.locator("#inspect-qty-error").innerText(), /quantity from 1 to 10/, bad);
  }
  await page.fill("#inspect-qty", "10");
  await page.click("#inspect-add");
  await page.waitForFunction(() => !document.querySelector("#inspect-modal").open);
  assert.equal(await badge(page), "12");
  await page.click("#cart-toggle");
  assert.equal(await page.locator('[data-qty-action="inc"][data-id="katana"]').isDisabled(), true);
});

test("sold-out products cannot be added", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  await stockReady(page);
  const btn = page.locator('.gear-card[data-id="horagai"] [data-add]');
  assert.equal(await btn.isDisabled(), true);
  assert.equal(await page.locator('.gear-card[data-id="horagai"] .stock-pill').innerText(), "SOLD OUT");
  await page.goto(s.srv.base + "/#/product/horagai");
  await page.waitForSelector("#inspect-modal[open]");
  assert.equal(await page.locator("#inspect-add").isDisabled(), true);
  assert.equal(await badge(page), "0");
});

test("corrupted cart storage is sanitized instead of crashing", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await page.goto(s.srv.base + "/");
  await page.evaluate(() => localStorage.setItem("kage_samurai_loadout_v1", JSON.stringify([
    { id: "katana", qty: "abc" }, { id: "tanto", qty: 2 }, { id: "tanto", qty: 1 }, { id: "<script>", qty: 1 },
    null, 42, { id: "wakizashi", qty: -5 }, { id: "kabuto", qty: 999 }
  ])));
  await go();
  // tanto 2+1 merged = 3, kabuto clamped to 10; invalid entries dropped.
  assert.equal(await badge(page), "13");
  await page.evaluate(() => localStorage.setItem("kage_samurai_loadout_v1", "{not json"));
  await go();
  assert.equal(await badge(page), "0");
});

/* ───────────────────────── Auth ───────────────────────── */

test("protected routes redirect to sign-in and return afterwards", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  for (const route of ["#/checkout", "#/account", "#/orders/KG-0123456789"]) {
    await go(route);
    await page.waitForSelector("#login-form");
    assert.match(page.url(), /#\/login\?next=/);
    assert.match(await page.locator(".notice").innerText(), /sign in to continue/i);
  }
});

test("registration validates empty fields, email format, weak password and mismatch", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go("#/register");
  await page.waitForSelector("#register-form");
  await page.click('#register-form button[type="submit"]');
  for (const f of ["name", "email", "password", "confirmPassword"]) {
    assert.notEqual(await page.locator(`[data-error-for="${f}"]`).innerText(), "", f);
    assert.equal(await page.locator(`#f-${f}`).getAttribute("aria-invalid"), "true");
  }
  await page.fill("#f-name", "Hojo Masako");
  await page.fill("#f-email", "not-an-email");
  await page.fill("#f-password", "weakpass");
  await page.fill("#f-confirmPassword", "different");
  await page.click('#register-form button[type="submit"]');
  assert.match(await page.locator('[data-error-for="email"]').innerText(), /valid email/);
  assert.match(await page.locator('[data-error-for="password"]').innerText(), /too weak/);
  assert.match(await page.locator('[data-error-for="confirmPassword"]').innerText(), /do not match/);
  assert.equal(await page.locator('[data-error-for="name"]').innerText(), "");
  assert.equal(await page.locator(".pw-rules .is-met").count(), 2); // length + lowercase
  await page.fill("#f-password", "Password1");
  await page.fill("#f-confirmPassword", "Password1");
  await page.fill("#f-email", "masako@example.com");
  await page.click('#register-form button[type="submit"]');
  assert.match(await page.locator('[data-error-for="password"]').innerText(), /too common/);
  assert.match(page.url(), /#\/register/, "still on the form");
});

test("register → session survives refresh → logout; duplicate email is rejected", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  await register(page, { email: "tomoe@example.com" });
  await page.waitForSelector("#account-title");
  assert.equal(await page.locator("#account-link").innerText(), "TOMOE");
  await page.reload();
  await page.waitForSelector("#account-title");
  assert.equal(await page.locator("#account-title").innerText(), "Tomoe Gozen");

  await page.click("#logout-btn");
  await page.waitForFunction(() => document.querySelector("#account-link").textContent === "Sign in");
  await go("#/account");
  await page.waitForSelector("#login-form");

  await register(page, { name: "Imposter", email: "TOMOE@example.com" });
  await page.waitForFunction(() => document.querySelector('[data-error-for="email"]').textContent !== "");
  assert.match(await page.locator('[data-error-for="email"]').innerText(), /already exists/);
  assert.match(await page.locator("[data-form-alert]").innerText(), /already exists/);
  assert.equal(await page.locator('#register-form button[type="submit"]').isDisabled(), false);
});

test("login: empty fields, wrong credentials, then success redirects to 'next'", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  await register(page, { email: "benkei@example.com" });
  await page.waitForSelector("#logout-btn");
  await page.click("#logout-btn");
  await page.waitForFunction(() => document.querySelector("#account-link").textContent === "Sign in");

  await go("#/checkout");
  await page.waitForSelector("#login-form");
  await page.click('#login-form button[type="submit"]');
  assert.match(await page.locator('[data-error-for="email"]').innerText(), /required/);
  assert.match(await page.locator('[data-error-for="password"]').innerText(), /required/);

  await page.fill("#f-email", "benkei@example.com");
  await page.fill("#f-password", "Wrong-Password-1");
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector("[data-form-alert]:not([hidden])");
  assert.equal(await page.locator("[data-form-alert]").innerText(), "Incorrect email or password.");
  assert.equal(await page.locator("#f-password").inputValue(), "", "password cleared after failure");

  await page.fill("#f-password", PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector("#checkout-title");
  assert.match(page.url(), /#\/checkout$/);
});

test("expired session: user is signed out and sent to sign-in with a clear message", async (t) => {
  const s = await setup(t, { serverOptions: { sessionTtlMs: 2500 } });
  if (!s) return;
  const { page, go } = s;
  await go();
  await register(page, { email: "brief@example.com" });
  await page.waitForSelector("#account-title");
  await page.waitForURL(/#\/login\?next=%2Faccount&reason=expired/, { timeout: 8000 });
  assert.match(await page.locator(".notice").innerText(), /session has expired/i);
  assert.equal(await page.locator("#account-link").innerText(), "SIGN IN");
});

test("rendered user content is escaped (no XSS)", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  let dialogs = 0;
  page.on("dialog", () => dialogs++);
  await go();
  await register(page, { name: '<img src=x onerror="alert(1)">', email: "xss@example.com" });
  await page.waitForSelector("#account-title");
  assert.equal(await page.locator("#account-title").innerText(), '<img src=x onerror="alert(1)">');
  assert.equal(await page.locator("#account-title img").count(), 0);
  assert.equal(dialogs, 0);
});

/* ───────────────────────── Checkout ───────────────────────── */

test("checkout: empty cart state, field validation, successful order, stock & account update", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go();
  await register(page, { email: "ronin@example.com" });
  await page.waitForSelector("#account-title");
  assert.match(await page.locator("#orders-wrap").innerText(), /No commissions yet/);

  await go("#/checkout");
  await page.waitForSelector(".empty-state");
  assert.match(await page.locator(".empty-state").innerText(), /loadout is empty/);

  await go();
  await stockReady(page);
  await page.click('.gear-card[data-id="oyoroi"] [data-add]');
  await page.click('.gear-card[data-id="haori"] [data-add]');
  await page.click("#cart-toggle");
  await page.click("#cart-checkout");
  await page.waitForSelector("#checkout-form");
  // 680 + 240 = 920 subtotal (< 1000) → 30 shipping → 950
  assert.equal(await page.locator('[data-testid="checkout-total"]').innerText(), "950 Ryō");
  assert.equal(await page.locator("#c-fullName").inputValue(), "Tomoe Gozen", "name prefilled from account");

  await page.fill("#c-fullName", "");
  await page.click("#place-order");
  for (const f of ["fullName", "address", "city", "postalCode"]) {
    assert.notEqual(await page.locator(`[data-error-for="${f}"]`).innerText(), "", f);
  }
  await page.fill("#c-fullName", "Tomoe Gozen");
  await fillShipping(page);
  await page.fill("#c-phone", "call me maybe");
  await page.click("#place-order");
  assert.match(await page.locator('[data-error-for="phone"]').innerText(), /valid phone/);
  await page.fill("#c-phone", "+81 75 123 4567");
  await page.click("#place-order");

  await page.waitForSelector(".success-banner");
  assert.match(page.url(), /#\/orders\/KG-[A-F0-9]{10}\?placed=1/);
  assert.match(await page.locator(".summary__grand dd").first().innerText(), /950 Ryō/);
  assert.equal(await badge(page), "0", "cart cleared after order");
  await page.screenshot({ path: path.join(SHOTS, "desktop-order-confirmation.png") });

  // Stock went down (oyoroi 3 → 2) and the order is listed on the account page.
  await go();
  await page.waitForFunction(() => /Only 2 left/i.test(document.querySelector('.gear-card[data-id="oyoroi"] .stock-pill').textContent));
  await go("#/account");
  await page.waitForSelector(".order-list");
  assert.equal(await page.locator(".order-row").count(), 1);
  assert.match(await page.locator(".order-row").innerText(), /950 Ryō/);
});

test("checkout blocks unavailable items and the server's 409 is surfaced", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go, srv } = s;
  await go();
  await register(page, { email: "kenshin@example.com" });
  await page.waitForSelector("#account-title");
  // Sold-out item smuggled in through storage, plus too many menpo (stock 2).
  await page.evaluate(() => localStorage.setItem("kage_samurai_loadout_v1",
    JSON.stringify([{ id: "horagai", qty: 1 }, { id: "menpo", qty: 5 }, { id: "katana", qty: 1 }])));
  // A hash-only goto is a same-document navigation; reload so the page reads the seeded storage.
  await page.goto(srv.base + "/#/checkout");
  await page.reload();
  await page.waitForSelector("#checkout-form");
  await stockReady(page);
  await page.waitForFunction(() => document.querySelector("#place-order").disabled);
  assert.match(await page.locator("#checkout-summary").innerText(), /Sold out/);
  assert.match(await page.locator("#checkout-summary").innerText(), /Only 2 available/);

  await page.click("#cart-toggle");
  await page.click('[data-fix-id="horagai"]');
  await page.click('[data-fix-id="menpo"]');
  assert.equal(await badge(page), "3");
  await page.click("#cart-close");
  await page.waitForFunction(() => !document.querySelector("#place-order").disabled);

  // Someone else buys the last menpo before we pay → server rejects with a clear message.
  srv.app.db.prepare("UPDATE products SET stock = 1 WHERE id = 'menpo'").run();
  await fillShipping(page);
  await page.click("#place-order");
  await page.waitForSelector("[data-form-alert]:not([hidden])");
  assert.match(await page.locator("[data-form-alert]").innerText(), /no longer available/);
  await page.waitForFunction(() => /Only 1 available/.test(document.querySelector("#checkout-summary").textContent));
  assert.equal(await page.locator("#place-order").isDisabled(), true);
});

test("network failures: stock load error with retry, and a failed order submit is safely retryable", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, srv } = s;
  await page.route("**/api/products", (route) => route.abort("internetdisconnected"));
  await page.goto(srv.base + "/");
  await page.waitForSelector("#stock-banner:not([hidden])");
  assert.match(await page.locator("#stock-banner").innerText(), /Can't reach the armory/);
  // Browsing and adding still work while stock is unknown.
  await page.click('.gear-card[data-id="tanto"] [data-add]');
  assert.equal(await badge(page), "1");

  await page.unroute("**/api/products");
  await page.click("[data-retry-stock]");
  await page.waitForSelector("#stock-banner", { state: "hidden" });
  await stockReady(page);

  await register(page, { email: "net@example.com" });
  await page.waitForSelector("#account-title");
  await page.goto(srv.base + "/#/checkout");
  await page.waitForSelector("#checkout-form");
  await fillShipping(page);

  let calls = 0;
  await page.route("**/api/orders", (route) => {
    calls++;
    return calls === 1 ? route.abort("connectionreset") : route.continue();
  });
  await page.click("#place-order");
  await page.waitForSelector("[data-form-alert]:not([hidden])");
  assert.match(await page.locator("[data-form-alert]").innerText(), /safe to try again/);
  assert.equal(await page.locator("#place-order").isDisabled(), false);
  assert.equal(await badge(page), "1", "cart kept after a failed submit");
  await page.click("#place-order");
  await page.waitForSelector(".success-banner");
  assert.equal(calls, 2);
});

test("users cannot open another user's order", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go, srv } = s;
  await go();
  await register(page, { email: "owner@example.com" });
  await page.waitForSelector("#account-title");
  const orderId = await page.evaluate(async () => {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "tessen", qty: 1 }],
        shipping: { fullName: "Owner", address: "1 Castle Road", city: "Edo", postalCode: "100-0001", country: "Japan" },
        paymentMethod: "bank"
      })
    });
    return (await res.json()).order.id;
  });
  await page.click("#logout-btn");
  await page.waitForFunction(() => document.querySelector("#account-link").textContent === "Sign in");
  await register(page, { name: "Intruder", email: "intruder@example.com" });
  await page.waitForSelector("#account-title");
  await page.goto(`${srv.base}/#/orders/${orderId}`);
  await page.waitForSelector(".error-state");
  assert.match(await page.locator(".error-state").innerText(), /couldn't find that order/);
});

test("unknown routes show a 404 view", async (t) => {
  const s = await setup(t);
  if (!s) return;
  const { page, go } = s;
  await go("#/definitely/not/here");
  await page.waitForSelector(".page--center");
  assert.match(await page.locator("h1").last().innerText(), /leads nowhere/);
});

/* ───────────────────────── Responsive ───────────────────────── */

for (const vp of [{ width: 360, height: 740, name: "mobile-360" }, { width: 768, height: 1024, name: "tablet-768" }]) {
  test(`no horizontal overflow and usable layout at ${vp.width}px`, async (t) => {
    const s = await setup(t, { viewport: { width: vp.width, height: vp.height } });
    if (!s) return;
    const { page, go } = s;
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

    await go();
    assert.ok((await overflow()) <= 0, "home overflows horizontally");
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-home.png`) });
    assert.equal(await page.locator("#cart-toggle").isVisible(), true);
    assert.equal(await page.locator("#account-link").isVisible(), true);

    await stockReady(page);
    await page.click('.gear-card[data-id="katana"] [data-add]');
    await page.click("#cart-toggle");
    await page.waitForSelector("#cart-drawer.is-open");
    // Wait for the slide-in transition to finish before measuring.
    await page.waitForFunction(() => document.querySelector("#cart-drawer").getBoundingClientRect().right <= innerWidth + 0.5);
    const drawer = await page.locator("#cart-drawer").boundingBox();
    assert.ok(drawer.x >= -0.5 && drawer.width <= vp.width + 0.5, `drawer fits the viewport (${JSON.stringify(drawer)})`);
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-cart.png`) });
    await page.click("#cart-close");

    await go("#/product/oyoroi");
    await page.waitForSelector("#inspect-modal[open]");
    const modal = await page.locator("#inspect-modal").boundingBox();
    assert.ok(modal.width <= vp.width, "modal fits the viewport");
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-inspector.png`) });
    await page.keyboard.press("Escape");

    await go("#/register");
    await page.waitForSelector("#register-form");
    assert.ok((await overflow()) <= 0, "register overflows horizontally");
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-register.png`) });
  });
}
