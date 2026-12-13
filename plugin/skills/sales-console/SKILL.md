---
name: sales-console
description: Use when the user asks to open, view, filter, query, or snapshot the sales console dashboard. Covers the sales-console MCP tools and their call order.
---

# Sales console

Tools come from the `sales-console` MCP connector.

## Tool order

1. `open_sales_console` first. Check `status`:
   - `ready`: console is up. Continue.
   - `failed`: read `reason` and `stage`; report to the user. Do not retry in a loop.
   - `unconfirmed`: normal in Claude. The view renders only after this result returns. Call `get_ui_status` with `wait_ms` 15000 to confirm `ready` or `failed`; repeat once if it is still `unconfirmed`.
2. `get_ui_state`: read what the user and backend see.
   - `source`: `backend`, `user`, or `both`.
   - `detail`: `summary` (default choice) or `raw`.
3. `query_sales_data`: fetch data for analysis.
   - `view`: `raw` or `calculated`.
   - Use `metric` and `group_by` with `calculated` instead of pulling rows.
4. `set_ui_filters`: change region, category, status, or date range. Filters apply right away; with `apply: true` the view also runs the scenario (matched orders, revenue, projected revenue).
5. `save_snapshot`: store the current view with a `label`.
6. `get_asset_fetch_log`: show per-chunk network vs cache hits, when the user asks about loading or caching.

## Rules

- Never request full raw datasets. Prefer `summary` and `calculated` results.
- Limit: `limit` must be 50 or less on `get_ui_state` and `query_sales_data`.
- Use the enums as given: region `na`, `emea`, `apac`, `latam`; category `hardware`, `software`, `services`, `support`; order status `paid`, `pending`, `refunded`, `cancelled`.
