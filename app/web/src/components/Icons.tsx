import type { ReactNode } from "react";

const PATHS = {
  ask: "M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3h0A1.5 1.5 0 0 1 4 11.5z",
  save: "M5 4h8l2 2v10H5zM7.5 4v4h4.5V4M7.5 16v-4.5h5V16",
  calc: "M5 4.5h10v11H5zM7.5 7h5M7.5 10h1M11.5 10h1M7.5 12.5h1M11.5 12.5h1",
  upload: "M10 13V4.5M6.5 8L10 4.5 13.5 8M4.5 13.5v2h11v-2",
  check: "M5 10.5l3.2 3.2L15 6.5",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon(props: { name: IconName }): ReactNode {
  return (
    <svg className="icon" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[props.name]} />
    </svg>
  );
}
