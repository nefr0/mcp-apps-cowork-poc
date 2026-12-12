import { createHash, timingSafeEqual } from "node:crypto";
import type { Account } from "oidc-provider";

export interface DemoUser {
  id: string;
  name: string;
}

export const DEMO_USERS: readonly DemoUser[] = [
  { id: "alice", name: "Alice Analyst" },
  { id: "bob", name: "Bob Buyer" },
];

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function findDemoUser(id: string): DemoUser | undefined {
  const wanted = id.trim().toLowerCase();
  return DEMO_USERS.find((user) => user.id === wanted);
}

/** Returns the account id when username and password match, else undefined. */
export function authenticate(username: string, password: string, expected: string): string | undefined {
  const user = findDemoUser(username);
  const passwordOk = timingSafeEqual(digest(password), digest(expected));
  return user !== undefined && passwordOk ? user.id : undefined;
}

export async function findAccount(_ctx: unknown, id: string): Promise<Account | undefined> {
  const user = findDemoUser(id);
  if (user === undefined) return undefined;
  return {
    accountId: user.id,
    claims: async () => ({ sub: user.id, name: user.name }),
  };
}
