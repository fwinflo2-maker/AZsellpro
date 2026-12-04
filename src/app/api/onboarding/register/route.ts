import { NextResponse } from "next/server";
import { hashOnboardingPassword, provisionCompany, validateOnboarding } from "@/lib/onboarding";
import { getPlatformSettings } from "@/lib/platform-settings";

export async function POST(request: Request) {
  const settings = await getPlatformSettings();
  if (!settings.onboardingEnabled) {
    return NextResponse.json({ error: "Les inscriptions sont temporairement fermées. Contactez le support." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const input = {
    companyName: String(body.companyName ?? ""),
    legalForm: body.legalForm ? String(body.legalForm) : undefined,
    taxId: body.taxId ? String(body.taxId) : undefined,
    rccm: body.rccm ? String(body.rccm) : undefined,
    shareCapital: body.shareCapital == null || body.shareCapital === "" ? null : Number(body.shareCapital),
    address: body.address ? String(body.address) : undefined,
    phone: body.phone ? String(body.phone) : undefined,
    email: body.email ? String(body.email) : undefined,
    adminName: String(body.adminName ?? ""),
    adminEmail: String(body.adminEmail ?? ""),
    adminPassword: String(body.adminPassword ?? ""),
    agencies: Array.isArray(body.agencies) ? body.agencies : [],
  };

  const invalid = validateOnboarding(input);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  if (input.agencies.length > settings.maxAgencies) {
    return NextResponse.json({ error: `Maximum ${settings.maxAgencies} agence(s)/site(s) par enregistrement.` }, { status: 400 });
  }

  try {
    const adminPasswordHash = await hashOnboardingPassword(input.adminPassword);
    const result = await provisionCompany({
      ...input,
      adminPasswordHash,
      agencies: input.agencies.map((a) => ({
        name: String(a?.name ?? ""),
        code: a?.code ? String(a.code) : undefined,
        type: a?.type ? String(a.type) : undefined,
        address: a?.address ? String(a.address) : undefined,
        phone: a?.phone ? String(a.phone) : undefined,
      })),
    });
    return NextResponse.json({ ok: true, email: input.adminEmail.trim().toLowerCase(), companyId: result.companyId });
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (message === "EMAIL_USED") {
      return NextResponse.json({ error: "Cet email est déjà utilisé par un compte." }, { status: 409 });
    }
    return NextResponse.json({ error: "Enregistrement impossible. Réessayez." }, { status: 500 });
  }
}
