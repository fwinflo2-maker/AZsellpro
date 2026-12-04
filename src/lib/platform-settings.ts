import { prisma } from "@/lib/prisma";

/**
 * Paramètres globaux de la plateforme (hors tenant).
 * Stockés dans `platform_settings` (clé/valeur JSON), modifiables par le superadmin.
 */
export interface PlatformSettings {
  /** Autorise la création publique d'entreprise via /connexion. */
  onboardingEnabled: boolean;
  /** Devise appliquée aux nouvelles entreprises (ex. XAF). */
  defaultCurrency: string;
  /** Pays appliqué aux nouvelles entreprises (ex. CG). */
  defaultCountry: string;
  /** Nombre maximum d'agences/sites créées à l'inscription. */
  maxAgencies: number;
  /** Bandeau affiché sur la page de connexion (vide = masqué). */
  loginBanner: string;
}

export const PLATFORM_SETTING_DEFAULTS: PlatformSettings = {
  onboardingEnabled: true,
  defaultCurrency: "XAF",
  defaultCountry: "CG",
  maxAgencies: 10,
  loginBanner: "",
};

const KEYS = {
  onboardingEnabled: "onboarding.enabled",
  defaultCurrency: "onboarding.default_currency",
  defaultCountry: "onboarding.default_country",
  maxAgencies: "onboarding.max_agencies",
  loginBanner: "login.banner",
} as const;

function asBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return fallback;
}

function asStr(v: unknown, fallback: string): string {
  return typeof v === "string" && v.trim() ? v.trim() : fallback;
}

function asNum(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export async function getPlatformSettings(): Promise<PlatformSettings> {
  const rows = await prisma.platformSetting.findMany({ select: { key: true, value: true } });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    onboardingEnabled: asBool(map.get(KEYS.onboardingEnabled), PLATFORM_SETTING_DEFAULTS.onboardingEnabled),
    defaultCurrency: asStr(map.get(KEYS.defaultCurrency), PLATFORM_SETTING_DEFAULTS.defaultCurrency).toUpperCase(),
    defaultCountry: asStr(map.get(KEYS.defaultCountry), PLATFORM_SETTING_DEFAULTS.defaultCountry).toUpperCase(),
    maxAgencies: Math.max(1, Math.min(50, asNum(map.get(KEYS.maxAgencies), PLATFORM_SETTING_DEFAULTS.maxAgencies))),
    loginBanner: asStr(map.get(KEYS.loginBanner), PLATFORM_SETTING_DEFAULTS.loginBanner),
  };
}

export async function getPlatformSetting(key: string): Promise<unknown> {
  const row = await prisma.platformSetting.findUnique({ where: { key }, select: { value: true } });
  return row?.value ?? null;
}

export async function setPlatformSettings(
  patch: Partial<PlatformSettings>,
  updatedBy?: string | null,
): Promise<void> {
  const entries: { key: string; value: unknown }[] = [];
  if (patch.onboardingEnabled !== undefined) entries.push({ key: KEYS.onboardingEnabled, value: patch.onboardingEnabled });
  if (patch.defaultCurrency !== undefined) entries.push({ key: KEYS.defaultCurrency, value: patch.defaultCurrency.toUpperCase() });
  if (patch.defaultCountry !== undefined) entries.push({ key: KEYS.defaultCountry, value: patch.defaultCountry.toUpperCase() });
  if (patch.maxAgencies !== undefined) {
    entries.push({ key: KEYS.maxAgencies, value: Math.max(1, Math.min(50, Math.round(patch.maxAgencies))) });
  }
  if (patch.loginBanner !== undefined) entries.push({ key: KEYS.loginBanner, value: patch.loginBanner.trim() });
  if (entries.length === 0) return;
  await prisma.$transaction(
    entries.map((e) =>
      prisma.platformSetting.upsert({
        where: { key: e.key },
        create: { key: e.key, value: e.value as never, updatedBy: updatedBy ?? null },
        update: { value: e.value as never, updatedBy: updatedBy ?? null },
      }),
    ),
  );
}
