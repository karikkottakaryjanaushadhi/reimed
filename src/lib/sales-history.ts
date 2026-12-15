import { Prisma, type Sale } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { salesFilterAndSql, type SalesFilterParams } from "@/lib/sales-filter-options";

const sortColumns = {
  createdAt: Prisma.sql`b."createdAt"`,
  billNo: Prisma.sql`b."billNo"`,
  customerName: Prisma.sql`b."customerName"`,
  doctorName: Prisma.sql`b."doctorName"`,
  createdBy: Prisma.sql`b.cashier`,
  total: Prisma.sql`b.total`,
};

type HistoryRow = Pick<Sale,
  "id" | "billNo" | "createdAt" | "customerName" | "doctorName" | "total" | "subtotal" | "discount" | "paid"
> & {
  cashier: string;
  credit: Prisma.Decimal;
  billCount: number;
  gross: Prisma.Decimal;
  subtotalSum: Prisma.Decimal;
  discountSum: Prisma.Decimal;
  taxSum: Prisma.Decimal;
  creditSum: Prisma.Decimal;
};

export function loadSalesHistory(
  filters: SalesFilterParams,
  sort: keyof typeof sortColumns,
  dir: "asc" | "desc",
  page: number,
  size: number,
) {
  const direction = dir === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const offset = Math.min(Number.MAX_SAFE_INTEGER, (page - 1) * size);
  // Aggregate credits before summing bills so multiple returns never multiply a sale.
  // Clamp out-of-range pages using the same snapshot, including after a filter change.
  return prisma.$queryRaw<HistoryRow[]>`
    WITH bills AS (
      SELECT s.id, s."billNo", s."createdAt", s."customerName", s."doctorName",
             s.total, s.subtotal, s.discount, s.tax, s.paid, u.name AS cashier,
             COALESCE(c.credit, 0) AS credit
      FROM "Sale" s
      JOIN "User" u ON u.id = s."createdById"
      LEFT JOIN (
        SELECT "saleId", SUM(total) AS credit FROM "SaleReturn"
        WHERE "storeId" = ${filters.storeId} GROUP BY "saleId"
      ) c ON c."saleId" = s.id
      WHERE ${salesFilterAndSql(filters)}
    ), summary AS (
      SELECT COUNT(*)::int AS "billCount", SUM(total) AS gross, SUM(subtotal) AS "subtotalSum",
             SUM(discount) AS "discountSum", SUM(tax) AS "taxSum", SUM(credit) AS "creditSum"
      FROM bills
    )
    SELECT b.*, summary.* FROM bills b CROSS JOIN summary
    ORDER BY ${sortColumns[sort]} ${direction}, b.id
    LIMIT ${size}
    OFFSET (SELECT LEAST(${offset}, (("billCount" - 1) / ${size}) * ${size}) FROM summary)
  `;
}
