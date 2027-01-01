import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { disconnectDb, withSystem } from "@/lib/db";
import { encryptSecret } from "@/lib/secrets";
import {
  GatewayFieldsError,
  getPaymentSettings,
  saveGateway,
  setGatewayEnabled,
  type PaymentActor,
} from "@/modules/payments/service";
import { createUser, uniqueEmail } from "./helpers";

// Payment gateway settings against a real database: secrets encrypted at rest and masked on
// read, one gateway enabled at a time, and every change in the platform audit chain.
// Fictional keys of the right shape only.
const moyasar = {
  provider: "moyasar" as const,
  mode: "test" as const,
  values: {
    publishableKey: "pk_test_DEMO0000000001",
    secretKey: "sk_test_DEMO0000009876",
    webhookSecret: "",
  },
};
const hyperpay = {
  provider: "hyperpay" as const,
  mode: "live" as const,
  values: {
    entityIdCard: "a".repeat(32),
    entityIdMada: "b".repeat(32),
    accessToken: "DEMO-access-token-000000000000",
  },
};

let admin: PaymentActor;
let since: Date;
let notAdmin: PaymentActor;

const row = (provider: "moyasar" | "hyperpay") =>
  withSystem((tx) => tx.paymentGateway.findUnique({ where: { provider } }));
const audits = (entityId: string) =>
  withSystem((tx) =>
    tx.auditEvent.findMany({
      where: { tenantId: null, entity: "payment_gateway", entityId, at: { gte: since } },
      orderBy: { chainSeq: "asc" },
    }),
  );

beforeAll(async () => {
  admin = { userId: (await createUser(uniqueEmail("pay-admin"))).id, isPlatformAdmin: true };
  notAdmin = { userId: (await createUser(uniqueEmail("pay-user"))).id, isPlatformAdmin: false };
});

beforeEach(async () => {
  since = new Date();
  await withSystem((tx) => tx.paymentGateway.deleteMany());
});

afterAll(async () => {
  await disconnectDb();
});

describe("payment gateway settings", () => {
  it("is for the platform admin only", async () => {
    await expect(getPaymentSettings(notAdmin)).rejects.toThrow(/Not allowed/);
    await expect(saveGateway(notAdmin, moyasar)).rejects.toThrow(/Not allowed/);
    await expect(setGatewayEnabled(notAdmin, "moyasar", true)).rejects.toThrow(/Not allowed/);
    expect(await row("moyasar")).toBeNull();
  });

  it("lists every provider, unconfigured and off, before anything is saved", async () => {
    const settings = await getPaymentSettings(admin);
    expect(settings.secretsKeyConfigured).toBe(true);
    expect(settings.gateways.map((g) => [g.provider, g.enabled, g.mode])).toEqual([
      ["moyasar", false, "test"],
      ["hyperpay", false, "test"],
    ]);
    expect(settings.gateways[0]!.problems.map((p) => p.field)).toEqual([
      "publishableKey",
      "secretKey",
    ]);
  });

  it("encrypts secrets at rest, masks them on read and audits names, not values", async () => {
    await saveGateway(admin, moyasar);
    const stored = await row("moyasar");
    expect(stored!.publicConfig).toEqual({ publishableKey: "pk_test_DEMO0000000001" });
    expect(stored!.secretsEncrypted).toMatch(/^v1\./);
    expect(JSON.stringify(stored)).not.toContain("sk_test_DEMO0000009876");

    const view = (await getPaymentSettings(admin)).gateways[0]!;
    expect(view.secrets).toEqual({ secretKey: "••••9876", webhookSecret: null });
    expect(view.problems).toEqual([]);

    const [event] = await audits("moyasar");
    expect(event).toMatchObject({ action: "update", actorUserId: admin.userId });
    expect(event!.after).toMatchObject({ secretsChanged: ["secretKey"] });
    expect(JSON.stringify([event!.before, event!.after])).not.toContain("sk_test_DEMO0000009876");
  });

  it("keeps a stored secret when the form leaves it blank", async () => {
    await saveGateway(admin, moyasar);
    await saveGateway(admin, { ...moyasar, values: { ...moyasar.values, secretKey: "" } });
    const view = (await getPaymentSettings(admin)).gateways[0]!;
    expect(view.secrets.secretKey).toBe("••••9876");
    const events = await audits("moyasar");
    expect(events.at(-1)!.after).toMatchObject({ secretsChanged: [] });
  });

  it("refuses malformed values and keys for the other mode, and saves nothing", async () => {
    const bad = { ...moyasar, mode: "live" as const };
    const error = await saveGateway(admin, bad).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GatewayFieldsError);
    expect((error as GatewayFieldsError).problems.map((p) => `${p.field}:${p.code}`)).toEqual([
      "publishableKey:mode",
      "secretKey:mode",
    ]);
    expect(await row("moyasar")).toBeNull();
  });

  it("enables one gateway at a time and audits the switch", async () => {
    await expect(setGatewayEnabled(admin, "moyasar", true)).rejects.toThrow(/incomplete/);
    await saveGateway(admin, moyasar);
    await saveGateway(admin, hyperpay);
    await setGatewayEnabled(admin, "moyasar", true);
    await setGatewayEnabled(admin, "hyperpay", true);

    expect((await row("moyasar"))!.enabled).toBe(false);
    expect((await row("hyperpay"))!.enabled).toBe(true);
    expect((await audits("moyasar")).map((e) => e.action)).toEqual([
      "update",
      "activate",
      "revoke",
    ]);
    expect((await audits("hyperpay")).map((e) => e.action)).toEqual(["update", "activate"]);

    await setGatewayEnabled(admin, "hyperpay", false);
    expect((await getPaymentSettings(admin)).gateways.some((g) => g.enabled)).toBe(false);
  });

  it("keeps an enabled gateway complete: no switching its mode without new keys", async () => {
    await saveGateway(admin, moyasar);
    await setGatewayEnabled(admin, "moyasar", true);
    await expect(
      saveGateway(admin, {
        ...moyasar,
        mode: "live",
        values: { publishableKey: "", secretKey: "" },
      }),
    ).rejects.toThrow();
    await saveGateway(admin, {
      provider: "moyasar",
      mode: "live",
      values: { publishableKey: "pk_live_DEMO0000000002", secretKey: "sk_live_DEMO0000000003" },
    });
    expect(await row("moyasar")).toMatchObject({ mode: "live", enabled: true });
  });

  it("asks for the secrets again when they were encrypted with another key", async () => {
    const otherKey = randomBytes(32).toString("base64");
    await withSystem((tx) =>
      tx.paymentGateway.create({
        data: {
          provider: "moyasar",
          publicConfig: { publishableKey: moyasar.values.publishableKey },
          secretsEncrypted: encryptSecret('{"secretKey":"sk_test_OLD"}', otherKey, "moyasar"),
        },
      }),
    );
    const view = (await getPaymentSettings(admin)).gateways[0]!;
    expect(view.secretsUnreadable).toBe(true);
    await expect(setGatewayEnabled(admin, "moyasar", true)).rejects.toThrow(/secretsUnreadable/);
    await expect(
      saveGateway(admin, { ...moyasar, values: { publishableKey: moyasar.values.publishableKey } }),
    ).rejects.toThrow(/secretsUnreadable/);
    await saveGateway(admin, moyasar);
    expect((await getPaymentSettings(admin)).gateways[0]!.secretsUnreadable).toBe(false);
  });

  it("will not store a ciphertext copied from another provider's row", async () => {
    await saveGateway(admin, moyasar);
    const copied = (await row("moyasar"))!.secretsEncrypted;
    await withSystem((tx) =>
      tx.paymentGateway.create({ data: { provider: "hyperpay", secretsEncrypted: copied } }),
    );
    const view = (await getPaymentSettings(admin)).gateways[1]!;
    expect(view.secretsUnreadable).toBe(true);
  });
});
