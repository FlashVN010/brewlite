BEGIN;

-- A fixed discount cannot be converted to a percentage without a business decision.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Promotion" WHERE "type" = 'FIXED') THEN
    RAISE EXCEPTION 'Convert FIXED promotions to approved PERCENT values before applying this migration.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "IdempotencyRecord" r
    LEFT JOIN "Payment" p ON p."idempotencyKey" = r."key"
    WHERE p."id" IS NULL OR p."orderId" <> r."orderId"
      OR r."response"->>'status' NOT IN ('PAID', 'PAYMENT_FAILED')
      OR r."response"->>'status' IS NULL
  ) THEN
    RAISE EXCEPTION 'Idempotency records are inconsistent with payments; reconcile them before migrating.';
  END IF;
END $$;

ALTER TABLE "Promotion" RENAME COLUMN "value" TO "discountPercent";
ALTER TABLE "Promotion" RENAME COLUMN "minOrder" TO "minOrderAmount";
ALTER TABLE "Promotion" ADD COLUMN "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "Promotion" SET "startsAt" = "createdAt";
ALTER TABLE "Promotion" ALTER COLUMN "expiresAt" DROP NOT NULL;
ALTER TABLE "Promotion" DROP COLUMN "type";
DROP TYPE "PromotionType";

ALTER TABLE "Payment"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'PAID',
  ADD COLUMN "transactionId" TEXT,
  ADD COLUMN "reason" TEXT,
  ADD COLUMN "loyaltyApplied" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Payment" p SET "status" = 'PAYMENT_FAILED'
FROM "Order" o WHERE p."orderId" = o."id" AND o."status" = 'PAYMENT_FAILED';

UPDATE "Payment" p
SET "status" = r."response"->>'status',
    "transactionId" = r."response"->>'transactionId',
    "reason" = r."response"->>'reason'
FROM "IdempotencyRecord" r WHERE p."idempotencyKey" = r."key";

UPDATE "Payment" SET "loyaltyApplied" = true WHERE "status" = 'PAID' AND "amount" >= 10000;
DROP TABLE "IdempotencyRecord";

CREATE TYPE "IngredientUnit" AS ENUM ('g', 'ml');

CREATE TABLE "Ingredient" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "unit" "IngredientUnit" NOT NULL,
  "stock" DECIMAL(14,3) NOT NULL DEFAULT 0,
  CONSTRAINT "Ingredient_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Ingredient_name_key" ON "Ingredient"("name");

CREATE TABLE "ProductRecipe" (
  "id" SERIAL NOT NULL,
  "productId" INTEGER NOT NULL,
  "size" TEXT NOT NULL,
  CONSTRAINT "ProductRecipe_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProductRecipe_productId_size_key" ON "ProductRecipe"("productId", "size");
ALTER TABLE "ProductRecipe" ADD CONSTRAINT "ProductRecipe_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RecipeIngredient" (
  "recipeId" INTEGER NOT NULL,
  "ingredientId" INTEGER NOT NULL,
  "quantity" DECIMAL(14,3) NOT NULL,
  CONSTRAINT "RecipeIngredient_pkey" PRIMARY KEY ("recipeId", "ingredientId")
);
ALTER TABLE "RecipeIngredient" ADD CONSTRAINT "RecipeIngredient_recipeId_fkey"
  FOREIGN KEY ("recipeId") REFERENCES "ProductRecipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecipeIngredient" ADD CONSTRAINT "RecipeIngredient_ingredientId_fkey"
  FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Topping" (
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  CONSTRAINT "Topping_pkey" PRIMARY KEY ("code")
);
CREATE TABLE "ToppingIngredient" (
  "toppingCode" TEXT NOT NULL,
  "ingredientId" INTEGER NOT NULL,
  "quantity" DECIMAL(14,3) NOT NULL,
  CONSTRAINT "ToppingIngredient_pkey" PRIMARY KEY ("toppingCode", "ingredientId")
);
ALTER TABLE "ToppingIngredient" ADD CONSTRAINT "ToppingIngredient_toppingCode_fkey"
  FOREIGN KEY ("toppingCode") REFERENCES "Topping"("code") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ToppingIngredient" ADD CONSTRAINT "ToppingIngredient_ingredientId_fkey"
  FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "OrderIngredient" (
  "orderId" INTEGER NOT NULL,
  "ingredientId" INTEGER NOT NULL,
  "quantity" DECIMAL(14,3) NOT NULL,
  CONSTRAINT "OrderIngredient_pkey" PRIMARY KEY ("orderId", "ingredientId")
);
ALTER TABLE "OrderIngredient" ADD CONSTRAINT "OrderIngredient_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderIngredient" ADD CONSTRAINT "OrderIngredient_ingredientId_fkey"
  FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
