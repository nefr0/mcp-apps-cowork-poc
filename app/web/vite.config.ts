import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// rolldownOptions omits preserveEntrySignatures from its type, but vite spreads the
// object over its own default (false). "strict" keeps the exports of src/embed.tsx.
const keepEntryExports = { preserveEntrySignatures: "strict" } as const;

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { "/api": "http://localhost:8811" },
  },
  build: {
    manifest: true,
    rolldownOptions: {
      ...keepEntryExports,
      input: { main: "index.html", embed: "src/embed.tsx" },
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/, priority: 20 },
            { name: "charts", test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor)[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
  },
});
