import type { OrderSort } from "@poc/shared/browser";
import { useState } from "react";
import { OrdersTable } from "../components/OrdersTable";
import { TABLE_PAGE_SIZE } from "../data/api";

function nextSort(current: OrderSort | undefined, field: "date" | "amount"): OrderSort {
  return current === `-${field}` ? field : (`-${field}` as OrderSort);
}

export default function Orders() {
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<OrderSort | undefined>("-date");
  return (
    <div className="page">
      <h1>Orders</h1>
      <OrdersTable
        page={page}
        pageSize={TABLE_PAGE_SIZE}
        sort={sort}
        onPage={setPage}
        onSort={(field) => {
          setSort(nextSort(sort, field));
          setPage(1);
        }}
      />
    </div>
  );
}
