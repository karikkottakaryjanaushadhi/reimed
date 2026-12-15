import type { InventoryLot, Sale, SaleLine, SaleReturn } from "@prisma/client";
import { requestTiming } from "@/lib/request-timing";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { format } from "date-fns";
import { formatAppDateTime } from "@/lib/app-timezone";
import { DotmatrixPrintButton } from "@/components/DotmatrixPrintButton";
import { getAuthContext } from "@/lib/auth-context";
import { canEditSale } from "@/lib/sale-editable";
import { saleBillRoundOff, salePayableFromLineAmounts } from "@/lib/bill-round";
import { netSaleTotal } from "@/lib/sale-return-aggregates";
import { saleLinePackSize } from "@/lib/inventory-lot-pack-size";
import { inventoryLotMarginPercent } from "@/lib/inventory-lot-margin";
import { saleDiscountFromMrpRate } from "@/lib/inventory-lot-pricing";
import { saleLineGstPerPack, saleLinePackRateFromGross } from "@/lib/sale-line";
import { prisma } from "@/lib/prisma";
import {
  SaleBillLinesMobile,
  SaleBillLinesTable,
  type SaleBillLineView,
} from "../sale-bill-view-lines";
import { SalePaidSwitch } from "../sale-paid-switch";

export default async function SaleBillViewPage({ params }: { params: Promise<{ id: string }> }) {
  const timing = requestTiming("sales.bill");
  const ctx = await getAuthContext();
  timing.mark("auth");
  if (!ctx) redirect("/login");

  const { id } = await params;
  const storeId = ctx.activeStoreId;
  type BillLine = Pick<SaleLine,
    "id" | "amount" | "discountAmount" | "discountPct" | "rate" | "qty" | "gstPct" | "packSize"
  > & Pick<InventoryLot, "batchNo" | "costPrice" | "expiryDate"> & {
    name: string;
    sku: string;
    unit: string;
    productPack: number;
    returnedQty: number;
  };
  const [[sale], lines, returnRows] = await Promise.all([
    prisma.$queryRaw<Array<Sale & { cashier: string }>>`
      SELECT s.*, u.name AS cashier FROM "Sale" s
      JOIN "User" u ON u.id = s."createdById"
      WHERE s.id = ${id} AND s."storeId" = ${storeId}
    `,
    prisma.$queryRaw<BillLine[]>`
      SELECT sl.id, sl.amount, sl."discountAmount", sl."discountPct", sl.rate, sl.qty,
             sl."gstPct", sl."packSize", p.name, p.sku, p.unit, p."packSize" AS "productPack",
             l."batchNo", l."costPrice", l."expiryDate",
             COALESCE((
               SELECT SUM(rl.qty) FROM "SaleReturnLine" rl
               JOIN "SaleReturn" r ON r.id = rl."saleReturnId"
               WHERE rl."saleLineId" = sl.id AND r."saleId" = s.id AND r."storeId" = s."storeId"
             ), 0)::int AS "returnedQty"
      FROM "Sale" s
      JOIN "SaleLine" sl ON sl."saleId" = s.id
      JOIN "Product" p ON p.id = sl."productId"
      JOIN "InventoryLot" l ON l.id = sl."lotId"
      WHERE s.id = ${id} AND s."storeId" = ${storeId}
      ORDER BY sl.id
    `,
    // Window totals include older credits beyond the 20 displayed returns.
    prisma.$queryRaw<Array<Pick<SaleReturn, "id" | "createdAt" | "total" | "note"> & {
      cashier: string;
      credit: SaleReturn["total"];
      count: number;
    }>>`
      SELECT r.id, r."createdAt", r.total, r.note, u.name AS cashier,
        SUM(r.total) OVER () AS credit, (COUNT(*) OVER ())::int AS count
      FROM "SaleReturn" r JOIN "User" u ON u.id = r."createdById"
      WHERE r."saleId" = ${id} AND r."storeId" = ${storeId}
      ORDER BY r."createdAt" DESC, r.id DESC LIMIT 20
    `,
  ]);
  timing.mark("bill");
  timing.finish();
  if (!sale) notFound();

  const returnCreditSum = Number(returnRows[0]?.credit ?? 0);
  const returnCountAll = returnRows[0]?.count ?? 0;
  const billGross = Number(sale.total);
  const billPayable = salePayableFromLineAmounts(
    lines.map((l) => ({ amount: Number(l.amount), discountAmount: Number(l.discountAmount) })),
  );
  const billRoundOff = saleBillRoundOff(billPayable, billGross);
  const netAfterReturns = netSaleTotal(billGross, returnCreditSum);
  const cashReceived =
    sale.cashReceived != null ? Number(sale.cashReceived) : null;
  const cashBalance =
    cashReceived != null ? Math.round((cashReceived - billGross) * 100) / 100 : null;
  const editable = canEditSale({ createdAt: sale.createdAt, returnCount: returnCountAll });

  const lineViews: SaleBillLineView[] = lines.map((line) => {
    const returnedQty = line.returnedQty;
    const gross = Number(line.amount);
    const discPct = Number(line.discountPct);
    const disc = Number(line.discountAmount);
    const lineIncl = Math.round((gross - disc) * 100) / 100;
    const packSize = saleLinePackSize({ packSize: line.packSize, product: { packSize: line.productPack } });
    const rate = Number(line.rate);
    const mrp = saleLinePackRateFromGross(line.qty, gross, packSize);
    const gstPct = Number(line.gstPct);
    const mrgPct =
      inventoryLotMarginPercent(Number(line.costPrice), mrp, rate, packSize, gstPct) ?? 0;
    return {
      id: line.id,
      productName: line.name,
      productSku: line.sku,
      productUnit: line.unit,
      packSize,
      batchNo: line.batchNo,
      expiryLabel: format(line.expiryDate, "MM/yyyy"),
      qty: line.qty,
      rate,
      mrp,
      discPct,
      disc: saleDiscountFromMrpRate(mrp, rate).rs,
      mrgPct,
      gst: saleLineGstPerPack(rate, gstPct),
      lineIncl,
      returnedQty,
    };
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/dashboard/sales" className="text-sm font-medium text-brand-blue-light hover:underline">
            ← Sales history
          </Link>
          <h1 className="mt-2 text-xl font-semibold text-zinc-900 dark:text-zinc-50">
            Bill #{sale.billNo}
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            {formatAppDateTime(sale.createdAt)} · {sale.cashier} · {sale.paymentMode}
            {!sale.paid ? (
              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                Unpaid
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SalePaidSwitch saleId={sale.id} initialPaid={sale.paid} />
          <DotmatrixPrintButton saleId={sale.id} />
          {editable ? (
            <Link
              href={`/dashboard/sales/${sale.id}/edit`}
              className="text-sm font-medium text-brand-blue-light hover:underline"
            >
              Edit bill
            </Link>
          ) : null}
          <Link
            href={`/dashboard/sales/${sale.id}/return`}
            className="text-sm font-medium text-brand-blue-light hover:underline"
          >
            Return stock
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900/40">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Store</h2>
          <p className="mt-2 font-medium text-zinc-900 dark:text-zinc-100">{ctx.membership.store.name}</p>
          {ctx.membership.store.address ? <p className="mt-1 text-zinc-600 dark:text-zinc-400">{ctx.membership.store.address}</p> : null}
          {ctx.membership.store.phone ? <p className="mt-1 text-zinc-600 dark:text-zinc-400">Ph: {ctx.membership.store.phone}</p> : null}
          {ctx.membership.store.gstin ? <p className="mt-1 text-zinc-600 dark:text-zinc-400">GSTIN: {ctx.membership.store.gstin}</p> : null}
        </section>
        <section className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900/40">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Patient / bill</h2>
          <dl className="mt-2 space-y-1 text-zinc-800 dark:text-zinc-200">
            <div>
              <dt className="inline text-zinc-500">Customer</dt>
              <dd className="inline font-medium"> — {sale.customerName ?? "—"}</dd>
            </div>
            {sale.customerPhone ? (
              <div>
                <dt className="inline text-zinc-500">Phone</dt>
                <dd className="inline"> — {sale.customerPhone}</dd>
              </div>
            ) : null}
            <div>
              <dt className="inline text-zinc-500">Doctor</dt>
              <dd className="inline"> — {sale.doctorName ?? "—"}</dd>
            </div>
          </dl>
        </section>
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <SaleBillLinesMobile lines={lineViews} />
        <SaleBillLinesTable lines={lineViews} />
      </div>

      <div className="grid grid-cols-2 gap-4 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4 text-sm sm:flex sm:flex-wrap sm:justify-end sm:gap-8 dark:border-zinc-800 dark:bg-zinc-900/40 [&>div]:text-left sm:[&>div]:text-right">
        <div>
          <p className="text-zinc-500">Subtotal (MRP lines)</p>
          <p className="mt-1 font-medium tabular-nums text-zinc-900 dark:text-zinc-100">₹{Number(sale.subtotal).toFixed(2)}</p>
        </div>
        <div>
          <p className="text-zinc-500">Discount</p>
          <p className="mt-1 font-medium tabular-nums text-zinc-900 dark:text-zinc-100">₹{Number(sale.discount).toFixed(2)}</p>
        </div>
        <div>
          <p className="text-zinc-500">Tax (GST in bill)</p>
          <p className="mt-1 font-medium tabular-nums text-zinc-900 dark:text-zinc-100">₹{Number(sale.tax).toFixed(2)}</p>
        </div>
        {billRoundOff !== 0 ? (
          <div>
            <p className="text-zinc-500">Round off</p>
            <p className="mt-1 font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
              {billRoundOff > 0 ? "+" : ""}₹{billRoundOff.toFixed(2)}
            </p>
          </div>
        ) : null}
        <div>
          <p className="text-zinc-500">Bill total (original)</p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">₹{billGross.toFixed(2)}</p>
        </div>
        {cashReceived != null ? (
          <>
            <div>
              <p className="text-zinc-500">Cash received</p>
              <p className="mt-1 font-medium tabular-nums text-zinc-900 dark:text-zinc-100">₹{cashReceived.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Balance</p>
              <p
                className={`mt-1 font-medium tabular-nums ${
                  cashBalance != null && cashBalance < 0
                    ? "text-amber-800 dark:text-amber-200"
                    : "text-zinc-900 dark:text-zinc-100"
                }`}
              >
                ₹{(cashBalance ?? 0).toFixed(2)}
              </p>
            </div>
          </>
        ) : null}
        {returnCreditSum > 0 ? (
          <>
            <div>
              <p className="text-zinc-500">Return credits</p>
              <p className="mt-1 font-medium tabular-nums text-amber-800 dark:text-amber-200">−₹{returnCreditSum.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Net after returns</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">₹{netAfterReturns.toFixed(2)}</p>
            </div>
          </>
        ) : null}
      </div>

      {returnRows.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Returns on this bill</h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Total credit issued: <span className="font-medium text-zinc-900 dark:text-zinc-100">₹{returnCreditSum.toFixed(2)}</span>{" "}
            across {returnCountAll} return{returnCountAll === 1 ? "" : "s"}
            {returnRows.length < returnCountAll ? ` (showing latest ${returnRows.length})` : ""}.
          </p>
          <ul className="space-y-2 text-sm">
            {returnRows.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
              >
                <span className="text-zinc-600 dark:text-zinc-400">
                  {formatAppDateTime(r.createdAt)} · {r.cashier}
                  {r.note ? <span className="block text-xs text-zinc-500">Note: {r.note}</span> : null}
                </span>
                <span className="font-medium tabular-nums text-zinc-900 dark:text-zinc-100">₹{Number(r.total).toFixed(2)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
