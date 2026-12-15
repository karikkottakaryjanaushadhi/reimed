import { NextResponse } from "next/server";
import { requestTiming } from "@/lib/request-timing";
import { Prisma, type InventoryLot } from "@prisma/client";
import { z } from "zod";
import { getAuthContext, isManager } from "@/lib/auth-context";
import { lotPackSize } from "@/lib/inventory-lot-pack-size";
import { upsertInventoryLotStockFromPurchase, findInventoryLotByKey } from "@/lib/inventory-lot-upsert";
import { lotSalePricingFromPurchaseLine } from "@/lib/inventory-lot-pricing";
import { isInventoryLotExpired } from "@/lib/inventory-lot-expiry";
import { isProductGstSlab, snapProductGstPct } from "@/lib/product-gst-slabs";
import { prisma } from "@/lib/prisma";
import { differenceInCalendarDays, startOfDay } from "date-fns";

const createSchema = z.object({
  productId: z.string().min(1),
  batchNo: z.string().min(1).max(120),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  quantity: z.number().int().positive(),
  freeQty: z.number().int().nonnegative().optional(),
  pack: z.number().int().min(1).optional(),
  costPrice: z.number().nonnegative(),
  mrp: z.number().nonnegative(),
  salesDiscountPct: z.number().nonnegative().max(100).optional(),
  salesDiscountRs: z.number().nonnegative().optional(),
  gstPct: z
    .number()
    .refine((n) => isProductGstSlab(n), { message: "Invalid GST %" })
    .optional(),
  supplierId: z.string().min(1).optional(),
});

export async function GET(req: Request) {
  const timing = requestTiming("inventory.lots");
  const ctx = await getAuthContext();
  timing.mark("auth");
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const expiringWithinDays = Number(searchParams.get("expiringWithin") ?? "90");
  const productId = searchParams.get("productId")?.trim();
  const inStockOnly = searchParams.get("inStockOnly") === "1";
  if (!productId) return NextResponse.json({ lots: [] });
  const today = startOfDay(new Date());

  type LotRow = Pick<InventoryLot,
    "id" | "batchNo" | "expiryDate" | "quantity" | "costPrice" | "mrp" | "saleRate" |
    "salesDiscountPct" | "salesDiscountRs" | "packSize" | "productId"
  > & {
    productName: string;
    productPack: number;
    gstPct: Prisma.Decimal;
    rack: string | null;
    supplierName: string | null;
  };

  // Each lot has one product, at most one rack per store and an optional supplier.
  const lots = await prisma.$queryRaw<LotRow[]>`
    SELECT l.id, l."batchNo", l."expiryDate", l.quantity, l."costPrice", l.mrp,
           l."saleRate", l."salesDiscountPct", l."salesDiscountRs", l."packSize",
           l."productId", p.name AS "productName", p."packSize" AS "productPack",
           p."gstPct", r.code AS rack, s.name AS "supplierName"
    FROM "InventoryLot" l
    JOIN "Product" p ON p.id = l."productId"
    LEFT JOIN "ProductStoreRack" pr ON pr."storeId" = l."storeId" AND pr."productId" = p.id
    LEFT JOIN "Rack" r ON r.id = pr."rackId"
    LEFT JOIN "Supplier" s ON s.id = l."supplierId"
    WHERE l."storeId" = ${ctx.activeStoreId} AND l."productId" = ${productId}
      ${inStockOnly ? Prisma.sql`AND l.quantity > 0` : Prisma.empty}
    ORDER BY l."expiryDate", l."batchNo", l.id
  `;
  timing.mark("lots");

  const enriched = lots.map((lot) => {
    const daysToExpiry = differenceInCalendarDays(lot.expiryDate, today);
    return {
      id: lot.id,
      batchNo: lot.batchNo,
      expiryDate: lot.expiryDate.toISOString(),
      quantity: lot.quantity,
      costPrice: Number(lot.costPrice),
      mrp: Number(lot.mrp),
      saleRate: Number(lot.saleRate),
      salesDiscountPct: Number(lot.salesDiscountPct),
      salesDiscountRs: Number(lot.salesDiscountRs),
      supplierName: lot.supplierName,
      packSize: lotPackSize({ packSize: lot.packSize, product: { packSize: lot.productPack } }),
      product: {
        id: lot.productId,
        name: lot.productName,
        packSize: lot.productPack,
        gstPct: Number(lot.gstPct),
        rack: lot.rack,
      },
      daysToExpiry,
      expiringSoon: daysToExpiry >= 0 && daysToExpiry <= expiringWithinDays,
      expired: isInventoryLotExpired(lot.expiryDate),
    };
  });

  timing.mark("format");
  return NextResponse.json({ lots: enriched }, {
    headers: { "Server-Timing": timing.finish(), "Cache-Control": "private, no-store" },
  });
}

/** Manual stock entry (opening stock / adjustment without a purchase invoice). */
export async function POST(req: Request) {
  const ctx = await getAuthContext();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isManager(ctx)) return NextResponse.json({ error: "Managers only" }, { status: 403 });

  const json = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const storeId = ctx.activeStoreId;
  const d = parsed.data;

  const product = await prisma.product.findUnique({
    where: { id: d.productId },
    select: { id: true },
  });
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  if (d.supplierId) {
    const supplier = await prisma.supplier.findUnique({
      where: { id: d.supplierId },
      select: { id: true },
    });
    if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 400 });
  }

  const saleFields = lotSalePricingFromPurchaseLine({
    mrpPerPack: d.mrp,
    salesDiscountPct: d.salesDiscountPct ?? 0,
    salesDiscountRs: d.salesDiscountRs ?? 0,
  });
  const stockIn = d.quantity + (d.freeQty ?? 0);

  try {
    const lot = await prisma.$transaction(async (tx) => {
      const packSize = Math.max(1, d.pack ?? 1);
      await upsertInventoryLotStockFromPurchase(tx, {
        storeId,
        productId: d.productId,
        batchNo: d.batchNo,
        expiryDate: d.expiryDate,
        supplierId: d.supplierId ?? null,
        stockIn,
        packSize,
        pricing: {
          costPrice: new Prisma.Decimal(d.costPrice),
          mrp: new Prisma.Decimal(d.mrp),
          saleRate: new Prisma.Decimal(saleFields.saleRate),
          salesDiscountPct: new Prisma.Decimal(saleFields.salesDiscountPct),
          salesDiscountRs: new Prisma.Decimal(saleFields.salesDiscountRs),
        },
      });

      if (d.gstPct !== undefined) {
        await tx.product.update({
          where: { id: d.productId },
          data: { gstPct: snapProductGstPct(d.gstPct) },
        });
      }

      const lot = await findInventoryLotByKey(tx, {
        storeId,
        productId: d.productId,
        batchNo: d.batchNo,
        expiryDate: d.expiryDate,
      });
      if (!lot) throw new Error("lot_missing");

      return lot;
    });

    return NextResponse.json({
      lot: {
        id: lot.id,
        quantity: lot.quantity,
        batchNo: lot.batchNo,
        expiryDate: lot.expiryDate.toISOString(),
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "invalid_expiry") {
      return NextResponse.json({ error: "Invalid expiry date" }, { status: 400 });
    }
    console.error(e);
    return NextResponse.json({ error: "Could not add stock" }, { status: 400 });
  }
}
