import type { Filters } from "@poc/shared/browser";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export const FILTER_KEYS = ["region", "category", "status", "date_from", "date_to"] as const;

/** Drops empty values so the same filter set always serializes the same way. */
export function cleanFilters(filters: Filters): Filters {
  const out: Filters = {};
  for (const key of FILTER_KEYS) {
    const value = filters[key];
    if (value) Object.assign(out, { [key]: value });
  }
  return out;
}

interface ViewState {
  viewId: string | undefined;
  /** Form values the user is editing. */
  draft: Filters;
  /** Filters that drive every query. */
  applied: Filters;
  setDraft(next: Filters): void;
  /** Make `next` (or the current draft) the applied filter set. */
  applyFilters(next?: Filters): Filters;
}

const ViewContext = createContext<ViewState | null>(null);

export function ViewProvider(props: { viewId?: string | undefined; filters: Filters; children: ReactNode }) {
  const [draft, setDraft] = useState<Filters>(() => cleanFilters(props.filters));
  const [applied, setApplied] = useState<Filters>(() => cleanFilters(props.filters));

  const applyFilters = useCallback(
    (next?: Filters) => {
      const target = cleanFilters(next ?? draft);
      setDraft(target);
      setApplied(target);
      return target;
    },
    [draft],
  );

  const value = useMemo<ViewState>(
    () => ({ viewId: props.viewId, draft, applied, setDraft, applyFilters }),
    [props.viewId, draft, applied, applyFilters],
  );
  return <ViewContext value={value}>{props.children}</ViewContext>;
}

export function useView(): ViewState {
  const view = useContext(ViewContext);
  if (!view) throw new Error("useView needs a ViewProvider");
  return view;
}
