import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth-context";
import { searchPosStock } from "@/lib/inventory-stock-aggregate";
import { requestTiming } from "@/lib/request-timing";

export async function GET(req: Request) {
  const timing = requestTiming("pos.stock");
  const ctx = await getAuthContext();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  timing.mark("auth");
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const stock = await searchPosStock(ctx.activeStoreId, q);
  timing.mark("stock");
  return NextResponse.json({ stock }, {
    headers: { "Cache-Control": "private, no-store", "Server-Timing": timing.finish() },
  });
}
