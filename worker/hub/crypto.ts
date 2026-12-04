import { fail } from '../core';

// A licence must be readable by the operator months later ("copiază licența"),
// but a database dump must not hand out working keys to every client site.
// So it is stored twice: an AES-GCM ciphertext (readable only with the master
// secret) and an HMAC-free SHA-256 digest used for lookups, which reveals
// nothing. Losing VLLORA_MASTER_SECRET means re-issuing the licences, never
// losing access — that is the intended trade-off.

const encoder = new TextEncoder();

// The secret is a password-like string, not a raw 256-bit key: hash it first so
// any length works and short secrets are not padded with weak material.
// `scope` keeps one secret from producing the same key for two purposes: a
// licence must never be decryptable with an integration's key derivation.
async function aesKey(secret: string, scope: 'license' | 'integration') {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${scope}:${secret}`));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

const unb64 = (value: string) => {
  const raw = atob(value);
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
};

export async function encryptLicense(secret: string, license: string) {
  if (!secret || secret.length < 16)
    return fail(
      503,
      'VLLORA_MASTER_SECRET lipsește sau este prea scurt (minim 16 caractere).',
    );
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    cipher = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      await aesKey(secret, 'license'),
      encoder.encode(license),
    );
  return `enc:v1:${b64(iv)}:${b64(new Uint8Array(cipher))}`;
}

export async function decryptLicense(
  secret: string,
  stored: string,
): Promise<string | null> {
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== 'enc' || parts[1] !== 'v1') return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(parts[2]) },
      await aesKey(secret, 'license'),
      unb64(parts[3]),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export const licenseHint = (license: string) => license.slice(-4);

// Integrations (courier, accounting) reuse the same envelope with their own
// scope. The format is shared on purpose: one implementation to review.
export async function encryptSecret(secret: string, value: string) {
  if (!secret || secret.length < 16)
    return fail(
      503,
      'VLLORA_MASTER_SECRET lipsește sau este prea scurt (minim 16 caractere).',
    );
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    cipher = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      await aesKey(secret, 'integration'),
      encoder.encode(value),
    );
  return `enc:v1:${b64(iv)}:${b64(new Uint8Array(cipher))}`;
}

export async function decryptSecret(
  secret: string,
  stored: string,
): Promise<string | null> {
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== 'enc' || parts[1] !== 'v1') return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(parts[2]) },
      await aesKey(secret, 'integration'),
      unb64(parts[3]),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
export const secretHint = (value: string) => value.slice(-4);
