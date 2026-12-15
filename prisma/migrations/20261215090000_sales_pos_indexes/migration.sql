-- These SaleLine indexes are declared in Prisma but missing from the baseline.
CREATE INDEX IF NOT EXISTS "SaleLine_saleId_idx" ON "SaleLine" ("saleId");
CREATE INDEX IF NOT EXISTS "SaleLine_productId_idx" ON "SaleLine" ("productId");
CREATE INDEX IF NOT EXISTS "SaleLine_lotId_idx" ON "SaleLine" ("lotId");
CREATE INDEX IF NOT EXISTS "SaleReturnLine_saleReturnId_idx" ON "SaleReturnLine" ("saleReturnId");

-- Numeric POS searches use a JAN prefix on the space-stripped SKU.
CREATE INDEX IF NOT EXISTS "Product_sku_compact_prefix_idx"
  ON "Product" (replace(lower("sku"), ' ', '') text_pattern_ops);
