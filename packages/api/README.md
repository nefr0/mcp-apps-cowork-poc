# @poc/api

Sales data REST API for the MCP Apps PoC. It serves the web console and the MCP server's `ApiClient`.

## Files

- `src/data/` - seeded dataset and pure query functions.
  - `rng.ts` mulberry32 PRNG. `seed.ts` builds 40 products and 5000 orders over the last 365 days (fixed seed, so ids and order content are stable; dates are relative to the current day).
  - `query.ts` `filterOrders`, `sortOrders`, `paginate`, `computeStats`. Revenue is summed in integer cents, so group values add up exactly to the total.
  - `actions.ts` `applyAction` counts matching orders, sums their revenue, projects it by `growth_pct` and remembers each user's last action in memory.
  - `index.ts` re-exports and `createDataset()`.
- `src/routes/` - `createDataRouter()`, an Express router to mount at `/api`.
  - `types.ts` adds `req.auth?: { sub, iss }` to Express's `Request`. The auth middleware sets it; the router answers 401 if it is missing.
- Auth and static serving: see `src/app.ts`.

## Endpoints (under `/api`)

| Method and path | Purpose |
| --- | --- |
| `GET /me` | `{ sub, name }`; `alice` and `bob` get proper names, other subjects echo the sub. |
| `GET /orders` | Filters `region`, `category`, `status`, `date_from`, `date_to`; `sort` (`date`, `-date`, `amount`, `-amount`); `page`, `page_size` (max 200, default 50). |
| `GET /stats` | Filters plus `metric` (`revenue`, `orders`, `avg_order`) and `group_by` (`region`, `category`, `status`, `month`). |
| `GET /products` | All products. |
| `POST /actions/apply` | Body `{ filters, growth_pct? }`. Returns `{ status, filters, matched, revenue, avg_order, growth_pct, projected_revenue }` (projected = revenue grown by `growth_pct` percent). |

Bad input returns 400 with `{ error: "invalid_request", issues: [{ path, message }] }`. Request and response shapes come from `@poc/shared`.

## Run

`npm start -w @poc/api` runs `src/main.ts` (owned by the app wiring task). The data router alone needs no env vars.

## Tests

`npm test -w @poc/api` runs vitest. `test/data.test.ts` covers the generator and pure queries. `test/routes.test.ts` uses supertest with a tiny app that injects `req.auth`, and checks schema-valid pages, filters, deterministic ids, validation errors and that stats totals equal group sums.
