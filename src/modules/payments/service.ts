import { z } from "zod";
import { withSystem } from "@/lib/db";
import { env } from "@/lib/env";
import { DomainError, ForbiddenError } from "@/lib/errors";
import { decryptSecret, encryptSecret } from "@/lib/secrets";
import { recordPlatformAudit } from "@/modules/audit/service";
import {
  changedSecrets,
  enableProblems,
  fieldsOf,
  invalidFields,
  maskSecret,
  mergeSecrets,
  paymentModes,
  paymentProviders,
  publicFieldsOf,
  secretFieldsOf,
  type FieldProblem,
  type GatewayValues,
  type PaymentMode,
  type PaymentProvider,
} from "./domain/gateway";
import * as repo from "./repo";

export { gatewayFields, paymentModes, paymentProviders } from "./domain/gateway";
export type { FieldProblem, PaymentMode, PaymentProvider } from "./domain/gateway";

// Payment gateway settings, for the platform admin only. Tenants never see or reach them:
// the gateway is the platform's merchant account, through which facilities will pay their
// subscriptions once charging is built (ROADMAP, phase 2).

export type PaymentSettingsError =
  "invalidFields" | "incomplete" | "secretsKeyMissing" | "secretsUnreadable";

export type PaymentActor = { userId: string; isPlatformAdmin: boolean };

/** A form problem list travels with the error, so the page can point at the fields. */
export class GatewayFieldsError extends DomainError<PaymentSettingsError> {
  constructor(
    code: "invalidFields" | "incomplete",
    readonly problems: FieldProblem[],
  ) {
    super(code);
  }
}

function requireAdmin(actor: PaymentActor) {
  if (!actor.isPlatformAdmin) throw new ForbiddenError("platform.manage");
}

const secretsKey = () => env().PAYMENT_SECRETS_KEY ?? null;

function readSecrets(provider: PaymentProvider, stored: string | null): GatewayValues {
  if (!stored) return {};
  const key = secretsKey();
  if (!key) throw new DomainError<PaymentSettingsError>("secretsKeyMissing");
  try {
    return z.record(z.string(), z.string()).parse(JSON.parse(decryptSecret(stored, key, provider)));
  } catch {
    // The key changed or the row was copied: the admin must enter the secrets again.
    throw new DomainError<PaymentSettingsError>("secretsUnreadable");
  }
}

function writeSecrets(provider: PaymentProvider, values: GatewayValues): string | null {
  if (Object.keys(values).length === 0) return null;
  const key = secretsKey();
  if (!key) throw new DomainError<PaymentSettingsError>("secretsKeyMissing");
  return encryptSecret(JSON.stringify(values), key, provider);
}

const publicConfigOf = (provider: PaymentProvider, raw: unknown): GatewayValues => {
  const parsed = z.record(z.string(), z.string()).safeParse(raw);
  const values = parsed.success ? parsed.data : {};
  return Object.fromEntries(
    publicFieldsOf(provider)
      .filter((f) => values[f])
      .map((f) => [f, values[f]!]),
  );
};

export type GatewayView = {
  provider: PaymentProvider;
  mode: PaymentMode;
  enabled: boolean;
  publicValues: GatewayValues;
  /** Masked secrets (last 4 characters), null where not set. */
  secrets: Record<string, string | null>;
  /** What stops it from being enabled, or `secretsUnreadable` when the key changed. */
  problems: FieldProblem[];
  secretsUnreadable: boolean;
  updatedAt: Date | null;
};

/** Every supported gateway, configured or not, with secrets masked. */
export async function getPaymentSettings(
  actor: PaymentActor,
): Promise<{ secretsKeyConfigured: boolean; gateways: GatewayView[] }> {
  requireAdmin(actor);
  const rows = await withSystem((tx) => repo.listGateways(tx));
  const gateways = paymentProviders.map((provider): GatewayView => {
    const row = rows.find((r) => r.provider === provider);
    const mode = row?.mode ?? "test";
    const publicValues = publicConfigOf(provider, row?.publicConfig);
    let secretValues: GatewayValues = {};
    let secretsUnreadable = false;
    try {
      secretValues = readSecrets(provider, row?.secretsEncrypted ?? null);
    } catch {
      secretsUnreadable = true;
    }
    return {
      provider,
      mode,
      enabled: row?.enabled ?? false,
      publicValues,
      secrets: Object.fromEntries(
        secretFieldsOf(provider).map((f) => [f, maskSecret(secretValues[f])]),
      ),
      problems: enableProblems(provider, { mode, values: { ...publicValues, ...secretValues } }),
      secretsUnreadable,
      updatedAt: row?.updatedAt ?? null,
    };
  });
  return { secretsKeyConfigured: secretsKey() !== null, gateways };
}

const saveInput = z.object({
  provider: z.enum(paymentProviders),
  mode: z.enum(paymentModes),
  values: z.record(z.string(), z.string().max(500)),
  clear: z.array(z.string()).default([]),
});

export type SaveGatewayInput = z.input<typeof saveInput>;

/**
 * Saves one gateway's mode and keys. Blank secret fields keep the stored value. Values of the
 * wrong shape, or keys for the other mode, are refused. An enabled gateway must stay complete:
 * to take a key away, switch the gateway off first.
 */
export async function saveGateway(actor: PaymentActor, input: SaveGatewayInput) {
  requireAdmin(actor);
  const { provider, mode, values, clear } = saveInput.parse(input);
  await withSystem(async (tx) => {
    const row = await repo.lockGateway(tx, provider);
    const storedSecrets = readSecretsForSave(provider, row.secretsEncrypted, values);
    const publicValues = Object.fromEntries(
      publicFieldsOf(provider)
        .map((f) => [f, (values[f] ?? "").trim()] as const)
        .filter(([, v]) => v),
    );
    const secrets = mergeSecrets(provider, storedSecrets, { values, clear });
    const config = { mode, values: { ...publicValues, ...secrets } };

    const invalid = invalidFields(provider, config);
    if (invalid.length > 0) throw new GatewayFieldsError("invalidFields", invalid);
    if (row.enabled) {
      const problems = enableProblems(provider, config);
      if (problems.length > 0) throw new GatewayFieldsError("incomplete", problems);
    }

    await repo.saveGateway(tx, provider, {
      mode,
      publicConfig: publicValues,
      secretsEncrypted: writeSecrets(provider, secrets),
      updatedBy: actor.userId,
    });
    await recordPlatformAudit(tx, actor.userId, {
      action: "update",
      entity: "payment_gateway",
      entityId: provider,
      before: { mode: row.mode, publicConfig: publicConfigOf(provider, row.publicConfig) },
      // Names of the secrets that changed, never their values.
      after: {
        mode,
        publicConfig: publicValues,
        secretsChanged: changedSecrets(storedSecrets, secrets),
      },
    });
  });
}

/**
 * Stored secrets that cannot be decrypted (the encryption key changed) can only be replaced:
 * the save goes through when every required secret is typed again (optional ones left blank
 * are dropped), and fails otherwise.
 */
function readSecretsForSave(
  provider: PaymentProvider,
  stored: string | null,
  values: GatewayValues,
): GatewayValues {
  try {
    return readSecrets(provider, stored);
  } catch (error) {
    if (error instanceof DomainError && error.code === "secretsUnreadable") {
      const retyped = fieldsOf(provider).every(
        ([field, spec]) => !spec.secret || !spec.required || (values[field] ?? "").trim(),
      );
      if (retyped) return {};
    }
    throw error;
  }
}

/**
 * Switches a gateway on (and any other one off: payments go through one gateway at a time) or
 * off. It goes on only when its settings are complete and valid for its mode.
 */
export async function setGatewayEnabled(
  actor: PaymentActor,
  provider: PaymentProvider,
  enabled: boolean,
) {
  requireAdmin(actor);
  const which = z.enum(paymentProviders).parse(provider);
  await withSystem(async (tx) => {
    const row = await repo.lockGateway(tx, which);
    if (row.enabled === enabled) return;
    if (enabled) {
      const values = {
        ...publicConfigOf(which, row.publicConfig),
        ...readSecrets(which, row.secretsEncrypted),
      };
      const problems = enableProblems(which, { mode: row.mode, values });
      if (problems.length > 0) throw new GatewayFieldsError("incomplete", problems);
      for (const other of await repo.listGateways(tx)) {
        if (other.enabled && other.provider !== which) {
          await recordPlatformAudit(tx, actor.userId, {
            action: "revoke",
            entity: "payment_gateway",
            entityId: other.provider,
            after: { enabled: false, replacedBy: which },
          });
        }
      }
    }
    await repo.setEnabled(tx, which, enabled, actor.userId);
    await recordPlatformAudit(tx, actor.userId, {
      action: enabled ? "activate" : "revoke",
      entity: "payment_gateway",
      entityId: which,
      after: { enabled, mode: row.mode },
    });
  });
}
