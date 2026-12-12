import { ActionBar } from "../components/ActionBar";
import { CalcPanel } from "../components/CalcPanel";
import { KpiCards } from "../components/KpiCards";
import { OrdersTable } from "../components/OrdersTable";
import { PREVIEW_PAGE_SIZE } from "../data/api";

export default function Dashboard() {
  return (
    <div className="page">
      <ActionBar />
      <KpiCards />
      <div className="split">
        <section aria-labelledby="recent-title">
          <h2 id="recent-title">Latest orders</h2>
          <OrdersTable page={1} pageSize={PREVIEW_PAGE_SIZE} />
        </section>
        <CalcPanel />
      </div>
    </div>
  );
}
