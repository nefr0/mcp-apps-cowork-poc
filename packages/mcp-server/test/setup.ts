import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Tool calls append to <LOG_DIR>/mcp-events.jsonl; keep test traffic out of the repo logs/.
process.env.LOG_DIR = mkdtempSync(join(tmpdir(), "mcp-test-logs-"));
