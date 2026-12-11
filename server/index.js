"use strict";
/* Entry point: `npm start` → http://localhost:3000 */
const http = require("node:http");
const path = require("node:path");
const { createApp } = require("./app");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "127.0.0.1";
const production = process.env.NODE_ENV === "production";

const app = createApp({
  dbPath: process.env.DB_PATH || path.join(__dirname, "..", "data", "kage.db"),
  sessionTtlMs: Number(process.env.SESSION_TTL_MS) || 2 * 60 * 60 * 1000,
  // Secure cookies need HTTPS; enable in production (behind TLS) or explicitly.
  secureCookies: production || process.env.SECURE_COOKIES === "1"
});

const server = http.createServer(app.handler);
server.requestTimeout = 15000;
server.headersTimeout = 10000;

server.listen(PORT, HOST, () => {
  console.log(`KAGE Armory running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => {
    app.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
