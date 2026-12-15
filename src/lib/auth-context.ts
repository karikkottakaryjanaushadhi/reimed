import { cache } from "react";
import { cookies } from "next/headers";
import { prisma } from "./prisma";
import { SESSION_COOKIE, STORE_COOKIE } from "./constants";
import { verifySessionToken } from "./session";

type AuthUser = {
  id: string;
  email: string;
  name: string;
};

type AuthMembership = {
  storeId: string;
  role: string;
  store: {
    id: string;
    name: string;
    billShopName: string | null;
    phone: string | null;
    address: string | null;
    gstin: string | null;
    email: string | null;
  };
};

export type AuthContext = {
  user: AuthUser;
  memberships: AuthMembership[];
  activeStoreId: string;
  membership: AuthMembership;
};

export const getAuthContext = cache(async (): Promise<AuthContext | null> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  let userId: string;
  try {
    const sub = await verifySessionToken(token);
    if (!sub) return null;
    userId = sub;
  } catch {
    return null;
  }

  // Recheck active status and all store permissions in one database round trip.
  type MembershipRow = AuthUser & Pick<AuthMembership, "storeId" | "role" | "store">;
  const rows = await prisma.$queryRaw<MembershipRow[]>`
    SELECT u.id, u.email, u.name, m."storeId", m.role,
      json_build_object(
        'id', s.id, 'name', s.name, 'billShopName', s."billShopName",
        'phone', s.phone, 'address', s.address, 'gstin', s.gstin, 'email', s.email
      ) AS store
    FROM "User" u
    JOIN "StoreUser" m ON m."userId" = u.id
    JOIN "Store" s ON s.id = m."storeId"
    WHERE u.id = ${userId} AND u.active
    ORDER BY m."createdAt", m.id
  `;
  const user = rows[0];
  if (!user) return null;
  const memberships = rows.map(({ storeId, role, store }) => ({ storeId, role, store }));

  const cookieStore = jar.get(STORE_COOKIE)?.value;
  const activeStoreId =
    cookieStore && memberships.some((m) => m.storeId === cookieStore)
      ? cookieStore
      : memberships[0]!.storeId;

  const membership = memberships.find((m) => m.storeId === activeStoreId);
  if (!membership) return null;

  return {
    user: { id: user.id, email: user.email, name: user.name },
    memberships,
    activeStoreId,
    membership,
  };
});

export function isManager(ctx: AuthContext) {
  return ctx.membership.role === "MANAGER";
}

export function isMemberOfStore(ctx: AuthContext, storeId: string) {
  return ctx.memberships.some((m) => m.storeId === storeId);
}

export function membershipForStore(ctx: AuthContext, storeId: string) {
  return ctx.memberships.find((m) => m.storeId === storeId) ?? null;
}

export function isManagerOfStore(ctx: AuthContext, storeId: string) {
  const m = membershipForStore(ctx, storeId);
  return m?.role === "MANAGER";
}
