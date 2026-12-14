# @poc/e2e

Layer (e), tests. See [Layers](../docs/architecture.md#layers).

Browser tests for the whole stack. A test host page plays the Claude host: it opens the MCP server with a real access token, renders the shell, and exposes `window.hostApi` to the tests.

## Files

- `playwright.config.ts`: chromium, one worker, 60 s timeout, global setup.
- `stack/start.ts`: global setup. Builds web and mcp-shell, starts auth, api and mcp-server on `E2E_AUTH_PORT`, `E2E_WEB_PORT` and `E2E_MCP_PORT`, waits for `/healthz`, kills them at the end. Service logs go to a temp dir printed on startup failure.
- `stack/token.ts`: scripted login. Registers a public client, runs auth-code plus PKCE as alice (login form, consent form, redirect to `http://127.0.0.1:9/cb`), returns an access token for the MCP URL.
- `stack/fixture.ts`: `host` fixture (token, test host, page) and helpers.
- `stack/urls.ts`: local URLs and demo credentials.
- `fixtures/`: `sample.csv` and `pixel.png`, uploaded by `upload.spec.ts` through `setInputFiles` in the nested website frame.
- `specs/`: open, unconfirmed, filters, context, inline, view-tools, upload (csv to model context and `get_uploaded_file`, png "Send to Claude" to an image block, chips kept across tabs, oversize `upload-error`).

## Run

`npm run e2e -w @poc/e2e` from the repo root, or `npx playwright test` in `e2e`. Needs chromium (`npx playwright install chromium`) and the three packages' `start` scripts.

## Env

Ports: `E2E_WEB_PORT`, `E2E_MCP_PORT`, `E2E_AUTH_PORT`, default 18811, 18812, 18813. They differ from the 8811-8813 service ports, so e2e runs next to a live deployment.

The setup sets `NODE_ENV=test`, local `PUBLIC_*_URL`, `OPEN_WAIT_MS=15000`, `DEMO_USER_PASSWORD=demo` and a temp `LOG_DIR`. Keys are generated ephemerally by each service.

## Tests

The test host reports `message: {text, image}`, so the attach route sends an image block. Each spec starts its own test host on a free port. They run in order on one worker, sharing one stack and one token.
