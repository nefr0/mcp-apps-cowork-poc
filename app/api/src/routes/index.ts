import express from "express";
import {
  ApplyInput,
  type ApplyResult,
  type Me,
  type OrdersPage,
  OrdersQuery,
  type Product,
  type Stats,
  StatsQuery,
} from "@poc/shared";
import { z } from "zod";
import { applyAction, computeStats, createDataset, type Dataset, filterOrders, paginate, sortOrders } from "../data";
import "./types";

export type { AuthInfo } from "./types";

const USER_NAMES: Record<string, string> = { alice: "Alice", bob: "Bob" };

/** Query strings arrive as text: coerce the numeric paging fields before the C1 schema bounds apply. */
const OrdersQueryParams = OrdersQuery.extend({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

class BadRequest extends Error {
  constructor(readonly issues: { path: string; message: string }[]) {
    super("invalid_request");
  }
}

function parseOrThrow<Out>(schema: z.ZodType<Out>, input: unknown): Out {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new BadRequest(result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })));
}

type Handler<Body> = (req: express.Request) => Body;

function json<Body>(handler: Handler<Body>): express.RequestHandler {
  return (req, res, next) => {
    try {
      res.json(handler(req));
    } catch (error) {
      next(error);
    }
  };
}

function requireSub(req: express.Request): string {
  if (req.auth === undefined) throw new UnauthorizedError();
  return req.auth.sub;
}

class UnauthorizedError extends Error {}

const errorHandler: express.ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof BadRequest) {
    res.status(400).json({ error: "invalid_request", issues: error.issues });
  } else if (error instanceof UnauthorizedError) {
    res.status(401).json({ error: "unauthorized" });
  } else if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.parse.failed") {
    res.status(400).json({ error: "invalid_request", issues: [{ path: "", message: "malformed JSON body" }] });
  } else {
    next(error);
  }
};

/** Data API router; mount at /api. Expects req.auth to be set by upstream auth middleware. */
export function createDataRouter(dataset: Dataset = createDataset()): express.Router {
  const router = express.Router();
  router.use(express.json());

  router.get("/me", json((req): Me => {
    const sub = requireSub(req);
    return { sub, name: USER_NAMES[sub] ?? sub };
  }));

  router.get("/orders", json((req): OrdersPage => {
    requireSub(req);
    const query = parseOrThrow(OrdersQueryParams, req.query);
    const sorted = sortOrders(filterOrders(dataset.orders, query), query.sort);
    return {
      rows: paginate(sorted, query.page, query.page_size),
      page: query.page,
      page_size: query.page_size,
      total: sorted.length,
    };
  }));

  router.get("/stats", json((req): Stats => {
    requireSub(req);
    return computeStats(dataset.orders, parseOrThrow(StatsQuery, req.query));
  }));

  router.get("/products", json((req): Product[] => {
    requireSub(req);
    return dataset.products;
  }));

  router.post("/actions/apply", json((req): ApplyResult => {
    const sub = requireSub(req);
    return applyAction(dataset.orders, sub, parseOrThrow(ApplyInput, req.body));
  }));

  router.use(errorHandler);
  return router;
}
