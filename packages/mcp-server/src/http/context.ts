import { AuthError } from "@poc/shared";

interface AuthCarrier {
  http?: { authInfo?: { extra?: Record<string, unknown> } };
}

/** User `sub` stamped by the HTTP auth middleware; tool handlers call this with their `ctx`. */
export function subFromContext(ctx: AuthCarrier): string {
  const sub = ctx.http?.authInfo?.extra?.sub;
  if (typeof sub !== "string" || sub === "") throw new AuthError("no authenticated user in request context");
  return sub;
}
