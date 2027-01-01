// Payment gateway settings: which Saudi gateway the platform takes subscription payments
// through, in which mode, with which keys. Pure rules, no I/O. Charging itself is not built
// yet (ROADMAP, phase 2); these rules decide when a gateway's settings are complete enough
// to be switched on, so the charging code can trust an enabled gateway.

export const paymentProviders = ["moyasar", "hyperpay"] as const;
export type PaymentProvider = (typeof paymentProviders)[number];

export const paymentModes = ["test", "live"] as const;
export type PaymentMode = (typeof paymentModes)[number];

type FieldSpec = {
  /** Secret fields are encrypted at rest and never shown again, only their last 4 characters. */
  secret: boolean;
  /** Required before the gateway can be enabled. */
  required: boolean;
  pattern: RegExp;
  /** Keys whose prefix says test or live (Moyasar's `pk_test_…`, `sk_live_…`). */
  modePrefix?: (mode: PaymentMode) => string;
};

const hex32 = /^[0-9a-f]{32}$/i;

// Moyasar: a publishable key for the payment form, a secret key for the API, and the secret
// token set on the webhook in its dashboard. HyperPay (COPYandPAY): an access token and an
// entity id per payment brand. mada is a separate entity at HyperPay and is how most Saudi
// facilities pay by card, so it is required alongside Visa/Mastercard.
export const gatewayFields = {
  moyasar: {
    publishableKey: {
      secret: false,
      required: true,
      pattern: /^pk_(test|live)_[A-Za-z0-9]{8,}$/,
      modePrefix: (mode) => `pk_${mode}_`,
    },
    secretKey: {
      secret: true,
      required: true,
      pattern: /^sk_(test|live)_[A-Za-z0-9]{8,}$/,
      modePrefix: (mode) => `sk_${mode}_`,
    },
    webhookSecret: { secret: true, required: false, pattern: /^\S{8,200}$/ },
  },
  hyperpay: {
    entityIdCard: { secret: false, required: true, pattern: hex32 },
    entityIdMada: { secret: false, required: true, pattern: hex32 },
    entityIdApplePay: { secret: false, required: false, pattern: hex32 },
    accessToken: { secret: true, required: true, pattern: /^\S{20,500}$/ },
    webhookKey: { secret: true, required: false, pattern: /^[0-9a-f]{64}$/i },
  },
} as const satisfies Record<PaymentProvider, Record<string, FieldSpec>>;

export type GatewayField<P extends PaymentProvider = PaymentProvider> = Extract<
  keyof (typeof gatewayFields)[P],
  string
>;

export function fieldsOf(provider: PaymentProvider) {
  return Object.entries(gatewayFields[provider]) as [string, FieldSpec][];
}

export const publicFieldsOf = (provider: PaymentProvider) =>
  fieldsOf(provider)
    .filter(([, spec]) => !spec.secret)
    .map(([name]) => name);

export const secretFieldsOf = (provider: PaymentProvider) =>
  fieldsOf(provider)
    .filter(([, spec]) => spec.secret)
    .map(([name]) => name);

export type GatewayValues = Record<string, string>;

export type GatewayConfig = {
  mode: PaymentMode;
  /** Public and secret values together, keyed by field name. Absent or "" means not set. */
  values: GatewayValues;
};

export type FieldProblem = {
  field: string;
  /** `format`: not a valid value. `mode`: a test key in live mode or the other way round. */
  code: "format" | "mode" | "missing";
};

/**
 * Problems with the values that are set. A gateway with any of these cannot be saved: a key
 * of the wrong shape is a typo, and a test key in live mode would take no real money (or a
 * live key in test mode would take real money during a trial).
 */
export function invalidFields(provider: PaymentProvider, config: GatewayConfig): FieldProblem[] {
  const problems: FieldProblem[] = [];
  for (const [field, spec] of fieldsOf(provider)) {
    const value = config.values[field] ?? "";
    if (!value) continue;
    if (!spec.pattern.test(value)) problems.push({ field, code: "format" });
    else if (spec.modePrefix && !value.startsWith(spec.modePrefix(config.mode))) {
      problems.push({ field, code: "mode" });
    }
  }
  return problems;
}

/** Required fields that are not set yet. The gateway can be saved but not enabled. */
export function missingFields(provider: PaymentProvider, config: GatewayConfig): FieldProblem[] {
  return fieldsOf(provider)
    .filter(([field, spec]) => spec.required && !config.values[field])
    .map(([field]) => ({ field, code: "missing" as const }));
}

/** Everything that stops the gateway from being enabled; empty means it can be. */
export function enableProblems(provider: PaymentProvider, config: GatewayConfig): FieldProblem[] {
  return [...invalidFields(provider, config), ...missingFields(provider, config)];
}

export type SecretInput = {
  /** New values typed into the form. A blank field keeps the stored value. */
  values: GatewayValues;
  /** Optional secrets the admin asked to remove. */
  clear: readonly string[];
};

/**
 * Applies a form to the stored secrets. Secrets are never sent back to the browser, so the
 * form shows them blank: blank must mean "keep", and removing one takes an explicit choice.
 * Required secrets cannot be cleared, only replaced.
 */
export function mergeSecrets(
  provider: PaymentProvider,
  stored: GatewayValues,
  input: SecretInput,
): GatewayValues {
  const merged: GatewayValues = {};
  for (const [field, spec] of fieldsOf(provider)) {
    if (!spec.secret) continue;
    const typed = (input.values[field] ?? "").trim();
    if (typed) merged[field] = typed;
    else if (!(input.clear.includes(field) && !spec.required) && stored[field]) {
      merged[field] = stored[field];
    }
  }
  return merged;
}

/** Enough of a stored secret to recognise it (its last 4 characters), never enough to use it. */
export function maskSecret(value: string | undefined): string | null {
  if (!value) return null;
  return value.length <= 8 ? "••••" : `••••${value.slice(-4)}`;
}

/** The names of the secrets a save changed, for the audit log (never their values). */
export function changedSecrets(before: GatewayValues, after: GatewayValues): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((name) => (before[name] ?? "") !== (after[name] ?? "")).sort();
}
