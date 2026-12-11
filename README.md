# KAGE — Samurai Armory

An immersive 3D storefront for samurai blades, armor, attire and accessories, with accounts, a stock-aware cart and a real checkout.

## Run it

Requires Node.js 22.13+ (uses the built-in `node:sqlite`). The server has no runtime dependencies.

```bash
npm start            # http://127.0.0.1:3000
```

| Env var          | Default          | Purpose                                         |
| ---------------- | ---------------- | ----------------------------------------------- |
| `PORT` / `HOST`  | `3000` / `127.0.0.1` | Where to listen                             |
| `DB_PATH`        | `data/kage.db`   | SQLite file (created automatically, git-ignored) |
| `SESSION_TTL_MS` | `7200000` (2 h)  | Session lifetime                                |
| `NODE_ENV=production` or `SECURE_COOKIES=1` | off | Adds `Secure` to the session cookie (needs HTTPS) |

## Test it

```bash
npm install          # dev-only: playwright-core (drives your installed Chrome)
npm test             # rules + API tests (node:test)
npm run test:e2e     # browser end-to-end tests; screenshots go to test-results/
npm run test:all
```

Set `E2E_BROWSER_CHANNEL=msedge` to run the browser tests in Edge instead of Chrome.

## How it fits together

```
index.html, styles/, images/   the storefront (served as-is, no build step)
js/data.js         catalog content: the single source for both the site and the server's product table
js/validation.js   shared validation + pricing rules (used by the browser AND the server)
js/api.js          fetch wrapper: timeouts, offline/network errors, 401 → session-expired event
js/cart.js         cart: sanitized storage, stock-aware quantity limits, totals, drawer
js/auth.js         session state + sign-in / register / account views
js/checkout.js     checkout + order confirmation views
js/showcase3d.js   3D hero ring carousel + drag/zoom display-case viewer
js/app.js          router (hash routes, auth guards), catalog grid, inspect modal
server/            node:http API + static host, SQLite persistence, scrypt passwords, sessions
test/              API, rules and end-to-end tests
```

Routes: `#/` (armory), `#/product/:id`, `#/login`, `#/register`, `#/checkout`*, `#/account`*, `#/orders/:id`* (* sign-in required).

## Security notes

- Passwords are hashed with scrypt and a per-user salt. Login uses one generic error and constant-time checks, so it doesn't reveal which emails have accounts. Failed logins are rate-limited per IP and per email.
- Sessions use random tokens in an `HttpOnly`, `SameSite=Strict` cookie, and only a hash of each token is stored. They expire on the server, and logging out revokes them.
- State-changing requests must be JSON, and any cross-origin `Origin` is rejected. Bodies are size-limited.
- Prices, stock and totals are always recomputed on the server. Orders are written in a transaction, and an idempotency key makes retries safe.
- A strict CSP (no inline scripts) is in place, and every template interpolation is HTML-escaped.
- Only `index.html`, `js/`, `styles/` and `images/` are served. Server code, tests and the database never are.
- Checkout collects no card data. Payment is on delivery or by bank transfer.
