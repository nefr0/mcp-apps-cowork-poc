# @poc/web

Layer (a), existing app. Integration touchpoints: `src/transport/`, `src/embed.tsx`, `src/components/CommandBridge.tsx`. See [What your existing app must add](../../docs/architecture.md#what-your-existing-app-must-add).

The sales console website: React single-page app that runs in three ways.

- Standalone: opened directly in a browser. Signs in with its own PKCE login.
- Iframe: loaded by the Claude shell view. Talks to the shell over the postMessage bridge.
- Inline: mounted into the shell page through the `embed` entry, no iframe.

The host link (token, commands, events) hides behind the `Transport` interface from `@poc/shared`. The transport code lives in `src/transport/` and `src/telemetry/` (owned by the transport task); everything else here is the UI.

## Files

- `index.html`, `src/main.tsx`: standalone and iframe entry.
- `src/embed.tsx`: inline entry. Exports `mount(element)`, which sets `window.__POC_INLINE__` before creating the transport and loads the API from the origin the script came from.
- `src/bootstrap.tsx`: shared start-up: login redirect (standalone), `transport.init()`, resource telemetry, render.
- `src/App.tsx`: providers and routes. Dashboard, Orders, Analytics and Settings are lazy chunks; `/auth/callback` and `/auth/link` are small and load with the app.
- `src/context/`: `TransportProvider` / `useTransport`, and the filter state (draft vs applied).
- `src/data/api.ts`: fetch with `Authorization: Bearer <transport.getToken()>`, react-query hooks. Every fetch and action also calls `transport.emit` with a `summarize()` line.
- `src/data/calc.ts`: browser-side calculations (month on month growth, average order, top region).
- `src/components/`: filter bar, KPI strip, orders table, charts, calculation panel, Claude action buttons, host command bridge, layout.
- `src/pages/`: the routes.

## Behaviour worth knowing

- Ready: after `/api/me` and the first `/api/orders` both succeed the app calls `transport.ready("data_ready")`. A 401/403 or a token failure calls `transport.failed("authed", reason)`.
- Host commands: both `set_filters` and `apply` merge `cmd.filters` into the applied set and refetch; `apply` without filters promotes the draft, then posts the scenario (with the month-on-month growth as `growth_pct`) to `/api/actions/apply`. Both answer with the new filters, matched order count and revenue; `apply` adds `growth_pct` and `projected_revenue`. The Calculations panel shows the same scenario numbers.
- "Ask Claude about this view", "Save snapshot" and "Server recalculation" call `transport.prompt` / `callTool`. They are disabled in standalone mode.
- Upload (`UploadButton`, `data/uploads.ts`): file picker or drop zone posts the raw file to `/api/uploads` (5 MB client check, 413/415 shown in `upload-error`), emits `file_uploaded`, and shows a chip. "Send to Claude" calls `transport.attach` (`ui:attach`, image inlined only up to 750 KB); disabled in standalone mode. `view_get_state` adds `uploads`. Test ids: `upload-input`, `upload-drop`, `upload-chip`, `upload-send`, `upload-error`.

## Run

- `npm run dev -w @poc/web`: Vite dev server, `/api` proxied to `http://localhost:8811`.
- `npm run build -w @poc/web`: production build into `dist/` with `dist/.vite/manifest.json`. Entries: `main` (index.html) and `embed` (`src/embed.tsx`). Vendor chunks `react` (react, react-dom, scheduler, react-router) and `charts` (recharts, d3, victory-vendor) get stable names so browsers can cache them across releases.
- Inline hosts read the manifest entry for `src/embed.tsx` to find the script and its CSS.

## Env

Read at build time by the transport code: `VITE_AUTH_URL`, `VITE_WEB_URL` (both default to the page origin).

## Tests

`npm test -w @poc/web`. UI tests (`test/app.test.tsx`) use a fake transport and a stubbed `fetch`: they check that a filter change refetches, that host commands apply filters and answer, that the Claude buttons call the transport, and that readiness and auth failure are reported.
