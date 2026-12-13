---
name: sales-console
description: Use when the user asks to open, view, filter, query, or snapshot the sales console dashboard. Covers the sales-console MCP tools and their call order.
---

# Sales console

Tools come from the `sales-console` MCP connector.

## Tool order

Opening is always two steps: `open_sales_console`, then `get_ui_status` when it did not return `ready`. After that, prefer the `view_*` tools (see View tools) for what is on screen and for filters; the server tools below are the fallback and the way to fetch data.

1. `open_sales_console` first. Check `status`:
   - `ready`: console is up. Continue.
   - `failed`: read `reason` and `stage`; report to the user. Do not retry in a loop.
   - `unconfirmed`: normal in Claude. The view renders only after this result returns. Call `get_ui_status` with `wait_ms` 15000 to confirm `ready` or `failed`; repeat once if it is still `unconfirmed`.
2. `get_ui_state`: read recorded history of what the user and backend did (not the live screen). `snapshot.applied_filters` are the filters in effect; `snapshot.draft_filters` are edits the user has not applied.
   - `source`: `backend`, `user`, or `both`.
   - `detail`: `summary` (default choice) or `raw`.
3. `query_sales_data`: fetch data for analysis.
   - `view`: `raw` or `calculated`.
   - Use `metric` and `group_by` with `calculated` instead of pulling rows.
4. `set_ui_filters`: fallback when no `view_*` tools are listed. Change region, category, status, or date range. Filters apply right away; with `apply: true` the view also runs the scenario (matched orders, revenue, projected revenue).
5. `save_snapshot`: store the current view with a `label`.
6. `get_asset_fetch_log`: show per-chunk network vs cache hits, when the user asks about loading or caching.

## View tools

When the tool list also shows `view_navigate`, `view_set_filters`, `view_get_state` and `view_click_action`, they act on the screen the user is looking at right now. Prefer them over the server tools:

- `view_navigate`: `tab` is `dashboard`, `orders`, `analytics` or `settings`.
- `view_set_filters`: same fields as `set_ui_filters`. Use instead of `set_ui_filters`; `apply: true` also runs the scenario.
- `view_get_state`: live tab, applied filters, unapplied draft, KPIs, first rows. `detail` is `summary` (default choice) or `raw`. Use for "what is on screen"; `get_ui_state` is history.
- `view_click_action`: `action` is `save_snapshot` (optional `label`) or `server_recalc`.

If a view tool returns `view_not_ready` or a `timeout` error, the action may have happened. Check with `view_get_state` before retrying. If the `view_*` tools are not listed, use `set_ui_filters` and `get_ui_state`.

## Uploaded files

When the user says they uploaded a file (a `file_uploaded` action in the model context, or `uploads` in `get_ui_state` / `view_get_state`), call `get_uploaded_file`:

- `id`: the upload id, or `latest` (default).
- `mode`: `summary` (default choice: csv columns, row count, numeric stats, first rows), `text` (file text, cut to `max_bytes`, 256..32000), or `image` (png or jpeg as an image block; `too_large` over 750 KB, then use the dimensions in `file.image`).
- Never guess file contents from the name. `status` `not_found` means the upload is gone (the store is in memory); ask the user to upload again.

## Rules

- Never request full raw datasets. Prefer `summary` and `calculated` results.
- Limit: `limit` must be 50 or less on `get_ui_state` and `query_sales_data`.
- Use the enums as given: region `na`, `emea`, `apac`, `latam`; category `hardware`, `software`, `services`, `support`; order status `paid`, `pending`, `refunded`, `cancelled`.
