/* API client — timeouts, offline/network detection and normalized errors. */
(function () {
  "use strict";

  const DEFAULT_TIMEOUT_MS = 12000;

  class ApiError extends Error {
    constructor(status, code, message, details) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.code = code;
      Object.assign(this, details || {});
    }
  }

  const MESSAGES = {
    OFFLINE: "You appear to be offline. Check your connection and try again.",
    NETWORK: "Can't reach the armory right now. Check your connection and try again.",
    TIMEOUT: "The request took too long. Please try again.",
    BAD_RESPONSE: "The server sent an unexpected response. Please try again.",
    SERVER: "Something went wrong on our side. Please try again in a moment."
  };

  async function request(method, path, body, options) {
    const opts = options || {};
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new ApiError(0, "OFFLINE", MESSAGES.OFFLINE);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs || DEFAULT_TIMEOUT_MS);
    const init = {
      method,
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal
    };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let res;
    try {
      res = await fetch(path, init);
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") throw new ApiError(0, "TIMEOUT", MESSAGES.TIMEOUT);
      throw new ApiError(0, "NETWORK", MESSAGES.NETWORK);
    }

    let data = null;
    try {
      const text = await res.text();
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) {
      if (data === null || typeof data !== "object") throw new ApiError(res.status, "BAD_RESPONSE", MESSAGES.BAD_RESPONSE);
      return data;
    }

    const err = data && data.error ? data.error : null;
    if (!err) {
      const code = res.status >= 500 ? "SERVER" : "BAD_RESPONSE";
      throw new ApiError(res.status, code, MESSAGES[code]);
    }
    const { code, message, ...details } = err;
    const apiError = new ApiError(res.status, code, res.status >= 500 ? MESSAGES.SERVER : message, details);
    if (res.status === 401 && !opts.skipAuthEvent) {
      window.dispatchEvent(new CustomEvent("kage:unauthorized", { detail: { code } }));
    }
    throw apiError;
  }

  window.KageApi = {
    ApiError,
    request,
    get: (path, opts) => request("GET", path, undefined, opts),
    post: (path, body, opts) => request("POST", path, body === undefined ? {} : body, opts)
  };
})();
