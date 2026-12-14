# Security policy

This repository is a proof of concept for evaluating MCP Apps. It is not a production-hardened product, but security reports are welcome.

## Supported versions

Only the `main` branch is supported. Fixes land on `main`; there are no maintained release branches.

## Reporting a vulnerability

Report privately through GitHub private vulnerability reporting: open the repository's **Security** tab, choose **Report a vulnerability**, and describe the issue with steps to reproduce.

Please do not open a public issue or pull request for a suspected vulnerability.

## Scope notes

- The demo users (`alice`, `bob`) and their generated password exist for local evaluation only. Do not reuse them in a real deployment.
- Never commit `.env.local`, signing keys, tunnel tokens or Cloudflare credentials. If you find one in this repository's history, report it the same way.
