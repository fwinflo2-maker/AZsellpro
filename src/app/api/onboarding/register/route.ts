import { NextResponse } from "next/server";

// L'inscription publique est supprimée : les entreprises sont créées
// uniquement par le superadmin de la plateforme (/superadmin → Créer une entreprise).
export async function POST() {
  return NextResponse.json(
    { error: "La création d'entreprise est réservée au superadmin de la plateforme. Contactez le support." },
    { status: 403 },
  );
}
