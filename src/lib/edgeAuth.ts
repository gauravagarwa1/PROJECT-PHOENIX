export interface EdgeTokenPayload {
  jti?: string;
  accountId?: string;
  role?: string;
  exp?: number;
}

function decodeBase64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const base64 = normalized + padding;
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson(input: string): EdgeTokenPayload | null {
  try {
    const bytes = decodeBase64UrlToBytes(input);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as EdgeTokenPayload;
  } catch {
    return null;
  }
}

/**
 * Edge-compatible HMAC-SHA256 verification using Web Crypto (`crypto.subtle`).
 * When a 32+ char secret is configured, checks both cryptographic signature and `exp`.
 * Returns decoded payload on success or `null` if invalid/expired.
 */
export async function verifySessionTokenEdge(
  token: string | undefined,
  secret: string | undefined,
  requireSignature = true
): Promise<EdgeTokenPayload | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [encoded, sig] = parts;

  const payload = decodeBase64UrlJson(encoded);
  if (!payload || !payload.exp || !payload.jti || !payload.accountId || !payload.role) {
    return null;
  }
  if (payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }

  const trimmedSecret = secret?.trim() ?? "";
  if (trimmedSecret.length < 32) {
    return requireSignature ? null : payload;
  }

  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(trimmedSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sigBytes = decodeBase64UrlToBytes(sig);
    const dataBytes = enc.encode(encoded);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer as ArrayBuffer,
      dataBytes
    );
    return valid ? payload : null;
  } catch {
    return null;
  }
}
