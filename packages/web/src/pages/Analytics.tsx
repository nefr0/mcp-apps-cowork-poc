import { RevenueByMonth, RevenueByRegion } from "../components/Charts";

export default function Analytics() {
  return (
    <div className="page">
      <h1>Analytics</h1>
      <div className="split split-even">
        <RevenueByMonth />
        <RevenueByRegion />
      </div>
    </div>
  );
}
