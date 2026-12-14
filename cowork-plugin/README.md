# Sales Console (POC) plugin

Claude plugin that bundles a remote MCP connector (`sales-console`) and a skill for the sales console MCP App.

## Install

1. Build the zip (needs the public MCP URL):

   ```sh
   PUBLIC_MCP_URL=https://<your-host>/mcp bash deploy/build-plugin.sh
   ```

   Output: `dist/sales-console-poc.zip`.

2. In Claude, open **Customize > Plugins > Upload**, then pick `dist/sales-console-poc.zip`.

## Connect

1. Open the plugin page and find the **sales-console** entry under **Connectors**.
2. Click **Connect**.

## Sign in

1. Complete the OAuth sign-in shown by the server.
2. Return to Claude. Ask: "Open the sales console."

## Notes

- `.mcp.json` is generated at build time from `PUBLIC_MCP_URL`. It is not committed.
- Restarting the tunnel or server changes nothing in the zip, but reconnect the connector if its URL changed.

## One-click open

- Cowork: run `/sales-console-poc:open-console`.
- claude.ai web: open the Artifacts page and click the sales console tile, or pin it to the sidebar. The tile is the global entry point declared by the `open_sales_console` tool. Desktop and Cowork support for the tile is not stated in the docs.
