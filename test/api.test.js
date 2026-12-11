"use strict";
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, client, VALID_USER, SHIPPING } = require("./helpers");

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

async function registered(user = {}) {
  const c = client(srv.base);
  const email = user.email || `u${Math.random().toString(36).slice(2)}@example.com`;
  const res = await c.post("/api/auth/register", { ...VALID_USER, ...user, email });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return c;
}

function order(items, extra = {}) {
  return { items, shipping: SHIPPING, paymentMethod: "cod", ...extra };
}

describe("static hosting", () => {
  test("serves the storefront and its assets with security headers", async () => {
    const res = await fetch(srv.base + "/");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    assert.match(res.headers.get("content-security-policy"), /script-src 'self'/);
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    for (const asset of ["/js/app.js", "/styles/main.css", "/images/katana.svg"]) {
      assert.equal((await fetch(srv.base + asset)).status, 200, asset);
    }
  });

  test("never exposes server code, tests, package files or traversal paths", async () => {
    for (const p of ["/server/app.js", "/test/helpers.js", "/package.json", "/data/kage.db",
      "/js/../server/app.js", "/js/%2e%2e/server/app.js", "/.git/config", "/images/..%5c..%5cserver%5capp.js"]) {
      const res = await fetch(srv.base + p);
      assert.equal(res.status, 404, p);
    }
  });
});

describe("products", () => {
  test("lists active products with live stock and availability", async () => {
    const res = await client(srv.base).get("/api/products");
    assert.equal(res.status, 200);
    const ids = res.json.products.map((p) => p.id);
    assert.ok(ids.includes("katana") && ids.includes("haori"));
    const horagai = res.json.products.find((p) => p.id === "horagai");
    assert.equal(horagai.available, false);
    assert.equal(horagai.maxQty, 0);
    const menpo = res.json.products.find((p) => p.id === "menpo");
    assert.equal(menpo.maxQty, 2, "max qty is capped by stock");
  });

  test("filters by category and rejects unknown categories", async () => {
    const c = client(srv.base);
    const res = await c.get("/api/products?category=attire");
    assert.ok(res.json.products.length >= 3);
    assert.ok(res.json.products.every((p) => p.category === "attire"));
    assert.equal((await c.get("/api/products?category=bogus")).status, 400);
  });

  test("single product: 404 for unknown, 400 for malformed ids", async () => {
    const c = client(srv.base);
    assert.equal((await c.get("/api/products/katana")).status, 200);
    assert.equal((await c.get("/api/products/does-not-exist")).status, 404);
    assert.equal((await c.get("/api/products/%3Cscript%3E")).status, 400);
  });
});

describe("registration", () => {
  test("rejects empty fields with per-field errors", async () => {
    const res = await client(srv.base).post("/api/auth/register", {});
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, "VALIDATION_FAILED");
    assert.deepEqual(Object.keys(res.json.error.fields).sort(), ["email", "name", "password"]);
  });

  test("rejects invalid email formats", async () => {
    for (const email of ["plainaddress", "a@b", "a@@b.com", "a b@c.com", "a@b..com", "<x>@y.com"]) {
      const res = await client(srv.base).post("/api/auth/register", { ...VALID_USER, email });
      assert.equal(res.status, 400, email);
      assert.ok(res.json.error.fields.email, email);
    }
  });

  test("rejects weak and common passwords", async () => {
    for (const password of ["short1A", "alllowercase1", "ALLUPPER123", "NoDigitsHere", "Password123"]) {
      const res = await client(srv.base).post("/api/auth/register", { ...VALID_USER, email: "weak@example.com", password });
      assert.equal(res.status, 400, password);
      assert.ok(res.json.error.fields.password, password);
    }
  });

  test("rejects wrong types and non-JSON bodies", async () => {
    const c = client(srv.base);
    assert.equal((await c.post("/api/auth/register", { name: 5, email: ["x"], password: {} })).status, 400);
    assert.equal((await c.post("/api/auth/register", "{not json")).status, 400);
    assert.equal((await c.post("/api/auth/register", "[]")).status, 400);
    assert.equal((await c.post("/api/auth/register", "name=x", { "content-type": "application/x-www-form-urlencoded" })).status, 415);
    assert.equal((await c.post("/api/auth/register", { pad: "x".repeat(20000) })).status, 413);
  });

  test("creates the account, signs in with an HttpOnly cookie and normalizes email", async () => {
    const c = client(srv.base);
    const res = await c.post("/api/auth/register", { ...VALID_USER, email: "  Ronin@Example.COM " });
    assert.equal(res.status, 201);
    assert.equal(res.json.user.email, "ronin@example.com");
    assert.ok(!("password_hash" in res.json.user));
    const cookieHeader = res.headers.get("set-cookie");
    assert.match(cookieHeader, /HttpOnly/);
    assert.match(cookieHeader, /SameSite=Strict/);
    const me = await c.get("/api/auth/me");
    assert.equal(me.json.user.email, "ronin@example.com");
  });

  test("rejects duplicate accounts, case-insensitively", async () => {
    await registered({ email: "dupe@example.com" });
    const res = await client(srv.base).post("/api/auth/register", { ...VALID_USER, email: "DUPE@example.com" });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, "EMAIL_TAKEN");
    assert.ok(res.json.error.fields.email);
  });
});

describe("login / logout / session", () => {
  before(async () => { await registered({ email: "login@example.com" }); });

  test("empty fields give field errors", async () => {
    const res = await client(srv.base).post("/api/auth/login", { email: "", password: "" });
    assert.equal(res.status, 400);
    assert.ok(res.json.error.fields.email && res.json.error.fields.password);
  });

  test("wrong password and unknown email give the same generic 401", async () => {
    const a = await client(srv.base).post("/api/auth/login", { email: "login@example.com", password: "WrongPass99" });
    const b = await client(srv.base).post("/api/auth/login", { email: "nobody@example.com", password: "WrongPass99" });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.json.error.message, "Incorrect email or password.");
    assert.equal(a.json.error.message, b.json.error.message);
  });

  test("correct credentials sign in; logout invalidates the session server-side", async () => {
    const c = client(srv.base);
    const res = await c.post("/api/auth/login", { email: "LOGIN@example.com", password: VALID_USER.password });
    assert.equal(res.status, 200);
    const stolenCookie = c.cookie;
    assert.equal((await c.get("/api/orders")).status, 200);
    assert.equal((await c.post("/api/auth/logout", {})).status, 200);
    assert.equal((await c.get("/api/auth/me")).json.user, null);
    // Replaying the old cookie after logout must not work.
    const replay = client(srv.base);
    replay.cookie = stolenCookie;
    const r = await replay.get("/api/orders");
    assert.equal(r.status, 401);
  });

  test("forged session cookies are rejected", async () => {
    const c = client(srv.base);
    c.cookie = "kage_sid=forged-token-value";
    const res = await c.get("/api/orders");
    assert.equal(res.status, 401);
    assert.equal(res.json.error.code, "SESSION_EXPIRED");
  });

  test("brute force is rate limited", async () => {
    const limited = await startServer({ loginLimit: { windowMs: 60000, maxPerIp: 100, maxPerEmail: 3 } });
    try {
      const c = client(limited.base);
      await c.post("/api/auth/register", { ...VALID_USER, email: "target@example.com" });
      for (let i = 0; i < 3; i++) {
        assert.equal((await c.post("/api/auth/login", { email: "target@example.com", password: "Nope12345" })).status, 401);
      }
      const res = await c.post("/api/auth/login", { email: "target@example.com", password: VALID_USER.password });
      assert.equal(res.status, 429);
      assert.ok(Number(res.headers.get("retry-after")) > 0);
    } finally {
      await limited.stop();
    }
  });
});

describe("session expiration", () => {
  test("expired sessions return SESSION_EXPIRED and clear the cookie", async () => {
    const shortLived = await startServer({ sessionTtlMs: 300 });
    try {
      const c = client(shortLived.base);
      await c.post("/api/auth/register", { ...VALID_USER, email: "brief@example.com" });
      assert.equal((await c.get("/api/orders")).status, 200);
      await new Promise((r) => setTimeout(r, 450));
      const saved = c.cookie;
      const res = await c.get("/api/orders");
      assert.equal(res.status, 401);
      assert.equal(res.json.error.code, "SESSION_EXPIRED");
      assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
      const me = client(shortLived.base);
      me.cookie = saved;
      const meRes = await me.get("/api/auth/me");
      assert.equal(meRes.json.user, null);
    } finally {
      await shortLived.stop();
    }
  });
});

describe("authorization", () => {
  test("orders require authentication", async () => {
    const c = client(srv.base);
    const list = await c.get("/api/orders");
    assert.equal(list.status, 401);
    assert.equal(list.json.error.code, "AUTH_REQUIRED");
    assert.equal((await c.post("/api/orders", order([{ productId: "katana", qty: 1 }]))).status, 401);
  });

  test("users cannot read each other's orders", async () => {
    const alice = await registered();
    const bob = await registered();
    const placed = await alice.post("/api/orders", order([{ productId: "tanto", qty: 1 }]));
    assert.equal(placed.status, 201);
    const id = placed.json.order.id;
    assert.equal((await alice.get(`/api/orders/${id}`)).status, 200);
    assert.equal((await bob.get(`/api/orders/${id}`)).status, 404);
    assert.equal((await bob.get("/api/orders")).json.orders.length, 0);
  });

  test("cross-origin state-changing requests are blocked", async () => {
    const res = await client(srv.base).post("/api/auth/login",
      { email: "login@example.com", password: VALID_USER.password }, { origin: "https://evil.example" });
    assert.equal(res.status, 403);
  });

  test("unknown endpoints and wrong methods", async () => {
    const c = client(srv.base);
    assert.equal((await c.get("/api/nope")).status, 404);
    const res = await c.request("DELETE", "/api/products");
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "GET");
  });
});

describe("checkout & orders", () => {
  test("computes prices server-side, applies shipping and decrements stock", async () => {
    const c = await registered();
    const before = (await c.get("/api/products/wakizashi")).json.product.stock;
    // 290 * 2 = 580 + 185 = 765 < 1000 → 30 shipping
    const res = await c.post("/api/orders", order([{ productId: "wakizashi", qty: 2 }, { productId: "tanto", qty: 1, price: 1 }]));
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.order.subtotal, 765);
    assert.equal(res.json.order.shipping, 30);
    assert.equal(res.json.order.total, 795);
    assert.equal(res.json.order.items[0].lineTotal, 580);
    const after = (await c.get("/api/products/wakizashi")).json.product.stock;
    assert.equal(after, before - 2);
  });

  test("free shipping at the threshold", async () => {
    const c = await registered();
    const res = await c.post("/api/orders", order([{ productId: "oyoroi", qty: 1 }, { productId: "kabuto", qty: 1 }]));
    assert.equal(res.status, 201);
    assert.equal(res.json.order.subtotal, 1040);
    assert.equal(res.json.order.shipping, 0);
  });

  test("empty cart is rejected", async () => {
    const c = await registered();
    const res = await c.post("/api/orders", order([]));
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, "EMPTY_CART");
  });

  test("invalid quantities and ids are rejected", async () => {
    const c = await registered();
    for (const items of [
      [{ productId: "katana", qty: 0 }],
      [{ productId: "katana", qty: -1 }],
      [{ productId: "katana", qty: 1.5 }],
      [{ productId: "katana", qty: "2" }],
      [{ productId: "katana", qty: 11 }],
      [{ productId: "../etc", qty: 1 }],
      [null],
      "katana"
    ]) {
      const res = await c.post("/api/orders", order(items));
      assert.equal(res.status, 400, JSON.stringify(items));
    }
    const merged = await c.post("/api/orders", order([{ productId: "katana", qty: 6 }, { productId: "katana", qty: 6 }]));
    assert.equal(merged.json.error.code, "QTY_LIMIT");
  });

  test("sold-out, over-stock and unknown products return 409 with details", async () => {
    const c = await registered();
    const res = await c.post("/api/orders", order([
      { productId: "horagai", qty: 1 },
      { productId: "menpo", qty: 5 },
      { productId: "ghost-item", qty: 1 },
      { productId: "katana", qty: 1 }
    ]));
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, "ITEMS_UNAVAILABLE");
    const reasons = Object.fromEntries(res.json.error.issues.map((i) => [i.productId, i.reason]));
    assert.deepEqual(reasons, { horagai: "OUT_OF_STOCK", menpo: "INSUFFICIENT_STOCK", "ghost-item": "NOT_FOUND" });
    // Nothing was sold when the order failed.
    assert.equal((await c.get("/api/products/katana")).json.product.stock, 12);
  });

  test("buying the last units marks the product unavailable", async () => {
    const c = await registered();
    assert.equal((await c.post("/api/orders", order([{ productId: "menpo", qty: 2 }]))).status, 201);
    const p = (await c.get("/api/products/menpo")).json.product;
    assert.equal(p.stock, 0);
    assert.equal(p.available, false);
    assert.equal((await c.post("/api/orders", order([{ productId: "menpo", qty: 1 }]))).status, 409);
  });

  test("stale client totals are rejected with PRICE_CHANGED", async () => {
    const c = await registered();
    const res = await c.post("/api/orders", order([{ productId: "katana", qty: 1 }], { expectedTotal: 1 }));
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, "PRICE_CHANGED");
    assert.equal(res.json.error.totals.total, 450);
  });

  test("shipping details are validated", async () => {
    const c = await registered();
    const res = await c.post("/api/orders", {
      items: [{ productId: "katana", qty: 1 }],
      shipping: { ...SHIPPING, fullName: "", postalCode: "!!", phone: "abc" },
      paymentMethod: "card"
    });
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.json.error.fields).sort(), ["fullName", "paymentMethod", "phone", "postalCode"]);
  });

  test("retries with the same idempotency key do not double-charge", async () => {
    const c = await registered();
    const body = order([{ productId: "tessen", qty: 1 }], { idempotencyKey: "retry-key-0001" });
    const first = await c.post("/api/orders", body);
    const second = await c.post("/api/orders", body);
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.json.order.id, first.json.order.id);
    assert.equal((await c.get("/api/orders")).json.orders.length, 1);
  });
});
