# Sales Console (POC) plugin

Cowork plugin that bundles the `sales-console` remote MCP connector, a skill and the `/sales-console-poc:open-console` command.

```text
cowork-plugin/
  plugin/        plugin source: .claude-plugin/plugin.json, commands/, skills/
  build.sh       writes .mcp.json from PUBLIC_MCP_URL and zips plugin/
  dist/          build output, gitignored: sales-console-poc.zip
```

Build: `PUBLIC_MCP_URL=https://<your-mcp-host>/mcp bash cowork-plugin/build.sh`

Install, connect, sign in, update: [docs/plugin.md](../docs/plugin.md).
