import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { getDefaultAccounts } from "@/lib/settings";
import { buildXlsx } from "@/lib/xlsx-writer";

// Export des fichiers de base (clients, fournisseurs, articles) en CSV,
// Excel (.xlsx) ou format Sage Saari / Sage 100 (texte tabulé ANSI, champs
// CT_* / AR_*, compte collectif SYSCOHADA 411 / 401). Les fichiers produits
// sont relus tels quels par l'import (Paramétrage → Imports).

type Kind = "clients" | "fournisseurs" | "articles";
type Format = "csv" | "excel" | "sage";
type Cell = string | number | null;

const csvCell = (v: Cell, sep: string) => {
  const s = v == null ? "" : typeof v === "number" ? String(v).replace(".", ",") : v;
  return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const { kind: rawKind } = await params;
  const kind = rawKind as Kind;
  const url = new URL(request.url);
  const format = (["csv", "excel", "sage"].includes(url.searchParams.get("format") ?? "") ? url.searchParams.get("format") : "csv") as Format;

  const allowed =
    kind === "clients" ? ctx.can("tiers", "view") || ctx.can("sales", "view")
      : kind === "fournisseurs" ? ctx.can("tiers", "view") || ctx.can("purchases", "view")
        : kind === "articles" ? ctx.can("stock", "view")
          : false;
  if (!allowed) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const companyId = ctx.companyId;
  const accounts = await getDefaultAccounts(companyId);

  let rows: Cell[][];
  if (kind === "clients" || kind === "fournisseurs") {
    const isClient = kind === "clients";
    const list = isClient
      ? await prisma.customer.findMany({ where: { companyId }, orderBy: { code: "asc" } })
      : await prisma.supplier.findMany({ where: { companyId }, orderBy: { code: "asc" } });
    const collectif = isClient ? accounts["sales.customer"] || "411" : accounts["purchases.supplier"] || "401";
    if (format === "sage") {
      rows = [["CT_Num", "CT_Intitule", "CT_Type", "CG_NumPrinc", "CT_Adresse", "CT_Telephone", "CT_EMail", "CT_Encours", "CT_Sommeil"]];
      for (const t of list) {
        rows.push([t.code, t.name, isClient ? 0 : 1, collectif, t.address, t.phone, t.email,
          "creditLimit" in t ? Number(t.creditLimit) : 0, t.isActive ? 0 : 1]);
      }
    } else {
      rows = [isClient
        ? ["code", "nom", "telephone", "email", "adresse", "plafond_credit", "delai_paiement", "type", "actif", "compte_collectif"]
        : ["code", "nom", "telephone", "email", "adresse", "delai_paiement", "actif", "compte_collectif"]];
      for (const t of list) {
        const c = t as typeof t & { creditLimit?: unknown; type?: string };
        rows.push(isClient
          ? [t.code, t.name, t.phone, t.email, t.address, Number(c.creditLimit ?? 0), t.paymentTermsDays, c.type === "PROSPECT" ? "Prospect" : "Client", t.isActive ? "oui" : "non", collectif]
          : [t.code, t.name, t.phone, t.email, t.address, t.paymentTermsDays, t.isActive ? "oui" : "non", collectif]);
      }
    }
  } else if (kind === "articles") {
    const items = await prisma.item.findMany({ where: { companyId }, orderBy: { sku: "asc" } });
    rows = format === "sage"
      ? [["AR_Ref", "AR_Design", "AR_PrixAch", "AR_PrixVen", "AR_Type"], ...items.map((i) => [i.sku, i.name, Number(i.purchasePrice), Number(i.salePrice), i.type === "SERVICE" ? 1 : 0])]
      : [["sku", "nom", "prix_achat", "prix_vente", "stock_min", "type"], ...items.map((i) => [i.sku, i.name, Number(i.purchasePrice), Number(i.salePrice), Number(i.minStock), i.type])];
  } else {
    return NextResponse.json({ error: "Type d'export inconnu." }, { status: 404 });
  }

  await logAudit({
    companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: kind, entityId: format,
    detail: `Export ${kind} (${format}) : ${rows.length - 1} ligne(s)`,
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${kind}-${stamp}`;
  if (format === "excel") {
    const body = buildXlsx(kind, rows);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${base}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  if (format === "sage") {
    // Sage 100 attend un fichier texte tabulé en ANSI (Windows-1252 ≈ latin-1).
    const text = rows.map((r) => r.map((v) => (v == null ? "" : String(v).replace(/[\t\r\n]+/g, " "))).join("\t")).join("\r\n");
    const body = Buffer.from(text.replace(/[^\u0000-ÿ]/g, "?"), "latin1");
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "text/plain; charset=windows-1252",
        "Content-Disposition": `attachment; filename="${base}-sage.txt"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const csv = "﻿" + rows.map((r) => r.map((v) => csvCell(v, ";")).join(";")).join("\r\n");
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${base}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
