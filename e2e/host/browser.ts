import { AppBridge, PostMessageTransport, getToolUiResourceUri } from "@modelcontextprotocol/ext-apps/app-bridge";
import type { McpUiResourceMeta } from "@modelcontextprotocol/ext-apps/app-bridge";
import type { CallToolResult, ReadResourceResult, Tool } from "@modelcontextprotocol/client";
import type { AppToolCall, HostApi, OpenAppOptions, ProxyRequest, StageRequest, StageResponse } from "./types";

declare global {
  interface Window {
    hostApi: HostApi;
  }
}

const state = {
  modelContext: undefined as unknown,
  messages: [] as unknown[],
  openedLinks: [] as string[],
  toolCallsFromApp: [] as AppToolCall[],
  tools: undefined as Tool[] | undefined,
  bridge: undefined as AppBridge | undefined,
};

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? `${path} failed: ${response.status}`);
  return payload;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? `${path} failed: ${response.status}`);
  return payload;
}

function proxy<T>(request: ProxyRequest): Promise<T> {
  return postJson<T>("/host/proxy", request);
}

function callToolViaNode(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return postJson<CallToolResult>("/host/call-tool", { name, args });
}

async function findTool(toolName: string): Promise<Tool> {
  state.tools ??= (await getJson<{ tools: Tool[] }>("/host/tools")).tools;
  const tool = state.tools.find((candidate) => candidate.name === toolName);
  if (!tool) throw new Error(`tool not found: ${toolName}`);
  return tool;
}

async function loadAppResource(tool: Tool): Promise<{ html: string; meta?: McpUiResourceMeta }> {
  const uri = getToolUiResourceUri(tool);
  if (!uri) throw new Error(`tool ${tool.name} has no _meta.ui.resourceUri`);
  const resource = await getJson<ReadResourceResult>(`/host/resource?uri=${encodeURIComponent(uri)}`);
  const content = resource.contents[0];
  if (!content || !("text" in content)) throw new Error(`resource ${uri} has no text content`);
  const meta = (content._meta as { ui?: McpUiResourceMeta } | undefined)?.ui;
  return { html: content.text, meta };
}

function createBridge(frame: HTMLIFrameElement): AppBridge {
  const bridge = new AppBridge(
    null,
    { name: "e2e-test-host", version: "0.0.0" },
    {
      openLinks: {},
      serverTools: {},
      serverResources: {},
      updateModelContext: { text: {}, structuredContent: {} },
      message: { text: {}, image: {} },
    },
    { hostContext: { theme: "light", displayMode: "inline", availableDisplayModes: ["inline"] } },
  );
  bridge.oncalltool = (params) => {
    state.toolCallsFromApp.push({ name: params.name, arguments: params.arguments ?? {} });
    return proxy<CallToolResult>({ method: "tools/call", params: { ...params } });
  };
  bridge.onreadresource = (params) => proxy({ method: "resources/read", params: { ...params } });
  bridge.onlistresources = (params) => proxy({ method: "resources/list", params: { ...params } });
  bridge.onupdatemodelcontext = async (params) => {
    state.modelContext = params;
    return {};
  };
  bridge.onmessage = async (params) => {
    state.messages.push(params);
    return {};
  };
  bridge.onopenlink = async (params) => {
    state.openedLinks.push(params.url);
    return {};
  };
  bridge.onsizechange = (params) => {
    if (params.height !== undefined) frame.style.height = `${params.height}px`;
  };
  return bridge;
}

function waitForInitialized(bridge: AppBridge): Promise<void> {
  return new Promise((resolve) => {
    bridge.oninitialized = () => resolve();
  });
}

async function openApp(
  toolName: string,
  args: Record<string, unknown> = {},
  options: OpenAppOptions = {},
): Promise<CallToolResult> {
  // Like Claude: the tool call starts first and the UI renders without waiting for it.
  const toolResult = callToolViaNode(toolName, args);
  toolResult.catch(() => undefined);

  const tool = await findTool(toolName);
  const resource = await loadAppResource(tool);
  const stageRequest: StageRequest = { html: resource.html, csp: resource.meta?.csp, blockFrames: options.blockFrames };
  const staged = await postJson<StageResponse>("/host/stage", stageRequest);

  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  frame.dataset.testid = "app-frame";
  frame.dataset.tool = toolName;
  frame.style.cssText = "width:100%;height:600px;border:1px solid #ccc";
  document.getElementById("apps")?.append(frame);
  const appWindow = frame.contentWindow;
  if (!appWindow) throw new Error("iframe has no contentWindow");

  const bridge = createBridge(frame);
  state.bridge = bridge;
  const initialized = waitForInitialized(bridge);
  await bridge.connect(new PostMessageTransport(appWindow, appWindow));
  frame.src = staged.url;

  await initialized;
  await bridge.sendToolInput({ arguments: args });
  const result = await toolResult;
  await bridge.sendToolResult(result);
  return result;
}

function openBridge(): AppBridge {
  if (!state.bridge) throw new Error("no app open: call openApp first");
  return state.bridge;
}

/** Tools the open app registered itself, via the bridge (tools/list to the app). */
async function listViewTools(): Promise<Tool[]> {
  return (await openBridge().listTools({})).tools;
}

function callViewTool(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return openBridge().callTool({ name, arguments: args }) as Promise<CallToolResult>;
}

window.hostApi = {
  openApp,
  callTool: (name, args = {}) => callToolViaNode(name, args),
  listViewTools,
  callViewTool: (name, args = {}) => callViewTool(name, args),
  modelContext: () => state.modelContext,
  messages: () => [...state.messages],
  openedLinks: () => [...state.openedLinks],
  toolCallsFromApp: () => [...state.toolCallsFromApp],
};
document.body.dataset.hostReady = "true";
