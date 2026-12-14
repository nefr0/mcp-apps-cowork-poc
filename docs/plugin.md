# Cowork plugin

The plugin is how a user gets the sales console into Claude Cowork: one zip, uploaded once. It carries the connector address and some instructions for the model. All code and data stay on your server.

Tested on Claude Desktop 1.34493.1.0 (Cowork), 2026-12-13. Menu names below follow the Claude plugin docs. What is and is not confirmed in a live host: [limitations.md](limitations.md).

## What is in the zip

| In the zip | Stays on your server |
| --- | --- |
| `.claude-plugin/plugin.json`: name `sales-console-poc`, version, license | The MCP server, the web app, the auth server |
| `.mcp.json`: one remote entry `sales-console` with your `PUBLIC_MCP_URL` | All secrets, signing keys, user accounts |
| `skills/sales-console/SKILL.md`: tool order and rules for the model | Sales data and uploaded files |
| `commands/open-console.md`: the `/sales-console-poc:open-console` command | The `ui://` view resource (the MCP server serves it) |

The zip holds exactly these files and nothing else. `.mcp.json` is generated at build time and is gitignored.

Platform rules that shaped the zip (per Claude plugin docs):

- Plugin files go to every installer. Never put secrets in `.mcp.json`. The connector URL is public anyway, and auth happens through OAuth.
- No top-level `bin/` directory, or Claude refuses the install.
- Limits: 5,000 files, 200 MB. This plugin is far below both.

## Build

You need the public MCP URL first. See [getting-started.md](getting-started.md) for how to get one.

```sh
PUBLIC_MCP_URL=https://<your-mcp-host>/mcp bash cowork-plugin/build.sh
```

Output: `cowork-plugin/dist/sales-console-poc.zip`. The script prints that path.

`build.sh` also reads `PUBLIC_MCP_URL` from `.env.local` in the repo root when the variable is not already set. It exits with an error if neither is set. It needs `zip` on the path.

The URL must be byte-identical to the `PUBLIC_MCP_URL` your server runs with, including the `/mcp` suffix and the lack of a trailing slash. The token audience is that exact string. A mismatch shows up as a sign-in that succeeds and then a 401 on every tool call.

Check the contents:

```sh
unzip -Z1 cowork-plugin/dist/sales-console-poc.zip | sort
```

## Install in Cowork

1. Open Claude Desktop and go to Cowork.
2. Open **Customize > Plugins > Add > Upload plugin**.
3. Pick `cowork-plugin/dist/sales-console-poc.zip`.

## Connect and sign in

1. Open the plugin page and find `sales-console` under **Connectors**.
2. Click **Connect**. Claude fetches the protected-resource metadata from your MCP host and opens the sign-in page of your auth server.
3. Sign in with a demo user: `alice` or `bob`, password `DEMO_USER_PASSWORD` from your `.env.local`. In local development (not production mode) the password is `demo`.
4. Approve the consent page. You return to Claude.

Claude registers itself with your auth server through CIMD (client ID metadata document) when the server advertises it, with dynamic client registration as the fallback. Both are enabled. Details: [auth.md](auth.md).

## Open the console

| Way | Where | Notes |
| --- | --- | --- |
| `/sales-console-poc:open-console` | Cowork | Calls `open_sales_console`, waits up to 15 s for the view to confirm, replies with one line: stage and signed-in user |
| Ask: "Open the sales console." | Any chat with the connector | The skill tells the model to call `open_sales_console`, then `get_ui_status` if the status is `unconfirmed` |
| Global entry tile | claude.ai web, Artifacts page | Declared by the `open_sales_console` tool. Not available in Cowork. Pinning to the sidebar on web and Desktop is rolling out per Claude docs |

`unconfirmed` is normal: Claude renders the view only after the tool call returns, so the server cannot see it appear in time. `get_ui_status` waits for the view to report in.

## Update

1. Change `cowork-plugin/plugin/` or your MCP URL.
2. Raise `version` in `cowork-plugin/plugin/.claude-plugin/plugin.json`. Keep `name` unchanged, because it is the plugin identity.
3. Run the build again and upload the new zip.

Restarting or redeploying the server changes nothing in the zip. After a restart, reconnect the connector once: sessions and tokens are in memory and are gone. Only a changed URL needs a new zip.

## Uninstall

Remove the plugin from the **Customize > Plugins** page, or disconnect only the connector from the plugin page. This removal flow follows the docs and was not clicked through for this write-up. Sign-in sessions on your auth server expire on their own. The server keeps no per-plugin state.

## Related

- [getting-started.md](getting-started.md): run the server and get the URL.
- [architecture.md](architecture.md#layers): what each part does.
- [limitations.md](limitations.md): what works in Cowork and what is unverified.
