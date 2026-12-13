import { Suspense, useEffect, useRef } from "react";
import { NavLink, Outlet } from "react-router";
import { useTransport } from "../context/transport";
import { useView } from "../context/view";
import { isAuthFailure, PREVIEW_PAGE_SIZE, useMe, useOrders } from "../data/api";
import { CommandBridge } from "./CommandBridge";
import { FilterBar } from "./FilterBar";

const NAV = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/orders", label: "Orders", end: false },
  { to: "/analytics", label: "Analytics", end: false },
  { to: "/settings", label: "Settings", end: false },
] as const;

/** Tells the host the view is usable once /api/me and the first orders page both loaded. */
function useReadiness() {
  const transport = useTransport();
  const { applied } = useView();
  const me = useMe();
  const orders = useOrders(applied, { page: 1, pageSize: PREVIEW_PAGE_SIZE });
  const reported = useRef(false);
  const failure = me.error ?? orders.error;

  useEffect(() => {
    if (reported.current) return;
    if (me.isSuccess && orders.isSuccess) {
      reported.current = true;
      transport.ready("data_ready");
    } else if (failure) {
      reported.current = true;
      const reason = failure instanceof Error ? failure.message : "request failed";
      transport.failed(isAuthFailure(failure) ? "authed" : "data_ready", reason);
    }
  }, [me.isSuccess, orders.isSuccess, failure, transport]);

  return me;
}

function Header(props: { user: string | undefined }) {
  const transport = useTransport();
  return (
    <header className="app-header">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-name">Sales console</span>
        <span className={`mode mode-${transport.mode}`}>{transport.mode}</span>
      </div>
      <nav aria-label="Sections">
        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end}>
            {item.label}
          </NavLink>
        ))}
      </nav>
      <div className="user" aria-label="Signed in user">
        {props.user ?? "…"}
      </div>
    </header>
  );
}

export function Layout() {
  const me = useReadiness();
  return (
    <div className="app">
      <Header user={me.data?.name} />
      <main>
        <Suspense fallback={<p className="notice">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
      <CommandBridge />
    </div>
  );
}

export function FilterLayout() {
  return (
    <>
      <FilterBar />
      <Outlet />
    </>
  );
}
