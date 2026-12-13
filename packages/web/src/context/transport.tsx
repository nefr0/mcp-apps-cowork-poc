import type { Transport } from "@poc/shared/browser";
import { createContext, useContext, type ReactNode } from "react";

const TransportContext = createContext<Transport | null>(null);

export function TransportProvider(props: { transport: Transport; children: ReactNode }) {
  return <TransportContext value={props.transport}>{props.children}</TransportContext>;
}

export function useTransport(): Transport {
  const transport = useContext(TransportContext);
  if (!transport) throw new Error("useTransport needs a TransportProvider");
  return transport;
}
