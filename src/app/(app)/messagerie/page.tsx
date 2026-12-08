import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { companyPeople, listRooms } from "@/lib/chat";
import { MessagerieClient } from "./messagerie-client";

export const instant = false;

export default async function MessageriePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) redirect("/connexion");
  const sp = await searchParams;
  const [people, rooms] = await Promise.all([
    companyPeople(ctx.companyId, ctx.dbUser.id),
    listRooms(ctx.companyId, ctx.dbUser.id).catch(() => []),
  ]);
  return (
    <MessagerieClient
      meId={ctx.dbUser.id}
      people={people}
      initialRooms={rooms}
      initialRoomId={typeof sp.c === "string" ? sp.c : null}
    />
  );
}
