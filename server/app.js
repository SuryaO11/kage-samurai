"use strict";
/* KAGE Armory API + static host. createApp() is pure (no listening) so tests can drive it directly. */
const crypto = require("node:crypto");
const Rules = require("../js/validation.js");
const { openDatabase, transaction, ROOT } = require("./db");
const { hashPassword, verifyPassword, dummyHash, createSessionStore, RateLimiter } = require("./auth");
const {
  HttpError, setSecurityHeaders, sendJson, sendError, readJson, parseCookies, serializeCookie, serveStatic
} = require("./http");

const COOKIE = "kage_sid";
const ORDER_KEY_RE = /^[A-Za-z0-9-]{8,64}$/;

function createApp(options = {}) {
  const config = {
    dbPath: ":memory:",
    sessionTtlMs: 2 * 60 * 60 * 1000,
    secureCookies: false,
    rootDir: ROOT,
    loginLimit: { windowMs: 15 * 60 * 1000, maxPerIp: 30, maxPerEmail: 8 },
    registerLimit: { windowMs: 60 * 60 * 1000, max: 20 },
    ...options
  };

  const db = openDatabase(config.dbPath, config.catalog);
  const sessions = createSessionStore(db, config.sessionTtlMs);
  const ipLoginLimiter = new RateLimiter({ windowMs: config.loginLimit.windowMs, max: config.loginLimit.maxPerIp });
  const emailLoginLimiter = new RateLimiter({ windowMs: config.loginLimit.windowMs, max: config.loginLimit.maxPerEmail });
  const registerLimiter = new RateLimiter({ windowMs: config.registerLimit.windowMs, max: config.registerLimit.max });

  const q = {
    products: db.prepare("SELECT * FROM products WHERE active = 1 ORDER BY sort"),
    product: db.prepare("SELECT * FROM products WHERE id = ? AND active = 1"),
    userByEmail: db.prepare("SELECT * FROM users WHERE email = ?"),
    insertUser: db.prepare("INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)"),
    decrementStock: db.prepare("UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?"),
    insertOrder: db.prepare(`INSERT INTO orders
      (id, user_id, status, subtotal, shipping, total, shipping_json, payment_method, idempotency_key, created_at)
      VALUES (?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?)`),
    insertItem: db.prepare(`INSERT INTO order_items (order_id, product_id, name, unit_price, qty, line_total)
      VALUES (?, ?, ?, ?, ?, ?)`),
    orderByKey: db.prepare("SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?"),
    orderById: db.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?"),
    ordersForUser: db.prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50"),
    itemsForOrder: db.prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid")
  };

  /* ───────── helpers ───────── */

  const clientIp = (req) => req.socket.remoteAddress || "unknown";

  function productDto(row) {
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      price: row.price,
      weightKg: row.weight_kg,
      image: row.image,
      stock: row.stock,
      available: row.stock > 0,
      maxQty: Rules.maxQtyFor(row.stock)
    };
  }

  function orderDto(row) {
    return {
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
      subtotal: row.subtotal,
      shipping: row.shipping,
      total: row.total,
      paymentMethod: row.payment_method,
      shippingAddress: JSON.parse(row.shipping_json),
      items: q.itemsForOrder.all(row.id).map((it) => ({
        productId: it.product_id,
        name: it.name,
        unitPrice: it.unit_price,
        qty: it.qty,
        lineTotal: it.line_total
      }))
    };
  }

  function setSessionCookie(res, token, expiresAt) {
    res.setHeader("Set-Cookie", serializeCookie(COOKIE, token, {
      maxAgeSeconds: (expiresAt - Date.now()) / 1000,
      secure: config.secureCookies
    }));
  }

  function clearSessionCookie(res) {
    res.setHeader("Set-Cookie", serializeCookie(COOKIE, "", { maxAgeSeconds: 0, secure: config.secureCookies }));
  }

  function sessionFrom(req) {
    return sessions.resolve(parseCookies(req.headers.cookie)[COOKIE]);
  }

  function requireAuth(req, res) {
    const session = sessionFrom(req);
    if (session.status === "active") return session;
    if (session.status === "expired" || session.status === "invalid") {
      clearSessionCookie(res);
      throw new HttpError(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
    }
    throw new HttpError(401, "AUTH_REQUIRED", "Please sign in to continue.");
  }

  function validationError(errors) {
    return new HttpError(400, "VALIDATION_FAILED", "Please correct the highlighted fields.", { fields: errors });
  }

  /* ───────── handlers ───────── */

  function listProducts(req, res, url) {
    let rows = q.products.all();
    const category = url.searchParams.get("category");
    if (category !== null) {
      const known = new Set(rows.map((r) => r.category));
      if (category !== "all" && !known.has(category)) {
        throw new HttpError(400, "INVALID_CATEGORY", "Unknown product category.");
      }
      if (category !== "all") rows = rows.filter((r) => r.category === category);
    }
    sendJson(res, 200, { products: rows.map(productDto) });
  }

  function getProduct(req, res, url, id) {
    if (!Rules.isValidProductId(id)) throw new HttpError(400, "INVALID_PRODUCT_ID", "Invalid product id.");
    const row = q.product.get(id);
    if (!row) throw new HttpError(404, "PRODUCT_NOT_FOUND", "This product is no longer available.");
    sendJson(res, 200, { product: productDto(row) });
  }

  async function register(req, res) {
    const ip = clientIp(req);
    const wait = registerLimiter.check(ip);
    if (wait) throw new HttpError(429, "RATE_LIMITED", `Too many sign-up attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, { retryAfter: wait });

    const body = await readJson(req);
    const { valid, errors, values } = Rules.validateRegistration(body, { requireConfirm: false });
    if (!valid) throw validationError(errors);
    registerLimiter.hit(ip);

    if (q.userByEmail.get(values.email)) {
      throw new HttpError(409, "EMAIL_TAKEN", "An account with this email already exists. Try signing in instead.", {
        fields: { email: "An account with this email already exists." }
      });
    }
    const hash = await hashPassword(values.password);
    let userId;
    try {
      userId = Number(q.insertUser.run(values.name, values.email, hash, Date.now()).lastInsertRowid);
    } catch (err) {
      // Two concurrent registrations for the same email: the UNIQUE index decides.
      if (/UNIQUE/i.test(String(err && err.message))) {
        throw new HttpError(409, "EMAIL_TAKEN", "An account with this email already exists. Try signing in instead.", {
          fields: { email: "An account with this email already exists." }
        });
      }
      throw err;
    }
    const { token, expiresAt } = sessions.create(userId);
    setSessionCookie(res, token, expiresAt);
    sendJson(res, 201, { user: { id: userId, name: values.name, email: values.email }, expiresAt });
  }

  async function login(req, res) {
    const ip = clientIp(req);
    const body = await readJson(req);
    const { valid, errors, values } = Rules.validateLogin(body);
    if (!valid) throw validationError(errors);

    const emailKey = values.email;
    const wait = Math.max(ipLoginLimiter.check(ip), emailLoginLimiter.check(emailKey));
    if (wait) {
      res.setHeader("Retry-After", String(wait));
      throw new HttpError(429, "RATE_LIMITED", `Too many sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, { retryAfter: wait });
    }

    const user = q.userByEmail.get(values.email);
    const ok = user
      ? await verifyPassword(values.password, user.password_hash)
      : (await verifyPassword(values.password, await dummyHash()), false);

    if (!ok) {
      ipLoginLimiter.hit(ip);
      emailLoginLimiter.hit(emailKey);
      throw new HttpError(401, "INVALID_CREDENTIALS", "Incorrect email or password.");
    }
    emailLoginLimiter.reset(emailKey);

    const { token, expiresAt } = sessions.create(user.id);
    setSessionCookie(res, token, expiresAt);
    sendJson(res, 200, { user: { id: user.id, name: user.name, email: user.email }, expiresAt });
  }

  function logout(req, res) {
    sessions.destroy(parseCookies(req.headers.cookie)[COOKIE]);
    clearSessionCookie(res);
    sendJson(res, 200, { ok: true });
  }

  function me(req, res) {
    const session = sessionFrom(req);
    if (session.status === "active") {
      sendJson(res, 200, { user: session.user, expiresAt: session.expiresAt });
      return;
    }
    if (session.status !== "none") clearSessionCookie(res);
    sendJson(res, 200, { user: null, sessionExpired: session.status !== "none" });
  }

  function listOrders(req, res) {
    const { user } = requireAuth(req, res);
    sendJson(res, 200, { orders: q.ordersForUser.all(user.id).map(orderDto) });
  }

  function getOrder(req, res, url, id) {
    const { user } = requireAuth(req, res);
    const row = /^KG-[A-F0-9]{10}$/.test(id) ? q.orderById.get(id, user.id) : null;
    // Other users' orders return 404 (not 403) so ids can't be probed.
    if (!row) throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
    sendJson(res, 200, { order: orderDto(row) });
  }

  async function createOrder(req, res) {
    const { user } = requireAuth(req, res);
    const body = await readJson(req);

    const key = body.idempotencyKey;
    if (key !== undefined && (typeof key !== "string" || !ORDER_KEY_RE.test(key))) {
      throw new HttpError(400, "INVALID_REQUEST", "Invalid idempotency key.");
    }
    if (key) {
      const existing = q.orderByKey.get(user.id, key);
      if (existing) {
        sendJson(res, 200, { order: orderDto(existing), replayed: true });
        return;
      }
    }

    const checkout = Rules.validateCheckout(body.shipping && typeof body.shipping === "object"
      ? { ...body.shipping, paymentMethod: body.paymentMethod }
      : { paymentMethod: body.paymentMethod });
    if (!checkout.valid) throw validationError(checkout.errors);

    const items = body.items;
    if (!Array.isArray(items) || items.length === 0) {
      throw new HttpError(400, "EMPTY_CART", "Your loadout is empty. Add an item before checking out.");
    }
    if (items.length > Rules.LIMITS.maxCartLines) {
      throw new HttpError(400, "INVALID_ITEMS", "Too many different items in one order.");
    }
    const merged = new Map();
    for (const it of items) {
      if (!it || typeof it !== "object" || !Rules.isValidProductId(it.productId) || !Rules.isValidQty(it.qty)) {
        throw new HttpError(400, "INVALID_ITEMS", `Each item needs a valid product and a quantity from 1 to ${Rules.LIMITS.maxQtyPerItem}.`);
      }
      merged.set(it.productId, (merged.get(it.productId) || 0) + it.qty);
    }
    for (const [productId, qty] of merged) {
      if (qty > Rules.LIMITS.maxQtyPerItem) {
        throw new HttpError(400, "QTY_LIMIT", `You can order at most ${Rules.LIMITS.maxQtyPerItem} of each item.`, { productId });
      }
    }

    const expectedTotal = body.expectedTotal;
    if (expectedTotal !== undefined && !Number.isInteger(expectedTotal)) {
      throw new HttpError(400, "INVALID_REQUEST", "expectedTotal must be an integer.");
    }

    // Validate stock, price and write the order atomically.
    const order = transaction(db, () => {
      const issues = [];
      const lines = [];
      for (const [productId, qty] of merged) {
        const p = q.product.get(productId);
        if (!p) issues.push({ productId, reason: "NOT_FOUND", available: 0 });
        else if (p.stock === 0) issues.push({ productId, name: p.name, reason: "OUT_OF_STOCK", available: 0 });
        else if (p.stock < qty) issues.push({ productId, name: p.name, reason: "INSUFFICIENT_STOCK", available: p.stock });
        else lines.push({ product: p, qty, unitPrice: p.price });
      }
      if (issues.length) {
        throw new HttpError(409, "ITEMS_UNAVAILABLE", "Some items in your loadout are no longer available in that quantity.", { issues });
      }
      const totals = Rules.computeTotals(lines);
      if (expectedTotal !== undefined && expectedTotal !== totals.total) {
        throw new HttpError(409, "PRICE_CHANGED", "Prices changed since you loaded the page. Please review your new total.", { totals });
      }
      const id = "KG-" + crypto.randomBytes(5).toString("hex").toUpperCase();
      const now = Date.now();
      q.insertOrder.run(id, user.id, totals.subtotal, totals.shipping, totals.total,
        JSON.stringify({ ...checkout.values, paymentMethod: undefined }), checkout.values.paymentMethod, key || null, now);
      for (const line of lines) {
        const changed = q.decrementStock.run(line.qty, line.product.id, line.qty).changes;
        if (changed !== 1) throw new HttpError(409, "ITEMS_UNAVAILABLE", "Stock changed while placing your order.", { issues: [] });
        q.insertItem.run(id, line.product.id, line.product.name, line.unitPrice, line.qty, line.unitPrice * line.qty);
      }
      return q.orderById.get(id, user.id);
    });

    sendJson(res, 201, { order: orderDto(order) });
  }

  /* ───────── routing ───────── */

  const routes = [
    ["GET", /^\/api\/health$/, (req, res) => sendJson(res, 200, { ok: true })],
    ["GET", /^\/api\/products$/, listProducts],
    ["GET", /^\/api\/products\/([^/]+)$/, getProduct],
    ["POST", /^\/api\/auth\/register$/, register],
    ["POST", /^\/api\/auth\/login$/, login],
    ["POST", /^\/api\/auth\/logout$/, logout],
    ["GET", /^\/api\/auth\/me$/, me],
    ["GET", /^\/api\/orders$/, listOrders],
    ["POST", /^\/api\/orders$/, createOrder],
    ["GET", /^\/api\/orders\/([^/]+)$/, getOrder]
  ];

  function checkOrigin(req) {
    // Defence in depth on top of SameSite=Strict + JSON-only bodies.
    const origin = req.headers.origin;
    if (!origin) return;
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    if (host !== req.headers.host) throw new HttpError(403, "FORBIDDEN_ORIGIN", "Cross-origin request blocked.");
  }

  async function handler(req, res) {
    setSecurityHeaders(res);
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      sendError(res, new HttpError(400, "BAD_URL", "Malformed URL."));
      return;
    }
    const pathname = url.pathname;

    try {
      if (pathname.startsWith("/api/")) {
        const matching = routes.filter(([, re]) => re.test(pathname));
        if (!matching.length) throw new HttpError(404, "NOT_FOUND", "Unknown API endpoint.");
        const route = matching.find(([method]) => method === req.method);
        if (!route) {
          res.setHeader("Allow", matching.map(([m]) => m).join(", "));
          throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
        }
        if (req.method !== "GET") checkOrigin(req);
        const params = pathname.match(route[1]).slice(1).map((p) => {
          try {
            return decodeURIComponent(p);
          } catch {
            return "";
          }
        });
        await route[2](req, res, url, ...params);
        return;
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
      }
      if (!serveStatic(req, res, config.rootDir)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
      }
    } catch (err) {
      if (!res.headersSent) sendError(res, err);
      else res.destroy();
    }
  }

  return { handler, db, sessions, close: () => db.close() };
}

module.exports = { createApp };
