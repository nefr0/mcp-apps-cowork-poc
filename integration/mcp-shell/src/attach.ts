import type { BridgePayload } from "@poc/shared/browser";

export type AttachPayload = BridgePayload<"ui:attach">;

export type MessageBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; text: string } };

/** Content modalities the host reported for `ui/message` (keys of `McpUiHostCapabilities.message`). */
export interface MessageCaps {
  text?: unknown;
  image?: unknown;
  resource?: unknown;
}

/**
 * Content for the user's composer. The text note always comes first and names the id,
 * so the model can fall back to get_uploaded_file when the host drops the richer block.
 */
export function buildAttachContent(caps: MessageCaps | undefined, payload: AttachPayload): MessageBlock[] {
  const note = `${payload.note} (upload id ${payload.id}; call get_uploaded_file to read it)`;
  const blocks: MessageBlock[] = [{ type: "text", text: note }];
  if (caps?.image && payload.image) {
    blocks.push({ type: "image", data: payload.image.data, mimeType: payload.image.mimeType });
  } else if (caps?.resource && payload.excerpt !== undefined) {
    blocks.push({
      type: "resource",
      resource: { uri: `upload://${payload.id}/${encodeURIComponent(payload.name)}`, mimeType: payload.mime, text: payload.excerpt },
    });
  }
  return blocks;
}
