import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./secrets";

const key = randomBytes(32).toString("base64");
const otherKey = randomBytes(32).toString("base64");

describe("encryptSecret / decryptSecret", () => {
  it("round-trips and never stores the plaintext", () => {
    const stored = encryptSecret('{"secretKey":"sk_test_abc"}', key, "moyasar");
    expect(stored.startsWith("v1.")).toBe(true);
    expect(stored).not.toContain("sk_test_abc");
    expect(decryptSecret(stored, key, "moyasar")).toBe('{"secretKey":"sk_test_abc"}');
  });

  it("uses a fresh IV each time", () => {
    expect(encryptSecret("same", key, "x")).not.toBe(encryptSecret("same", key, "x"));
  });

  it.each([
    ["another key", otherKey, "moyasar"],
    ["another context (row)", key, "hyperpay"],
  ])("refuses to decrypt with %s", (_label, k, context) => {
    const stored = encryptSecret("secret", key, "moyasar");
    expect(() => decryptSecret(stored, k, context)).toThrow();
  });

  it("refuses a tampered or unknown ciphertext", () => {
    const stored = encryptSecret("secret", key, "moyasar");
    const [v, iv, tag, data] = stored.split(".");
    const flipped = data![0] === "A" ? `B${data!.slice(1)}` : `A${data!.slice(1)}`;
    expect(() => decryptSecret([v, iv, tag, flipped].join("."), key, "moyasar")).toThrow();
    expect(() => decryptSecret("plain", key, "moyasar")).toThrow(/format/);
  });

  it("rejects a key that is not 32 bytes", () => {
    expect(() => encryptSecret("x", "c2hvcnQ=", "ctx")).toThrow(/32 bytes/);
  });
});
