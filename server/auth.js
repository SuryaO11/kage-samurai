"use strict";
/* Password hashing (scrypt), opaque server-side sessions and a fixed-window rate limiter. */
const crypto = require("node:crypto");
const { promisify } = require("node:util");

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

async function verifyPassword(password, stored) {
  const parts = String(stored).split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Verifying against a dummy hash for unknown emails keeps response timing uniform (no user enumeration).
let dummyHashPromise = null;
function dummyHash() {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(crypto.randomBytes(16).toString("hex"));
  return dummyHashPromise;
}

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

function createSessionStore(db, ttlMs) {
  const insert = db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)");
  const find = db.prepare(`
    SELECT s.expires_at, u.id, u.name, u.email, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?`);
  const remove = db.prepare("DELETE FROM sessions WHERE token_hash = ?");
  const purge = db.prepare("DELETE FROM sessions WHERE expires_at <= ?");

  return {
    ttlMs,
    create(userId) {
      const now = Date.now();
      purge.run(now);
      // The raw token lives only in the client's HttpOnly cookie; the DB stores its hash.
      const token = crypto.randomBytes(32).toString("base64url");
      const expiresAt = now + ttlMs;
      insert.run(sha256(token), userId, now, expiresAt);
      return { token, expiresAt };
    },
    /** @returns {{status:'none'|'invalid'|'expired'} | {status:'active', user, expiresAt}} */
    resolve(token) {
      if (!token) return { status: "none" };
      if (typeof token !== "string" || token.length > 100) return { status: "invalid" };
      const hash = sha256(token);
      const row = find.get(hash);
      if (!row) return { status: "invalid" };
      if (row.expires_at <= Date.now()) {
        remove.run(hash);
        return { status: "expired" };
      }
      return {
        status: "active",
        expiresAt: row.expires_at,
        user: { id: row.id, name: row.name, email: row.email, createdAt: row.created_at }
      };
    },
    destroy(token) {
      if (typeof token === "string" && token) remove.run(sha256(token));
    }
  };
}

class RateLimiter {
  constructor({ windowMs, max }) {
    this.windowMs = windowMs;
    this.max = max;
    this.hits = new Map();
  }
  /** Returns seconds until retry if limited, otherwise 0. */
  check(key) {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) return 0;
    return entry.count >= this.max ? Math.ceil((entry.resetAt - now) / 1000) : 0;
  }
  hit(key) {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
    else entry.count += 1;
    if (this.hits.size > 10000) {
      for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    }
  }
  reset(key) {
    this.hits.delete(key);
  }
}

module.exports = { hashPassword, verifyPassword, dummyHash, createSessionStore, RateLimiter };
