/**
 * AES-256-GCM encryption/decryption using Web Crypto API (works natively in both
 * Cloudflare Workers and Node.js 24+).
 */

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < clean.length; i += 2) {
    out[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function importAesKey(secret: string): Promise<CryptoKey> {
  const trimmed = secret.trim();
  let keyBytes: Uint8Array<ArrayBuffer>;

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    keyBytes = hexToBytes(trimmed);
  } else {
    const encoded = new TextEncoder().encode(trimmed);
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    keyBytes = new Uint8Array(digest);
  }

  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptCredentialsJson(
  payload: Record<string, string>,
  secret: string
): Promise<string> {
  if (!secret.trim()) {
    throw new Error("ENCRYPTION_KEY is required to encrypt ERP credentials.");
  }
  const key = await importAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext)
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(ciphertext)}`;
}

export async function decryptCredentialsJson(
  token: string,
  secret: string
): Promise<Record<string, string>> {
  if (!secret.trim()) {
    throw new Error("ENCRYPTION_KEY is required to decrypt ERP credentials.");
  }
  const parts = token.split(":");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Unsupported encrypted credential format.");
  }
  const iv = base64ToBytes(parts[1]);
  const ciphertext = base64ToBytes(parts[2]);
  const key = await importAesKey(secret);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext
  );
  return JSON.parse(new TextDecoder().decode(decrypted)) as Record<
    string,
    string
  >;
}
