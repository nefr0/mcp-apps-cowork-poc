import type { Transport, TransportInit } from "@poc/shared/browser";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, useState } from "react";
import { BrowserRouter, MemoryRouter, Route, Routes } from "react-router";
import { FilterLayout, Layout } from "./components/Layout";
import { TransportProvider } from "./context/transport";
import { ViewProvider } from "./context/view";
import { isAuthFailure } from "./data/api";
import AuthCallback from "./pages/AuthCallback";
import AuthLink from "./pages/AuthLink";
import "./styles.css";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Orders = lazy(() => import("./pages/Orders"));
const Analytics = lazy(() => import("./pages/Analytics"));
const Settings = lazy(() => import("./pages/Settings"));

const STALE_MS = 30_000;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_MS,
        refetchOnWindowFocus: false,
        retry: (count, error) => count < 2 && !isAuthFailure(error),
      },
    },
  });
}

export interface AppProps {
  transport: Transport;
  init: TransportInit;
  queryClient?: QueryClient;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/auth/link" element={<AuthLink />} />
      <Route element={<Layout />}>
        <Route element={<FilterLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="orders" element={<Orders />} />
          <Route path="analytics" element={<Analytics />} />
        </Route>
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Dashboard />} />
      </Route>
    </Routes>
  );
}

export function App(props: AppProps) {
  const [fallbackClient] = useState(createQueryClient);
  // Inline mode lives inside the shell page: it must not take over that page's address bar.
  const Router = props.transport.mode === "inline" ? MemoryRouter : BrowserRouter;
  return (
    <TransportProvider transport={props.transport}>
      <QueryClientProvider client={props.queryClient ?? fallbackClient}>
        <ViewProvider viewId={props.init.viewId} filters={props.init.filters}>
          <Router>
            <AppRoutes />
          </Router>
        </ViewProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
}
