// Messagerie interne : conversations directes et groupes entre membres d'une
// même entreprise. Un groupe se rejoint sur invitation (accepter / refuser).

import { isGodReadOnly } from "@/lib/god-readonly";
import { prisma } from "@/lib/prisma";
import { getAvatars } from "@/lib/user-avatar";
import { hiddenUser } from "@/lib/principal-admin";

export type MemberStatus = "INVITED" | "ACCEPTED" | "DECLINED" | "LEFT";

export interface ChatPerson { id: string; name: string; role: string; avatar: string | null }
export interface RoomSummary {
  id: string;
  title: string;
  isGroup: boolean;
  myStatus: MemberStatus;
  myRole: "OWNER" | "MEMBER";
  invitedBy: string | null;
  lastMessage: { body: string; author: string; at: string } | null;
  unread: number;
  memberCount: number;
  updatedAt: string;
}
export interface RoomDetail {
  id: string;
  title: string;
  isGroup: boolean;
  myRole: "OWNER" | "MEMBER";
  members: (ChatPerson & { status: MemberStatus; memberRole: "OWNER" | "MEMBER" })[];
  messages: { id: string; userId: string; author: string; body: string; at: string }[];
}

const MAX_BODY = 4000;

export async function companyPeople(companyId: string, exceptId?: string): Promise<ChatPerson[]> {
  const users = await prisma.user.findMany({
    where: { companyId, isActive: true, ...(exceptId ? { id: { not: exceptId } } : {}), ...hiddenUser },
    select: { id: true, name: true, role: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  const avatars = await getAvatars(companyId, users.map((u) => u.id));
  return users.map((u) => ({ id: u.id, name: u.name, role: u.role.name, avatar: avatars.get(u.id) ?? null }));
}

async function membership(roomId: string, userId: string, companyId: string) {
  const m = await prisma.chatMember.findUnique({ where: { roomId_userId: { roomId, userId } }, include: { room: true } });
  if (!m || m.room.companyId !== companyId) throw new Error("Conversation introuvable.");
  return m;
}

export async function listRooms(companyId: string, userId: string): Promise<RoomSummary[]> {
  const mine = await prisma.chatMember.findMany({
    where: { userId, status: { in: ["INVITED", "ACCEPTED"] }, room: { companyId } },
    include: {
      room: {
        include: {
          members: { where: { status: { in: ["INVITED", "ACCEPTED"] } }, select: { userId: true, status: true } },
          messages: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      },
    },
  });
  const ids = new Set<string>();
  for (const m of mine) {
    m.room.members.forEach((x) => ids.add(x.userId));
    if (m.invitedById) ids.add(m.invitedById);
    m.room.messages.forEach((x) => ids.add(x.userId));
  }
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const unread = await Promise.all(mine.map((m) => m.status === "ACCEPTED"
    ? prisma.chatMessage.count({ where: { roomId: m.roomId, userId: { not: userId }, ...(m.lastReadAt ? { createdAt: { gt: m.lastReadAt } } : {}) } })
    : Promise.resolve(0)));

  return mine.map((m, i) => {
    const r = m.room;
    const other = r.members.find((x) => x.userId !== userId);
    const last = r.messages[0];
    return {
      id: r.id,
      title: r.isGroup ? (r.name ?? "Groupe") : (other ? names.get(other.userId) ?? "Collègue" : "Conversation"),
      isGroup: r.isGroup,
      myStatus: m.status as MemberStatus,
      myRole: (m.role === "OWNER" ? "OWNER" : "MEMBER") as "OWNER" | "MEMBER",
      invitedBy: m.invitedById ? names.get(m.invitedById) ?? null : null,
      lastMessage: last ? { body: last.body.slice(0, 120), author: names.get(last.userId) ?? "", at: last.createdAt.toISOString() } : null,
      unread: unread[i],
      memberCount: r.members.filter((x) => x.status === "ACCEPTED").length,
      updatedAt: (last?.createdAt ?? r.updatedAt).toISOString(),
    };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getRoom(companyId: string, userId: string, roomId: string): Promise<RoomDetail> {
  const me = await membership(roomId, userId, companyId);
  if (me.status !== "ACCEPTED") throw new Error("Acceptez l'invitation pour voir cette conversation.");
  const [members, messages] = await Promise.all([
    prisma.chatMember.findMany({ where: { roomId, status: { in: ["INVITED", "ACCEPTED"] } }, orderBy: { createdAt: "asc" } }),
    prisma.chatMessage.findMany({ where: { roomId }, orderBy: { createdAt: "desc" }, take: 150 }),
  ]);
  const people = await prisma.user.findMany({
    where: { id: { in: [...new Set([...members.map((m) => m.userId), ...messages.map((m) => m.userId)])] } },
    select: { id: true, name: true, role: { select: { name: true } } },
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  const avatars = await getAvatars(companyId, people.map((p) => p.id));
  if (!(await isGodReadOnly())) await prisma.chatMember.update({ where: { id: me.id }, data: { lastReadAt: new Date() } });
  const other = members.find((m) => m.userId !== userId);
  return {
    id: roomId,
    title: me.room.isGroup ? (me.room.name ?? "Groupe") : (other ? byId.get(other.userId)?.name ?? "Collègue" : "Conversation"),
    isGroup: me.room.isGroup,
    myRole: (me.role === "OWNER" ? "OWNER" : "MEMBER") as "OWNER" | "MEMBER",
    members: members.map((m) => ({
      id: m.userId,
      name: byId.get(m.userId)?.name ?? "—",
      role: byId.get(m.userId)?.role.name ?? "",
      avatar: avatars.get(m.userId) ?? null,
      status: m.status as MemberStatus,
      memberRole: m.role === "OWNER" ? "OWNER" : "MEMBER",
    })),
    messages: messages.reverse().map((m) => ({
      id: m.id, userId: m.userId, author: byId.get(m.userId)?.name ?? "—", body: m.body, at: m.createdAt.toISOString(),
    })),
  };
}

async function assertColleagues(companyId: string, ids: string[]) {
  const n = await prisma.user.count({ where: { companyId, isActive: true, id: { in: ids }, ...hiddenUser } });
  if (n !== new Set(ids).size) throw new Error("Membre introuvable dans l'entreprise.");
}

/** Conversation directe : réutilisée si elle existe déjà. */
export async function openDirect(companyId: string, userId: string, otherId: string): Promise<string> {
  if (otherId === userId) throw new Error("Choisissez un autre membre.");
  await assertColleagues(companyId, [otherId]);
  const existing = await prisma.chatRoom.findFirst({
    where: { companyId, isGroup: false, AND: [{ members: { some: { userId } } }, { members: { some: { userId: otherId } } }] },
    select: { id: true },
  });
  if (existing) {
    await prisma.chatMember.updateMany({ where: { roomId: existing.id, userId }, data: { status: "ACCEPTED" } });
    return existing.id;
  }
  const room = await prisma.chatRoom.create({
    data: {
      companyId, isGroup: false, createdById: userId,
      members: { create: [{ userId, status: "ACCEPTED", role: "OWNER" }, { userId: otherId, status: "ACCEPTED", role: "MEMBER", invitedById: userId }] },
    },
  });
  return room.id;
}

export async function createGroup(companyId: string, userId: string, name: string, memberIds: string[]): Promise<string> {
  const title = name.trim().slice(0, 80);
  if (!title) throw new Error("Donnez un nom au groupe.");
  const others = [...new Set(memberIds.filter((id) => id !== userId))];
  if (!others.length) throw new Error("Invitez au moins un membre.");
  await assertColleagues(companyId, others);
  const room = await prisma.chatRoom.create({
    data: {
      companyId, isGroup: true, name: title, createdById: userId,
      members: { create: [{ userId, status: "ACCEPTED", role: "OWNER" }, ...others.map((id) => ({ userId: id, status: "INVITED", role: "MEMBER", invitedById: userId }))] },
    },
  });
  await notifyInvites(companyId, others, title, userId);
  return room.id;
}

async function notifyInvites(companyId: string, userIds: string[], groupName: string, inviterId: string) {
  const inviter = await prisma.user.findUnique({ where: { id: inviterId }, select: { name: true } });
  await prisma.notification.createMany({
    data: userIds.map((u) => ({
      companyId, userId: u, type: "info",
      title: `Invitation au groupe « ${groupName} »`,
      body: `${inviter?.name ?? "Un collègue"} vous invite à rejoindre ce groupe de discussion.`,
      href: "/messagerie",
    })),
  }).catch(() => undefined);
}

export async function inviteMembers(companyId: string, userId: string, roomId: string, memberIds: string[]) {
  const me = await membership(roomId, userId, companyId);
  if (!me.room.isGroup) throw new Error("Seuls les groupes acceptent des invitations.");
  if (me.status !== "ACCEPTED") throw new Error("Vous ne faites pas partie de ce groupe.");
  const ids = [...new Set(memberIds)].filter((id) => id !== userId);
  if (!ids.length) return;
  await assertColleagues(companyId, ids);
  for (const id of ids) {
    await prisma.chatMember.upsert({
      where: { roomId_userId: { roomId, userId: id } },
      create: { roomId, userId: id, status: "INVITED", invitedById: userId },
      update: { status: "INVITED", invitedById: userId },
    });
  }
  await notifyInvites(companyId, ids, me.room.name ?? "Groupe", userId);
}

export async function respondInvite(companyId: string, userId: string, roomId: string, accept: boolean) {
  const me = await membership(roomId, userId, companyId);
  if (me.status !== "INVITED") throw new Error("Aucune invitation en attente.");
  await prisma.chatMember.update({ where: { id: me.id }, data: { status: accept ? "ACCEPTED" : "DECLINED", lastReadAt: accept ? null : undefined } });
}

export async function leaveRoom(companyId: string, userId: string, roomId: string) {
  const me = await membership(roomId, userId, companyId);
  await prisma.chatMember.update({ where: { id: me.id }, data: { status: "LEFT" } });
}

export async function sendMessage(companyId: string, userId: string, roomId: string, body: string) {
  const text = body.trim().slice(0, MAX_BODY);
  if (!text) throw new Error("Message vide.");
  const me = await membership(roomId, userId, companyId);
  if (me.status !== "ACCEPTED") throw new Error("Vous ne faites pas partie de cette conversation.");
  const now = new Date();
  await prisma.$transaction([
    prisma.chatMessage.create({ data: { roomId, userId, body: text, createdAt: now } }),
    prisma.chatRoom.update({ where: { id: roomId }, data: { updatedAt: now } }),
    prisma.chatMember.update({ where: { id: me.id }, data: { lastReadAt: now } }),
  ]);
}

/** Messages non lus + invitations en attente (bienvenue, barre de menus). */
export async function chatUnread(companyId: string, userId: string): Promise<{ messages: number; invites: number }> {
  try {
    const mine = await prisma.chatMember.findMany({ where: { userId, status: { in: ["INVITED", "ACCEPTED"] }, room: { companyId } }, select: { roomId: true, status: true, lastReadAt: true } });
    const invites = mine.filter((m) => m.status === "INVITED").length;
    const counts = await Promise.all(mine.filter((m) => m.status === "ACCEPTED").map((m) =>
      prisma.chatMessage.count({ where: { roomId: m.roomId, userId: { not: userId }, ...(m.lastReadAt ? { createdAt: { gt: m.lastReadAt } } : {}) } })));
    return { messages: counts.reduce((a, b) => a + b, 0), invites };
  } catch {
    return { messages: 0, invites: 0 }; // tables pas encore créées
  }
}
