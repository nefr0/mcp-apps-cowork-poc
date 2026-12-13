import type { CommandResult, StateEvent, Transport, TransportMode, UiCommand, ViewCallHandler } from "@poc/shared/browser";
import { vi } from "vitest";

type CommandHandler = (cmd: UiCommand) => Promise<CommandResult>;

/** Transport double: records every call so tests can assert on what the website sent. */
export class FakeTransport implements Transport {
  mode: TransportMode;
  handler: CommandHandler | undefined;
  viewHandler: ViewCallHandler | undefined;
  readonly events: Omit<StateEvent, "ts">[] = [];
  readonly init = vi.fn(async () => ({ viewId: "view-1", filters: {} }));
  readonly getToken = vi.fn(async () => "test-token");
  readonly ready = vi.fn();
  readonly failed = vi.fn();
  readonly prompt = vi.fn();
  readonly openLink = vi.fn();
  readonly attach = vi.fn();
  readonly callTool = vi.fn(async (name: string, _args: Record<string, unknown>) => ({ status: "ok", tool: name }));

  constructor(mode: TransportMode = "iframe") {
    this.mode = mode;
  }

  emit(event: Omit<StateEvent, "ts">): void {
    this.events.push(event);
  }

  onCommand(handler: CommandHandler): () => void {
    this.handler = handler;
    return () => {
      if (this.handler === handler) this.handler = undefined;
    };
  }

  onViewCall(handler: ViewCallHandler): () => void {
    this.viewHandler = handler;
    return () => {
      if (this.viewHandler === handler) this.viewHandler = undefined;
    };
  }

  eventsOfKind(kind: StateEvent["kind"]): string[] {
    return this.events.filter((event) => event.kind === kind).map((event) => event.summary);
  }
}
