import { prisma } from "@/lib/prisma";

export const ANNOUNCEMENT_KEY = "app.announcement";

export interface Announcement {
  text: string;
  level: "info" | "warning";
}

/** Message du superadmin affiché dans l'application de toutes les entreprises. */
export async function getAnnouncement(): Promise<Announcement | null> {
  const row = await prisma.platformSetting.findUnique({ where: { key: ANNOUNCEMENT_KEY }, select: { value: true } });
  const v = row?.value as { text?: unknown; level?: unknown } | null | undefined;
  const text = typeof v?.text === "string" ? v.text.trim() : "";
  return text ? { text, level: v?.level === "warning" ? "warning" : "info" } : null;
}
