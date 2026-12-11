"use strict";
const http = require("node:http");
const { createApp } = require("../server/app");

/** Boots an isolated app (in-memory DB) on a random port. */
async function startServer(options = {}) {
  const app = createApp({ dbPath: ":memory:", ...options });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app,
    base,
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      app.close();
    }
  };
}

/** Minimal cookie-jar client. */
function client(base) {
  let cookie = "";
  async function request(method, path, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body !== undefined) {
      headers["content-type"] = headers["content-type"] || "application/json";
      payload = typeof body === "string" ? body : JSON.stringify(body);
    }
    const res = await fetch(base + path, { method, headers, body: payload });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      const [pair] = setCookie.split(";");
      cookie = /=$/.test(pair) || /Max-Age=0/.test(setCookie) ? "" : pair;
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON */
    }
    return { status: res.status, headers: res.headers, json, text };
  }
  return {
    request,
    get: (p, h) => request("GET", p, undefined, h),
    post: (p, b, h) => request("POST", p, b, h),
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; }
  };
}

const VALID_USER = { name: "Miyamoto Musashi", email: "musashi@example.com", password: "TwoSwords1645" };
const SHIPPING = {
  fullName: "Miyamoto Musashi",
  address: "1 Reigando Cave Path",
  city: "Kumamoto",
  postalCode: "860-0001",
  country: "Japan",
  phone: ""
};

module.exports = { startServer, client, VALID_USER, SHIPPING };
