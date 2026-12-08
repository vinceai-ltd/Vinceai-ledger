import { describe, expect, it } from "vitest";
import { decryptCredentialsJson, encryptCredentialsJson } from "./crypto";

describe("AES-256-GCM Credential Encryption", () => {
  const testHexKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("encrypts and decrypts ERP credentials round-trip", async () => {
    const secretPayload = {
      accessToken: "zoho_secret_token_123",
      organizationId: "749102841",
    };

    const encrypted = await encryptCredentialsJson(secretPayload, testHexKey);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain("zoho_secret_token_123");

    const decrypted = await decryptCredentialsJson(encrypted, testHexKey);
    expect(decrypted).toEqual(secretPayload);
  });

  it("fails decryption with wrong key", async () => {
    const encrypted = await encryptCredentialsJson(
      { apiKey: "odoo_secret" },
      testHexKey
    );
    const wrongKey =
      "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    await expect(
      decryptCredentialsJson(encrypted, wrongKey)
    ).rejects.toThrow();
  });
});
