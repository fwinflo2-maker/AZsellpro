// Limitation de débit en mémoire (fenêtre glissante) — protège les routes
// d'authentification et d'inscription contre le brute-force.

interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();
let lastSweep = 0;

function sweep(now: number, maxAgeMs: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.hits.length === 0 || bucket.hits[bucket.hits.length - 1] < now - maxAgeMs) {
      buckets.delete(key);
    }
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Vérifie et enregistre une tentative sur `key`.
 * @param key Identifiant du seau (ex. `login:ip:email`).
 * @param maxHits Nombre maximal de tentatives sur la fenêtre.
 * @param windowMs Durée de la fenêtre en millisecondes.
 */
export function checkRateLimit(key: string, maxHits = 8, windowMs = 10 * 60_000, now = Date.now()): RateLimitResult {
  sweep(now, windowMs);
  const cutoff = now - windowMs;
  const bucket = buckets.get(key) ?? { hits: [] };
  bucket.hits = bucket.hits.filter((ts) => ts > cutoff);

  if (bucket.hits.length >= maxHits) {
    const oldest = bucket.hits[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, bucket);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  bucket.hits.push(now);
  buckets.set(key, bucket);
  return { allowed: true, remaining: Math.max(0, maxHits - bucket.hits.length), retryAfterSeconds: 0 };
}

/** Vérifie sans consommer (utile pour ne compter que les échecs si souhaité). */
export function peekRateLimit(key: string, maxHits = 8, windowMs = 10 * 60_000, now = Date.now()): RateLimitResult {
  const cutoff = now - windowMs;
  const bucket = buckets.get(key);
  if (!bucket) return { allowed: true, remaining: maxHits, retryAfterSeconds: 0 };
  const recent = bucket.hits.filter((ts) => ts > cutoff);
  if (recent.length >= maxHits) {
    const oldest = recent[0] ?? now;
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }
  return { allowed: true, remaining: Math.max(0, maxHits - recent.length), retryAfterSeconds: 0 };
}

export function resetRateLimit(key: string) {
  buckets.delete(key);
}
