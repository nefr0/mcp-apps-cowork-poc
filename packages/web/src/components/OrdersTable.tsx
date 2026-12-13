import type { OrderSort } from "@poc/shared/browser";
import { useView } from "../context/view";
import { useOrders } from "../data/api";
import { formatInteger, formatMoney } from "../data/format";

interface Props {
  page: number;
  pageSize: number;
  sort?: OrderSort | undefined;
  onSort?: ((field: "date" | "amount") => void) | undefined;
  onPage?: ((page: number) => void) | undefined;
}

function sortMark(sort: OrderSort | undefined, field: "date" | "amount"): "ascending" | "descending" | "none" {
  if (sort === field) return "ascending";
  return sort === `-${field}` ? "descending" : "none";
}

function SortHead(props: { field: "date" | "amount"; label: string; sort?: OrderSort | undefined; onSort?: Props["onSort"] }) {
  const mark = sortMark(props.sort, props.field);
  const arrow = mark === "ascending" ? " ↑" : mark === "descending" ? " ↓" : "";
  return (
    <th scope="col" aria-sort={mark} className={props.field === "amount" ? "num" : undefined}>
      {props.onSort ? (
        <button type="button" className="th-button" onClick={() => props.onSort?.(props.field)}>
          {props.label}
          {arrow}
        </button>
      ) : (
        props.label
      )}
    </th>
  );
}

function Pager(props: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  const last = Math.max(1, Math.ceil(props.total / props.pageSize));
  return (
    <nav className="pager" aria-label="Pages">
      <span>
        Page {props.page} of {formatInteger(last)} · {formatInteger(props.total)} orders
      </span>
      <button type="button" className="btn btn-quiet" disabled={props.page <= 1} onClick={() => props.onPage(props.page - 1)}>
        Previous
      </button>
      <button type="button" className="btn btn-quiet" disabled={props.page >= last} onClick={() => props.onPage(props.page + 1)}>
        Next
      </button>
    </nav>
  );
}

export function OrdersTable(props: Props) {
  const { applied } = useView();
  const orders = useOrders(applied, { page: props.page, pageSize: props.pageSize, sort: props.sort });

  if (orders.isError) return <p className="notice notice-error">Could not load orders.</p>;
  if (!orders.data) return <p className="notice">Loading orders…</p>;
  const { rows, total } = orders.data;
  if (rows.length === 0) return <p className="notice">No orders match these filters. Reset the filters to see everything.</p>;
  return (
    <div className="table-wrap" aria-busy={orders.isFetching}>
      <table>
        <thead>
          <tr>
            <th scope="col">Order</th>
            <SortHead field="date" label="Date" sort={props.sort} onSort={props.onSort} />
            <th scope="col">Customer</th>
            <th scope="col">Region</th>
            <th scope="col">Category</th>
            <th scope="col">Status</th>
            <SortHead field="amount" label="Amount" sort={props.sort} onSort={props.onSort} />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.id}</td>
              <td>{row.date}</td>
              <td>{row.customer}</td>
              <td>{row.region}</td>
              <td>{row.category}</td>
              <td>
                <span className={`status status-${row.status}`}>{row.status}</span>
              </td>
              <td className="num">{formatMoney(row.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {props.onPage ? <Pager page={props.page} pageSize={props.pageSize} total={total} onPage={props.onPage} /> : null}
    </div>
  );
}
