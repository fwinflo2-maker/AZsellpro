"use server";

import { getSessionContext } from "@/lib/session";
import {
  createGroup, getRoom, inviteMembers, leaveRoom, listRooms, openDirect, respondInvite, sendMessage,
  type RoomDetail, type RoomSummary,
} from "@/lib/chat";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

async function me() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) throw new Error("Session expirée.");
  return { companyId: ctx.companyId, userId: ctx.dbUser.id };
}

async function run<T>(fn: (u: { companyId: string; userId: string }) => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn(await me()) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Rafraîchissement périodique : liste des conversations + conversation ouverte. */
export async function chatSnapshotAction(roomId: string | null): Promise<Result<{ rooms: RoomSummary[]; room: RoomDetail | null }>> {
  return run(async ({ companyId, userId }) => {
    const rooms = await listRooms(companyId, userId);
    const open = roomId && rooms.some((r) => r.id === roomId && r.myStatus === "ACCEPTED");
    return { rooms, room: open ? await getRoom(companyId, userId, roomId!) : null };
  });
}

export async function openDirectAction(otherId: string) {
  return run(({ companyId, userId }) => openDirect(companyId, userId, otherId));
}
export async function createGroupAction(name: string, memberIds: string[]) {
  return run(({ companyId, userId }) => createGroup(companyId, userId, name, memberIds));
}
export async function inviteAction(roomId: string, memberIds: string[]) {
  return run(({ companyId, userId }) => inviteMembers(companyId, userId, roomId, memberIds));
}
export async function respondInviteAction(roomId: string, accept: boolean) {
  return run(({ companyId, userId }) => respondInvite(companyId, userId, roomId, accept));
}
export async function leaveAction(roomId: string) {
  return run(({ companyId, userId }) => leaveRoom(companyId, userId, roomId));
}
export async function sendAction(roomId: string, body: string) {
  return run(({ companyId, userId }) => sendMessage(companyId, userId, roomId, body));
}
