import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Application-level encryption for the few secrets the platform must store, such as the
// payment gateway's secret keys. AES-256-GCM with a random IV; the caller's `context` is bound
// as additional data, so a ciphertext copied to another row (another provider) fails to
// decrypt instead of being used there. Format: "v1.<iv>.<tag>.<data>", base64url parts.

const VERSION = "v1";

function keyBytes(key: string): Buffer {
  const bytes = Buffer.from(key, "base64");
  if (bytes.length !== 32) throw new Error("secret key must be 32 bytes, base64");
  return bytes;
}

export function encryptSecret(plaintext: string, key: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(key), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url"));
  return [VERSION, ...parts].join(".");
}

/** Throws when the key, the context or the ciphertext is wrong. */
export function decryptSecret(ciphertext: string, key: string, context: string): string {
  const [version, iv, tag, data] = ciphertext.split(".");
  if (version !== VERSION || !iv || !tag || data === undefined) {
    throw new Error("unknown secret format");
  }
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(key), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
