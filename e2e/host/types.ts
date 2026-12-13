import type { McpUiResourceCsp } from "@modelcontextprotocol/ext-apps/app-bridge";
import type { CallToolResult, Tool } from "@modelcontextprotocol/client";

export interface OpenAppOptions {
  /** Force CSP frame-src 'none' so nested iframes fail (iframe_no_hello path). */
  blockFrames?: boolean;
}

export interface AppToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface StageRequest {
  html: string;
  csp?: McpUiResourceCsp;
  blockFrames?: boolean;
}

export interface StageResponse {
  url: string;
  csp: string;
}

export interface ProxyRequest {
  method: string;
  params?: Record<string, unknown>;
}

/** Shape of window.hostApi inside the host page (use in page.evaluate). */
export interface HostApi {
  openApp(toolName: string, args?: Record<string, unknown>, options?: OpenAppOptions): Promise<unknown>;
  callTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
  /** tools/list sent to the open app through its AppBridge (the app's own view tools). */
  listViewTools(): Promise<Tool[]>;
  /** tools/call sent to the open app through its AppBridge. */
  callViewTool(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  modelContext(): unknown;
  messages(): unknown[];
  openedLinks(): string[];
  toolCallsFromApp(): AppToolCall[];
}
