"use strict";
/* SQLite persistence (node:sqlite, no native addon needed) + catalog seeding from js/data.js. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");

/** Evaluate the browser catalog file in a sandbox so the server and site share one data source. */
function loadCatalog(file = path.join(ROOT, "js", "data.js")) {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file, timeout: 1000 });
  const items = sandbox.window.ARMORY_ITEMS;
  if (!Array.isArray(items) || items.length === 0) throw new Error("Catalog js/data.js produced no items");
  return items;
}

const SCHEMA = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price INTEGER NOT NULL CHECK (price >= 0),
    weight_kg REAL NOT NULL,
    image TEXT NOT NULL,
    stock INTEGER NOT NULL CHECK (stock >= 0),
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    shipping INTEGER NOT NULL,
    total INTEGER NOT NULL,
    shipping_json TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    idempotency_key TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, idempotency_key)
  );
  CREATE TABLE IF NOT EXISTS order_items (
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL,
    name TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    qty INTEGER NOT NULL,
    line_total INTEGER NOT NULL
  );
`;

function openDatabase(dbPath = ":memory:", catalog = loadCatalog()) {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  seedProducts(db, catalog);
  return db;
}

/** Upsert catalog content & price; stock is only set on first insert so sales persist across restarts. */
function seedProducts(db, catalog) {
  const upsert = db.prepare(`
    INSERT INTO products (id, name, category, price, weight_kg, image, stock, active, sort)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, category = excluded.category, price = excluded.price,
      weight_kg = excluded.weight_kg, image = excluded.image, active = 1, sort = excluded.sort
  `);
  transaction(db, () => {
    db.exec("UPDATE products SET active = 0");
    catalog.forEach((item, index) => {
      if (!Number.isInteger(item.price) || item.price < 0) throw new Error(`Invalid price for ${item.id}`);
      const stock = Number.isInteger(item.stock) && item.stock >= 0 ? item.stock : 0;
      upsert.run(item.id, item.name, item.category, item.price, item.weightKg, item.image, stock, index);
    });
  });
}

function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

module.exports = { openDatabase, loadCatalog, transaction, ROOT };
