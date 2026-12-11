"use strict";
/* Small HTTP toolkit: JSON I/O with limits, cookies, security headers, allow-listed static files. */
const fs = require("node:fs");
const path = require("node:path");

class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || {};
  }
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

function setSecurityHeaders(res) {
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store"
  });
  res.end(payload);
}

function sendError(res, err) {
  if (err instanceof HttpError) {
    sendJson(res, err.status, { error: { code: err.code, message: err.message, ...err.extra } });
  } else {
    console.error("[server] Unhandled error:", err);
    sendJson(res, 500, { error: { code: "INTERNAL", message: "Something went wrong on our side. Please try again." } });
  }
}

/** Reads a JSON object body. Requires application/json, which (with SameSite cookies) blocks form-based CSRF. */
function readJson(req, limitBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers["content-type"] || "").toLowerCase();
    if (!type.startsWith("application/json")) {
      reject(new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Requests must be sent as JSON."));
      req.resume();
      return;
    }
    const declared = Number(req.headers["content-length"]);
    if (declared > limitBytes) {
      reject(new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large."));
      req.resume();
      return;
    }
    let size = 0;
    const chunks = [];
    let failed = false;
    req.on("data", (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limitBytes) {
        failed = true;
        reject(new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large."));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString("utf8");
      let data;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        reject(new HttpError(400, "INVALID_JSON", "Request body is not valid JSON."));
        return;
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        reject(new HttpError(400, "INVALID_BODY", "Request body must be a JSON object."));
        return;
      }
      resolve(data);
    });
    req.on("error", reject);
  });
}

function parseCookies(header) {
  const out = {};
  String(header || "").split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx < 0) return;
    const key = part.slice(0, idx).trim();
    if (!key) return;
    try {
      out[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      /* ignore malformed cookie */
    }
  });
  return out;
}

function serializeCookie(name, value, { maxAgeSeconds, secure }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Strict"];
  // Round up: a sub-second remainder must not become Max-Age=0 (which deletes the cookie).
  if (typeof maxAgeSeconds === "number") parts.push(`Max-Age=${Math.max(0, Math.ceil(maxAgeSeconds))}`);
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8"
};

/* Only the site's own front-end folders are public — never server/, test/, data/ or dotfiles. */
const PUBLIC_DIRS = ["js", "styles", "images"];

function serveStatic(req, res, rootDir) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    return false;
  }
  if (pathname === "/" || pathname === "/index.html") pathname = "/index.html";
  else {
    const top = pathname.split("/")[1];
    if (!PUBLIC_DIRS.includes(top)) return false;
  }
  if (pathname.includes("\0")) return false;
  const filePath = path.resolve(rootDir, "." + pathname);
  if (!filePath.startsWith(rootDir + path.sep)) return false;
  if (filePath.split(path.sep).some((seg) => seg.startsWith("."))) return false;
  const type = MIME[path.extname(filePath).toLowerCase()];
  if (!type) return false;

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;

  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": stat.size,
    // HTML must always revalidate so deploys show up; assets can be cached briefly.
    "Cache-Control": type.startsWith("text/html") ? "no-cache" : "public, max-age=300"
  });
  if (req.method === "HEAD") res.end();
  else fs.createReadStream(filePath).pipe(res);
  return true;
}

module.exports = {
  HttpError,
  setSecurityHeaders,
  sendJson,
  sendError,
  readJson,
  parseCookies,
  serializeCookie,
  serveStatic
};
