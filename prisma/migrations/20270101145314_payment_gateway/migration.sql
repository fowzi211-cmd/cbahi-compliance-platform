-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('moyasar', 'hyperpay');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('test', 'live');

-- CreateTable
CREATE TABLE "payment_gateway" (
    "provider" "PaymentProvider" NOT NULL,
    "mode" "PaymentMode" NOT NULL DEFAULT 'test',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "public_config" JSONB NOT NULL DEFAULT '{}',
    "secrets_encrypted" TEXT,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_gateway_pkey" PRIMARY KEY ("provider")
);

-- ---------------------------------------------------------------------------
-- Hand-written: payment gateway settings.
-- ---------------------------------------------------------------------------

-- The platform's own merchant account, not tenant data, so no RLS policy. The app role gets
-- no access at all: only the platform admin, through the system connection, reads or
-- changes it, and every change is audited in the platform chain.
REVOKE ALL ON "payment_gateway" FROM mustamir_app;

-- Payments go through one gateway at a time.
CREATE UNIQUE INDEX "payment_gateway_one_enabled" ON "payment_gateway" ((true)) WHERE "enabled";

-- The ciphertext format is "v1.<iv>.<tag>.<data>" (lib/secrets.ts); anything else is a bug.
ALTER TABLE "payment_gateway" ADD CONSTRAINT "payment_gateway_secrets_format"
  CHECK ("secrets_encrypted" IS NULL OR "secrets_encrypted" LIKE 'v1.%');

-- Nobody can enable a gateway before its required keys are in place (checked in the
-- service); the database at least refuses an enabled row without any secrets.
ALTER TABLE "payment_gateway" ADD CONSTRAINT "payment_gateway_enabled_has_secrets"
  CHECK (NOT "enabled" OR "secrets_encrypted" IS NOT NULL);
