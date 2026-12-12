# @poc/e2e

Browser tests for the whole stack. A test host page plays the Claude host: it opens the MCP server with a real access token, renders the shell, and exposes `window.hostApi` to the tests.

## Files

- `playwright.config.ts`: chromium, one worker, 60 s timeout, global setup.
- `stack/start.ts`: global setup. Builds web and mcp-shell, starts auth, api and mcp-server on 8813, 8811 and 8812, waits for `/healthz`, kills them at the end. Service logs go to a temp dir printed on startup failure.
- `stack/token.ts`: scripted login. Registers a public client, runs auth-code plus PKCE as alice (login form, consent form, redirect to `http://127.0.0.1:9/cb`), returns an access token for the MCP URL.
- `stack/fixture.ts`: `host` fixture (token, test host, page) and helpers.
- `stack/urls.ts`: local URLs and demo credentials.
- `specs/`: open, unconfirmed, filters, context, inline.

## Run

`npm run e2e -w @poc/e2e` from the repo root, or `npx playwright test` in `e2e`. Needs chromium (`npx playwright install chromium`) and the three packages' `start` scripts.

## Env

The setup sets `NODE_ENV=test`, local `PUBLIC_*_URL`, `OPEN_WAIT_MS=15000`, `DEMO_USER_PASSWORD=demo` and a temp `LOG_DIR`. Keys are generated ephemerally by each service.

## Tests

Each spec starts its own test host on a free port. They run in order on one worker, sharing one stack and one token.
