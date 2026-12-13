import { useState } from "react";
import { useTransport } from "../context/transport";
import { useView } from "../context/view";
import { saveSnapshot, serverRecalc, summarizeAction } from "../data/actions";
import { useStats } from "../data/api";
import { describeFilters, formatInteger, formatMoney } from "../data/format";
import { Icon } from "./Icons";
import { UploadButton } from "./UploadButton";

const RESULT_LIMIT = 1800;

function formatResult(result: unknown): string {
  const text = JSON.stringify(result, null, 2) ?? String(result);
  return text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}…` : text;
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Tool call failed");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function ActionBar() {
  const transport = useTransport();
  const { applied } = useView();
  const totals = useStats(applied, "revenue");
  const [label, setLabel] = useState("");
  const [result, setResult] = useState<{ title: string; body: string } | null>(null);
  const { busy, error, run } = useBusy();
  const standalone = transport.mode === "standalone";

  function ask() {
    const kpi = totals.data ? `revenue ${formatMoney(totals.data.total)} across ${formatInteger(totals.data.count)} orders` : "totals still loading";
    transport.prompt(`Look at the sales view I have open. Filters: ${describeFilters(applied)}. Figures: ${kpi}. What stands out?`);
    transport.emit({ kind: "action", summary: summarizeAction("ask_claude", { filters: applied }) });
  }

  function save() {
    void run(async () => {
      const { name, saved } = await saveSnapshot(transport, label);
      setResult({ title: `Snapshot "${name}"`, body: formatResult(saved) });
    });
  }

  function recalc() {
    void run(async () => {
      const calculated = await serverRecalc(transport, applied);
      setResult({ title: "Server recalculation", body: formatResult(calculated) });
    });
  }

  return (
    <section className="actions" aria-label="Claude actions">
      <div className="actions-row">
        <button type="button" className="btn btn-primary" disabled={standalone} onClick={ask}>
          <Icon name="ask" />
          Ask Claude about this view
        </button>
        <label className="field field-inline">
          <span>Snapshot label</span>
          <input type="text" value={label} maxLength={100} placeholder="optional" onChange={(event) => setLabel(event.target.value)} />
        </label>
        <button type="button" className="btn btn-secondary" disabled={standalone || busy} onClick={save}>
          <Icon name="save" />
          Save snapshot
        </button>
        <button type="button" className="btn btn-secondary" disabled={standalone || busy} onClick={recalc}>
          <Icon name="calc" />
          Server recalculation
        </button>
      </div>
      <UploadButton />
      {standalone ? <p className="panel-note">These three talk to Claude, so they work only when this page is open inside Claude.</p> : null}
      {error ? <p className="notice notice-error">{error}</p> : null}
      {result ? (
        <div className="result" role="status">
          <h3>{result.title}</h3>
          <pre>{result.body}</pre>
        </div>
      ) : null}
    </section>
  );
}
