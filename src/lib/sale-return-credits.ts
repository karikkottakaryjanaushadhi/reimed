import { prisma } from "@/lib/prisma";

/** Sum of `SaleReturn.total` (GST-inclusive credits) per sale id. Missing ids imply zero. */
export async function returnCreditsBySaleIds(
  storeId: string,
  saleIds: string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (saleIds.length === 0) return map;
  const rows = await prisma.saleReturn.groupBy({
    by: ["saleId"],
    where: { storeId, saleId: { in: saleIds } },
    _sum: { total: true },
  });
  for (const row of rows) {
    map.set(row.saleId, Number(row._sum.total ?? 0));
  }
  return map;
}
