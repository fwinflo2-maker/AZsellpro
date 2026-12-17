// Détourage du logo d'entreprise pour les documents (PDF, impression, tickets,
// portail) : le fond blanc devient transparent, les marges vides sont rognées
// et un fin liseré clair suit le contour pour que le logo reste lisible sur le
// bandeau orange. Calculé à la lecture : le logo enregistré n'est pas modifié.

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_SIDE = 900;
const CUT_PREFIX = "data:image/png;azcut=1;base64,";
const cache = new Map<string, Promise<Buffer | null>>();

async function readSource(logoUrl: string): Promise<Buffer | null> {
  if (logoUrl.startsWith("data:image/")) {
    const b64 = logoUrl.split(",")[1];
    return b64 ? Buffer.from(b64, "base64") : null;
  }
  if (logoUrl.startsWith("/")) {
    try {
      return await fs.readFile(path.join(process.cwd(), "public", logoUrl));
    } catch {
      return null;
    }
  }
  return null;
}

export async function cutoutImage(source: Buffer): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(source)
    .rotate()
    .resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, N = W * H;

  const whiteness = (i: number) => Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const isBg = (i: number) => {
    if (data[i * 4 + 3] < 16) return true;
    const min = whiteness(i);
    return min >= 228 && Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) - min <= 26;
  };

  const border: number[] = [];
  for (let x = 0; x < W; x++) border.push(x, (H - 1) * W + x);
  for (let y = 1; y < H - 1; y++) border.push(y * W, y * W + W - 1);
  // Logo sur un fond de couleur (ou photo) : rien à détourer, on le garde tel quel.
  const hasWhiteGround = border.filter(isBg).length >= border.length * 0.6;

  const clear = new Uint8Array(N);
  if (hasWhiteGround) {
    const seen = new Uint8Array(N);
    const queue = new Int32Array(N);
    const fill = (seeds: number[], accept: (i: number) => boolean): number => {
      let head = 0, tail = 0;
      for (const s of seeds) {
        if (!seen[s] && accept(s)) { seen[s] = 1; queue[tail++] = s; }
      }
      while (head < tail) {
        const i = queue[head++], x = i % W;
        const next = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W];
        for (const j of next) {
          if (j >= 0 && j < N && !seen[j] && accept(j)) { seen[j] = 1; queue[tail++] = j; }
        }
      }
      return tail;
    };

    let n = fill(border, isBg);
    for (let k = 0; k < n; k++) clear[queue[k]] = 1;
    // Blancs enfermés (intérieur des lettres) : retirés aussi, sauf les petits reflets.
    const pure = (i: number) => whiteness(i) >= 243;
    for (let i = 0; i < N; i++) {
      if (seen[i] || !pure(i)) continue;
      n = fill([i], pure);
      if (n >= N * 0.00012) for (let k = 0; k < n; k++) clear[queue[k]] = 1;
    }

    for (let i = 0; i < N; i++) {
      if (clear[i]) { data[i * 4 + 3] = 0; continue; }
      // Frange d'anticrénelage au bord de la découpe.
      const x = i % W;
      const edge = (x > 0 && clear[i - 1]) || (x < W - 1 && clear[i + 1]) || (i >= W && clear[i - W]) || (i + W < N && clear[i + W]);
      const min = whiteness(i);
      if (edge && min > 170) data[i * 4 + 3] = Math.min(data[i * 4 + 3], Math.max(40, Math.round(((245 - min) / 75) * 255)));
    }
  }

  let x0 = W, y0 = H, x1 = -1, y1 = -1, transparent = 0;
  for (let i = 0; i < N; i++) {
    if (data[i * 4 + 3] < 16) { transparent++; continue; }
    const x = i % W, y = (i - x) / W;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const raw = { width: W, height: H, channels: 4 as const };
  if (x1 < 0 || transparent < N * 0.02) return sharp(source).rotate().png().toBuffer();

  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const r = Math.max(2, Math.round(Math.max(w, h) * 0.009));
  const pad = r + 2;
  const art = await sharp(data, { raw })
    .extract({ left: x0, top: y0, width: w, height: h })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const size = { width: art.info.width, height: art.info.height };

  // Liseré : silhouette élargie (flou puis seuil), remplie de blanc sous le logo.
  const alpha = Buffer.alloc(size.width * size.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = art.data[i * 4 + 3];
  const grown = await sharp(alpha, { raw: { ...size, channels: 1 } })
    .blur(r)
    .linear(7, -90)
    .toColourspace("b-w")
    .raw()
    .toBuffer();
  const halo = Buffer.alloc(alpha.length * 4, 255);
  for (let i = 0; i < alpha.length; i++) halo[i * 4 + 3] = Math.round(grown[i] * 0.95);

  return sharp(halo, { raw: { ...size, channels: 4 } })
    .composite([{ input: art.data, raw: { ...size, channels: 4 } }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** PNG détouré du logo, ou null s'il est illisible ou distant. */
export function logoPngBuffer(logoUrl: string | null | undefined): Promise<Buffer | null> {
  if (!logoUrl) return Promise.resolve(null);
  const key = createHash("sha1").update(logoUrl).digest("hex");
  let hit = cache.get(key);
  if (!hit) {
    hit = readSource(logoUrl).then(async (src) => {
      if (!src) return null;
      if (logoUrl.startsWith(CUT_PREFIX)) return src;
      try {
        return await cutoutImage(src);
      } catch (e) {
        console.error("Détourage du logo impossible :", e);
        return src;
      }
    });
    if (cache.size > 100) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

/** Même logo, en data URL pour les pages (impression, ticket, portail). */
export async function logoDisplayUrl(logoUrl: string | null | undefined): Promise<string | null> {
  if (!logoUrl) return null;
  if (!logoUrl.startsWith("data:image/") || logoUrl.startsWith("data:image/svg")) return logoUrl;
  const png = await logoPngBuffer(logoUrl);
  if (!png || png.subarray(1, 4).toString("latin1") !== "PNG") return logoUrl;
  return `${CUT_PREFIX}${png.toString("base64")}`;
}
