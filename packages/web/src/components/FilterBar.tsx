import { Category, OrderStatus, Region, type Filters } from "@poc/shared/browser";
import type { ChangeEvent, FormEvent } from "react";
import { useTransport } from "../context/transport";
import { cleanFilters, useView } from "../context/view";
import { summarizeAction } from "../data/actions";

interface SelectProps {
  label: string;
  name: "region" | "category" | "status";
  options: readonly string[];
  value: string | undefined;
  onChange(name: string, value: string): void;
}

function FilterSelect(props: SelectProps) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select name={props.name} value={props.value ?? ""} onChange={(event) => props.onChange(props.name, event.target.value)}>
        <option value="">All</option>
        {props.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

function DateField(props: { label: string; name: "date_from" | "date_to"; value: string | undefined; onChange(name: string, value: string): void }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <input type="date" name={props.name} value={props.value ?? ""} onChange={(event: ChangeEvent<HTMLInputElement>) => props.onChange(props.name, event.target.value)} />
    </label>
  );
}

export function FilterBar() {
  const view = useView();
  const transport = useTransport();

  function change(name: string, value: string) {
    const next = { ...view.draft, [name]: value || undefined } as Filters;
    view.setDraft(next);
    transport.emit({ kind: "action", summary: summarizeAction("filters_draft", { draft: cleanFilters(next) }) });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = view.applyFilters();
    transport.emit({ kind: "action", summary: summarizeAction("filters_applied", { filters: next, draft: next }) });
  }

  function reset() {
    const next = view.applyFilters({});
    transport.emit({ kind: "action", summary: summarizeAction("filters_reset", { filters: next, draft: next }) });
  }

  return (
    <form className="filter-bar" onSubmit={submit} aria-label="Filters">
      <FilterSelect label="Region" name="region" options={Region.options} value={view.draft.region} onChange={change} />
      <FilterSelect label="Category" name="category" options={Category.options} value={view.draft.category} onChange={change} />
      <FilterSelect label="Status" name="status" options={OrderStatus.options} value={view.draft.status} onChange={change} />
      <DateField label="From" name="date_from" value={view.draft.date_from} onChange={change} />
      <DateField label="To" name="date_to" value={view.draft.date_to} onChange={change} />
      <div className="filter-actions">
        <button type="submit" className="btn btn-primary">
          Apply
        </button>
        <button type="button" className="btn btn-quiet" onClick={reset}>
          Reset
        </button>
      </div>
    </form>
  );
}
