import { useEffect, useState } from "react";
import { useTransport } from "../context/transport";
import { useView } from "../context/view";
import { tokenExpiry } from "../data/token";

interface ChunkRow {
  name: string;
  bytes: number;
  source: "cache" | "network";
}

function readChunks(): ChunkRow[] {
  return performance
    .getEntriesByType("resource")
    .filter((entry): entry is PerformanceResourceTiming => entry.name.endsWith(".js"))
    .map((entry) => ({
      name: new URL(entry.name, window.location.href).pathname.split("/").pop() ?? entry.name,
      bytes: entry.transferSize || entry.encodedBodySize,
      source: entry.transferSize === 0 ? "cache" : "network",
    }));
}

function useTokenExpiry(): string {
  const transport = useTransport();
  const [text, setText] = useState("checking…");
  useEffect(() => {
    let live = true;
    transport
      .getToken()
      .then((jwt) => {
        const exp = tokenExpiry(jwt);
        if (live) setText(exp === null ? "unknown" : new Date(exp * 1000).toLocaleTimeString());
      })
      .catch(() => live && setText("no token"));
    return () => {
      live = false;
    };
  }, [transport]);
  return text;
}

export default function Settings() {
  const transport = useTransport();
  const view = useView();
  const expiry = useTokenExpiry();
  const [chunks, setChunks] = useState<ChunkRow[]>(readChunks);

  return (
    <div className="page">
      <h1>Settings</h1>
      <dl className="facts">
        <div>
          <dt>Mode</dt>
          <dd>{transport.mode}</dd>
        </div>
        <div>
          <dt>View id</dt>
          <dd>{view.viewId ?? "none"}</dd>
        </div>
        <div>
          <dt>Token expires</dt>
          <dd>{expiry}</dd>
        </div>
      </dl>
      <section aria-labelledby="chunk-title">
        <div className="section-head">
          <h2 id="chunk-title">Loaded scripts</h2>
          <button type="button" className="btn btn-quiet" onClick={() => setChunks(readChunks())}>
            Refresh
          </button>
        </div>
        <p className="panel-note">Source is read from the browser resource timing: cache means no bytes crossed the network.</p>
        {chunks.length === 0 ? (
          <p className="notice">No script entries yet. Dev server modules and some frames do not report timing.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Source</th>
                  <th scope="col" className="num">
                    Bytes
                  </th>
                </tr>
              </thead>
              <tbody>
                {chunks.map((chunk) => (
                  <tr key={chunk.name}>
                    <td>{chunk.name}</td>
                    <td>{chunk.source}</td>
                    <td className="num">{chunk.bytes.toLocaleString("en-US")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
