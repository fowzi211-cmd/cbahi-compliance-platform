import { describe, expect, it } from "vitest";
import {
  changedSecrets,
  enableProblems,
  invalidFields,
  maskSecret,
  mergeSecrets,
  missingFields,
  publicFieldsOf,
  secretFieldsOf,
  type GatewayConfig,
} from "./gateway";

// Fictional keys of the right shape; none of these belong to a real account.
const moyasarTest = {
  publishableKey: "pk_test_DEMO0000000000",
  secretKey: "sk_test_DEMO0000000000",
};
const hex = (c: string) => c.repeat(32);
const hyperpayComplete = {
  entityIdCard: hex("a"),
  entityIdMada: hex("b"),
  accessToken: "DEMO-access-token-0000000000",
};

describe("gateway fields", () => {
  it("splits public and secret fields per provider", () => {
    expect(publicFieldsOf("moyasar")).toEqual(["publishableKey"]);
    expect(secretFieldsOf("moyasar")).toEqual(["secretKey", "webhookSecret"]);
    expect(publicFieldsOf("hyperpay")).toEqual([
      "entityIdCard",
      "entityIdMada",
      "entityIdApplePay",
    ]);
    expect(secretFieldsOf("hyperpay")).toEqual(["accessToken", "webhookKey"]);
  });
});

describe("invalidFields", () => {
  it.each<[string, GatewayConfig["mode"], Record<string, string>, string[]]>([
    ["complete test keys in test mode", "test", moyasarTest, []],
    ["nothing set yet", "test", {}, []],
    [
      "a secret key pasted as publishable",
      "test",
      { publishableKey: "sk_test_DEMO0000000000" },
      ["publishableKey:format"],
    ],
    ["a too-short key", "test", { secretKey: "sk_test_x" }, ["secretKey:format"]],
    ["test keys in live mode", "live", moyasarTest, ["publishableKey:mode", "secretKey:mode"]],
    [
      "a live key in test mode",
      "test",
      { ...moyasarTest, secretKey: "sk_live_DEMO0000000000" },
      ["secretKey:mode"],
    ],
    [
      "a webhook secret with spaces",
      "test",
      { webhookSecret: "has a space" },
      ["webhookSecret:format"],
    ],
  ])("moyasar: %s", (_label, mode, values, expected) => {
    const found = invalidFields("moyasar", { mode, values }).map((p) => `${p.field}:${p.code}`);
    expect(found).toEqual(expected);
  });

  it.each<[string, Record<string, string>, string[]]>([
    ["complete", hyperpayComplete, []],
    [
      "an entity id that is not 32 hex",
      { entityIdCard: "8a8294174b7ecb28" },
      ["entityIdCard:format"],
    ],
    ["a short access token", { accessToken: "short" }, ["accessToken:format"]],
    ["a webhook key that is not 64 hex", { webhookKey: hex("z") }, ["webhookKey:format"]],
    ["a valid webhook key", { webhookKey: hex("ab") }, []],
  ])("hyperpay: %s", (_label, values, expected) => {
    // HyperPay ids carry no test/live prefix, so the mode never makes them invalid.
    for (const mode of ["test", "live"] as const) {
      const found = invalidFields("hyperpay", { mode, values }).map((p) => `${p.field}:${p.code}`);
      expect(found).toEqual(expected);
    }
  });
});

describe("missingFields and enableProblems", () => {
  it("requires Moyasar's two keys but not the webhook secret", () => {
    expect(missingFields("moyasar", { mode: "test", values: {} }).map((p) => p.field)).toEqual([
      "publishableKey",
      "secretKey",
    ]);
    expect(enableProblems("moyasar", { mode: "test", values: moyasarTest })).toEqual([]);
  });

  it("requires HyperPay's card and mada entities and the access token, not Apple Pay", () => {
    expect(missingFields("hyperpay", { mode: "live", values: {} }).map((p) => p.field)).toEqual([
      "entityIdCard",
      "entityIdMada",
      "accessToken",
    ]);
    expect(enableProblems("hyperpay", { mode: "live", values: hyperpayComplete })).toEqual([]);
  });

  it("does not enable a gateway whose keys are for the other mode", () => {
    expect(enableProblems("moyasar", { mode: "live", values: moyasarTest })).toHaveLength(2);
  });
});

describe("mergeSecrets", () => {
  const stored = { secretKey: "sk_test_OLD000000000", webhookSecret: "old-webhook-secret" };

  it.each<[string, Record<string, string>, string[], Record<string, string>]>([
    ["a blank form keeps what is stored", {}, [], stored],
    [
      "a typed value replaces it (trimmed)",
      { secretKey: "  sk_test_NEW000000000 " },
      [],
      { ...stored, secretKey: "sk_test_NEW000000000" },
    ],
    [
      "clearing an optional secret removes it",
      {},
      ["webhookSecret"],
      { secretKey: stored.secretKey },
    ],
    ["a required secret cannot be cleared", {}, ["secretKey"], stored],
    [
      "a typed value wins over clear",
      { webhookSecret: "new-webhook-secret" },
      ["webhookSecret"],
      { ...stored, webhookSecret: "new-webhook-secret" },
    ],
    ["public fields are ignored", { publishableKey: "pk_test_X0000000" }, [], stored],
  ])("%s", (_label, values, clear, expected) => {
    expect(mergeSecrets("moyasar", stored, { values, clear })).toEqual(expected);
  });
});

describe("maskSecret and changedSecrets", () => {
  it.each([
    [undefined, null],
    ["", null],
    ["short", "••••"],
    ["sk_test_DEMO0000001234", "••••1234"],
  ])("masks %j as %j", (value, expected) => {
    expect(maskSecret(value)).toBe(expected);
  });

  it("names changed secrets, never their values", () => {
    expect(changedSecrets({ a: "1", b: "2" }, { a: "1", b: "3", c: "4" })).toEqual(["b", "c"]);
    expect(changedSecrets({ a: "1" }, {})).toEqual(["a"]);
    expect(changedSecrets({ a: "1" }, { a: "1" })).toEqual([]);
  });
});
