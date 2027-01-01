import type { Tx } from "@/lib/db";
import type { PaymentMode, PaymentProvider } from "@/generated/prisma/client";

// The only place the payments module touches Prisma. Every function here runs on the system
// connection: the app role has no access to `payment_gateway` at all.

export function listGateways(tx: Tx) {
  return tx.paymentGateway.findMany({ orderBy: { provider: "asc" } });
}

export function findGateway(tx: Tx, provider: PaymentProvider) {
  return tx.paymentGateway.findUnique({ where: { provider } });
}

/** Locks the provider's row (created if missing) so two saves at once cannot interleave. */
export async function lockGateway(tx: Tx, provider: PaymentProvider) {
  await tx.$executeRaw`
    INSERT INTO payment_gateway (provider, updated_at) VALUES (${provider}::"PaymentProvider", now())
    ON CONFLICT (provider) DO NOTHING`;
  await tx.$queryRaw`SELECT 1 FROM payment_gateway WHERE provider = ${provider}::"PaymentProvider" FOR UPDATE`;
  return tx.paymentGateway.findUniqueOrThrow({ where: { provider } });
}

export function saveGateway(
  tx: Tx,
  provider: PaymentProvider,
  data: {
    mode: PaymentMode;
    publicConfig: Record<string, string>;
    secretsEncrypted: string | null;
    updatedBy: string;
  },
) {
  return tx.paymentGateway.update({ where: { provider }, data });
}

/** Switches every other gateway off first, so the one-enabled index is never violated. */
export async function setEnabled(
  tx: Tx,
  provider: PaymentProvider,
  enabled: boolean,
  updatedBy: string,
) {
  if (enabled) {
    await tx.paymentGateway.updateMany({
      where: { enabled: true, provider: { not: provider } },
      data: { enabled: false, updatedBy },
    });
  }
  return tx.paymentGateway.update({ where: { provider }, data: { enabled, updatedBy } });
}
