import type { Order, Product } from "@poc/shared";
import { buildProducts, generateOrders, ORDER_COUNT, SEED } from "./seed";

export { applyAction, getLastAction } from "./actions";
export type { LastAction } from "./actions";
export { computeStats, filterOrders, paginate, sortOrders } from "./query";
export { mulberry32 } from "./rng";
export { buildProducts, generateOrders, ORDER_COUNT, SEED, WINDOW_DAYS } from "./seed";

export interface Dataset {
  products: Product[];
  orders: Order[];
}

export function createDataset(todayMs: number = Date.now()): Dataset {
  const products = buildProducts();
  return { products, orders: generateOrders(products, SEED, ORDER_COUNT, todayMs) };
}
