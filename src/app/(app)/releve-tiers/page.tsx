import { redirect } from "next/navigation";
import { connection } from "next/server";

export const instant = false;

/** Ancienne adresse du relevé tiers : tout se fait désormais sur /releves. */
export default async function ReleveTiersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  const query = new URLSearchParams();
  for (const key of ["type", "id", "du", "au"]) if (typeof sp[key] === "string") query.set(key, sp[key] as string);
  redirect(`/releves?${query}`);
}
