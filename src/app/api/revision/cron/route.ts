import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { runRevision } from "@/lib/revision/store";

/**
 * Exécution planifiée des contrôles de révision (trigger SCHEDULED).
 *
 * À planifier côté serveur (Task Scheduler, cron Hostinger, etc.) :
 *   POST /api/revision/cron
 *   Authorization: Bearer <CRON_SECRET>
 *
 * CRON_SECRET doit être défini dans .env. Sans secret configuré, la route
 * refuse tout appel (fail closed).
 */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET non configuré" }, { status: 503 });
  }
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  const companies = await prisma.company.findMany({ select: { id: true, name: true } });
  const results = [];
  for (const c of companies) {
    try {
      const r = await runRevision(c.id, null, "SCHEDULED");
      results.push({ company: c.name, ...r });
    } catch (e) {
      results.push({ company: c.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return NextResponse.json({ ranAt: new Date().toISOString(), results });
}
