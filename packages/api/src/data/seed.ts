import type { Category, Order, OrderStatus, Product, Region } from "@poc/shared";
import { mulberry32, pick } from "./rng";

export const SEED = 20260101;
export const ORDER_COUNT = 5000;
export const WINDOW_DAYS = 365;
const DAY_MS = 86_400_000;

const REGIONS: readonly Region[] = ["na", "emea", "apac", "latam"];
const STATUS_WEIGHTS: readonly (readonly [OrderStatus, number])[] = [
  ["paid", 0.72],
  ["pending", 0.14],
  ["refunded", 0.08],
  ["cancelled", 0.06],
];
const CUSTOMERS = [
  "Acme Corp", "Globex", "Initech", "Umbrella", "Hooli", "Stark Industries", "Wayne Enterprises",
  "Wonka", "Soylent", "Cyberdyne", "Tyrell", "Vandelay", "Pied Piper", "Massive Dynamic",
  "Oscorp", "Aperture", "Gringotts", "Dunder Mifflin", "Sterling Cooper", "Bluth Company",
] as const;

const CATALOG: Record<Category, readonly (readonly [string, number])[]> = {
  hardware: [
    ["Edge Router", 420], ["Rack Server", 3200], ["Smart Sensor", 85], ["Storage Array", 5400],
    ["Access Point", 240], ["Workstation", 1900], ["Network Switch", 780], ["Badge Reader", 130],
    ["UPS Unit", 650], ["Thin Client", 310],
  ],
  software: [
    ["Analytics Suite", 1200], ["Backup Manager", 450], ["Identity Gateway", 900], ["Monitor Pro", 380],
    ["Workflow Studio", 1500], ["Data Connector", 220], ["Security Scanner", 760], ["Report Builder", 340],
    ["API Manager", 1100], ["Mobile SDK", 600],
  ],
  services: [
    ["Onboarding Package", 2500], ["Architecture Review", 4800], ["Migration Sprint", 7200],
    ["Training Day", 1600], ["Managed Cloud", 3900], ["Security Audit", 5200], ["Custom Integration", 6400],
    ["Performance Tuning", 2100], ["Compliance Prep", 3500], ["Workshop", 1300],
  ],
  support: [
    ["Basic Support", 150], ["Premium Support", 480], ["24x7 Support", 1250], ["Extended Warranty", 320],
    ["Priority Queue", 210], ["Dedicated Engineer", 2800], ["Quarterly Check-in", 400], ["Hotfix Pack", 180],
    ["Remote Assist", 120], ["Success Plan", 950],
  ],
};

export function buildProducts(): Product[] {
  const products: Product[] = [];
  for (const [category, items] of Object.entries(CATALOG) as [Category, (typeof CATALOG)[Category]][]) {
    items.forEach(([name, price], index) => {
      products.push({ id: `P-${category.slice(0, 3).toUpperCase()}-${String(index + 1).padStart(2, "0")}`, name, category, price });
    });
  }
  return products;
}

function pickStatus(rand: () => number): OrderStatus {
  let roll = rand();
  for (const [status, weight] of STATUS_WEIGHTS) {
    roll -= weight;
    if (roll < 0) return status;
  }
  return "paid";
}

function isoDay(todayMs: number, daysAgo: number): string {
  return new Date(todayMs - daysAgo * DAY_MS).toISOString().slice(0, 10);
}

/** Pure for a given (seed, count, todayMs); orders are in ascending date order with sequential ids. */
export function generateOrders(products: readonly Product[], seed: number, count: number, todayMs: number): Order[] {
  const rand = mulberry32(seed);
  const midnight = Math.floor(todayMs / DAY_MS) * DAY_MS;
  const offsets = Array.from({ length: count }, () => Math.floor(rand() * WINDOW_DAYS)).sort((older, newer) => newer - older);
  return offsets.map((daysAgo, index) => {
    const product = pick(rand, products);
    const quantity = 1 + Math.floor(rand() * rand() * 10);
    return {
      id: `ORD-${String(index + 1).padStart(5, "0")}`,
      date: isoDay(midnight, daysAgo),
      region: pick(rand, REGIONS),
      category: product.category,
      status: pickStatus(rand),
      product_id: product.id,
      customer: pick(rand, CUSTOMERS),
      quantity,
      amount: Math.round(product.price * quantity * 100) / 100,
    };
  });
}
