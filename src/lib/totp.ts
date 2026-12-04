// TOTP RFC 6238 (HMAC-SHA1, pas de 30 s, 6 chiffres) — implémentation native
// Node pour la double authentification (PROMPT D §1). Aucune dépendance.

import crypto from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("Secret TOTP invalide (base32).");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", secret).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

/** Code TOTP courant pour un secret base32. */
export function totpCode(secretBase32: string, at: Date = new Date()): string {
  const counter = Math.floor(at.getTime() / 1000 / 30);
  return hotp(base32Decode(secretBase32), counter);
}

/** Vérifie un code saisi (tolérance ±1 pas de 30 s pour la dérive d'horloge). */
export function verifyTotp(secretBase32: string, code: string, at: Date = new Date()): boolean {
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return false;
  const counter = Math.floor(at.getTime() / 1000 / 30);
  const secret = base32Decode(secretBase32);
  for (const drift of [-1, 0, 1]) {
    if (hotp(secret, counter + drift) === clean) return true;
  }
  return false;
}

/** Nouveau secret aléatoire (20 octets → base32, standard otpauth). */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/** URL otpauth:// à afficher en QR code côté client. */
export function otpauthUrl(secret: string, account: string, issuer = "AZsellpro+"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;
}

/** Codes de secours : 8 codes aléatoires lisibles, retournés en clair une fois. */
export function generateBackupCodes(count = 8): string[] {
  return Array.from({ length: count }, () =>
    crypto.randomBytes(5).toString("hex").toUpperCase().replace(/(.{5})(?=.)/g, "$1-"),
  );
}

export function hashBackupCode(code: string): string {
  return crypto.createHash("sha256").update(code.toUpperCase().replace(/-/g, "")).digest("hex");
}
