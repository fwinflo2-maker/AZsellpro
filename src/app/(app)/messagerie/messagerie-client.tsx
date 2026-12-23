"use client";

import { askConfirm } from "@/lib/dialogs";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { Check, LogOut, MessageSquarePlus, MessagesSquare, Send, UserPlus, Users, X } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { UserAvatar } from "@/components/user-avatar";
import type { ChatPerson, RoomDetail, RoomSummary } from "@/lib/chat";
import {
  chatSnapshotAction, createGroupAction, inviteAction, leaveAction, openDirectAction, respondInviteAction, sendAction,
} from "./actions";

const POLL_MS = 4000;

function when(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

type Panel = null | "direct" | "group" | "invite";

export function MessagerieClient({ meId, people, initialRooms, initialRoomId }: {
  meId: string;
  people: ChatPerson[];
  initialRooms: RoomSummary[];
  initialRoomId: string | null;
}) {
  const [rooms, setRooms] = useState<RoomSummary[]>(initialRooms);
  const [roomId, setRoomId] = useState<string | null>(initialRoomId ?? initialRooms.find((r) => r.myStatus === "ACCEPTED")?.id ?? null);
  const [room, setRoom] = useState<RoomDetail | null>(null);
  const [text, setText] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [groupName, setGroupName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [pending, startTransition] = useTransition();
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const refresh = useCallback(async (id: string | null = roomId) => {
    const res = await chatSnapshotAction(id);
    if (!res.ok) { setError(res.error); return; }
    setRooms(res.data!.rooms);
    setRoom(res.data!.room);
  }, [roomId]);

  useEffect(() => {
    const first = setTimeout(() => void refresh(roomId), 0);
    const t = setInterval(() => void refresh(roomId), POLL_MS);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [roomId, refresh]);

  useEffect(() => {
    const n = room?.messages.length ?? 0;
    if (n !== lastCount.current) bottomRef.current?.scrollIntoView({ behavior: lastCount.current ? "smooth" : "auto" });
    lastCount.current = n;
  }, [room?.messages.length]);

  const invites = rooms.filter((r) => r.myStatus === "INVITED");
  const active = rooms.filter((r) => r.myStatus === "ACCEPTED");
  const candidates = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const inRoom = new Set(panel === "invite" ? room?.members.map((m) => m.id) ?? [] : []);
    return people.filter((p) => !inRoom.has(p.id) && (!q || p.name.toLowerCase().includes(q) || p.role.toLowerCase().includes(q)));
  }, [people, filter, panel, room]);

  function act(fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, after?: (data: unknown) => void) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      after?.(res.data);
      await refresh();
    });
  }

  function openRoom(id: string) {
    setRoomId(id);
    setRoom(null);
    lastCount.current = 0;
    window.history.replaceState(window.history.state, "", `/messagerie?c=${id}`);
  }

  function send(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || !roomId) return;
    setText("");
    act(() => sendAction(roomId, body));
  }

  function closePanel() { setPanel(null); setPicked([]); setGroupName(""); setFilter(""); }

  return (
    <Window domain="general" eyebrow="Communication" title="Messagerie" icon={MessagesSquare}
      subtitle="Discutez avec les membres de votre entreprise, en direct ou en groupe."
      actions={<>
        <button className="btn btn-secondary btn-sm" onClick={() => setPanel("direct")}><MessageSquarePlus size={14} /> Nouveau message</button>
        <button className="btn btn-primary btn-sm" onClick={() => setPanel("group")}><Users size={14} /> Nouveau groupe</button>
      </>}>
      <Flash notice={null} error={error} />

      <div className="chat-layout">
        <aside className="chat-list card">
          {invites.length > 0 && (
            <div className="chat-invites">
              <h3>Invitations</h3>
              {invites.map((r) => (
                <div key={r.id} className="chat-invite">
                  <div><b>{r.title}</b><small>{r.invitedBy ? `Invité par ${r.invitedBy}` : "Invitation"} · {r.memberCount} membre(s)</small></div>
                  <div className="chat-invite-actions">
                    <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => act(() => respondInviteAction(r.id, true), () => openRoom(r.id))}><Check size={13} /> Accepter</button>
                    <button className="btn btn-secondary btn-sm" disabled={pending} onClick={() => act(() => respondInviteAction(r.id, false))}><X size={13} /> Refuser</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <h3>Conversations</h3>
          {active.length === 0 && <p className="chat-empty">Aucune conversation. Lancez-en une avec « Nouveau message ».</p>}
          {active.map((r) => (
            <button key={r.id} className={`chat-room ${r.id === roomId ? "is-on" : ""}`} onClick={() => openRoom(r.id)}>
              <span className="chat-room-icon">{r.isGroup ? <Users size={15} /> : r.title.slice(0, 1).toUpperCase()}</span>
              <span className="chat-room-copy">
                <b>{r.title}</b>
                <small>{r.lastMessage ? `${r.lastMessage.author ? r.lastMessage.author.split(" ")[0] + " : " : ""}${r.lastMessage.body}` : r.isGroup ? `${r.memberCount} membre(s)` : "Nouvelle conversation"}</small>
              </span>
              {r.unread > 0 && <span className="chat-badge">{r.unread}</span>}
            </button>
          ))}
        </aside>

        <section className="chat-main card">
          {!room ? (
            <div className="chat-placeholder"><MessagesSquare size={40} /><p>{roomId ? "Chargement…" : "Choisissez une conversation ou démarrez-en une nouvelle."}</p></div>
          ) : (
            <>
              <header className="chat-head">
                <div>
                  <b>{room.title}</b>
                  <small>{room.isGroup ? `${room.members.filter((m) => m.status === "ACCEPTED").length} membre(s) · ${room.members.filter((m) => m.status === "INVITED").length} invitation(s) en attente` : room.members.find((m) => m.id !== meId)?.role}</small>
                </div>
                {room.isGroup && (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => setShowMembers((v) => !v)} aria-expanded={showMembers}><Users size={13} /> Membres</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => setPanel("invite")}><UserPlus size={13} /> Inviter</button>
                    <button className="btn btn-secondary btn-sm" disabled={pending} onClick={async () => { if (await askConfirm("Quitter ce groupe ?")) act(() => leaveAction(room.id), () => { setRoomId(null); setRoom(null); }); }}><LogOut size={13} /> Quitter</button>
                  </div>
                )}
              </header>
              <div className="chat-body">
                <div className="chat-messages">
                  {room.messages.length === 0 && <p className="chat-empty">Aucun message. Écrivez le premier !</p>}
                  {room.messages.map((m, i) => {
                    const mine = m.userId === meId;
                    const prev = room.messages[i - 1];
                    const showAuthor = !mine && room.isGroup && prev?.userId !== m.userId;
                    return (
                      <div key={m.id} className={`chat-msg ${mine ? "mine" : ""}`}>
                        {showAuthor && <small className="chat-author">{m.author}</small>}
                        <p>{m.body}</p>
                        <time>{when(m.at)}</time>
                      </div>
                    );
                  })}
                  <div ref={bottomRef} />
                </div>
                {showMembers && room.isGroup && (
                  <aside className="chat-members">
                    <h3>Membres du groupe</h3>
                    {room.members.map((m) => (
                      <div key={m.id} className="chat-member">
                        <UserAvatar name={m.name} src={m.avatar} size={30} />
                        <span><b>{m.name}{m.id === meId ? " (vous)" : ""}</b><small>{m.role}{m.memberRole === "OWNER" ? " · créateur" : ""}</small></span>
                        {m.status === "INVITED" && <span className="pill amber"><i />Invité</span>}
                      </div>
                    ))}
                  </aside>
                )}
              </div>
              <form className="chat-input" onSubmit={send}>
                <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Écrire un message…" rows={1}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(e as unknown as FormEvent); } }} />
                <button className="btn btn-primary" disabled={!text.trim()} aria-label="Envoyer"><Send size={15} /></button>
              </form>
            </>
          )}
        </section>
      </div>

      {panel && (
        <div className="modal-backdrop" onClick={closePanel}>
          <div className="modal-card" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h3>{panel === "direct" ? "Nouveau message" : panel === "group" ? "Nouveau groupe" : `Inviter dans « ${room?.title ?? ""} »`}</h3>
                <p>{panel === "direct" ? "Choisissez un collègue." : "Les personnes invitées pourront accepter ou refuser."}</p>
              </div>
              <button className="icon-btn" onClick={closePanel} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              {panel === "group" && (
                <label className="field"><span>Nom du groupe</span>
                  <input style={fieldInput} value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Ex : Équipe caisse Bacongo" autoFocus />
                </label>
              )}
              <input style={{ ...fieldInput, marginTop: 8 }} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Rechercher un membre…" />
              <div className="chat-pick">
                {candidates.length === 0 && <p className="chat-empty">Aucun membre disponible.</p>}
                {candidates.map((p) => panel === "direct" ? (
                  <button key={p.id} className="chat-person" disabled={pending}
                    onClick={() => act(() => openDirectAction(p.id), (id) => { closePanel(); openRoom(id as string); })}>
                    <UserAvatar name={p.name} src={p.avatar} size={30} /><span><b>{p.name}</b><small>{p.role}</small></span>
                  </button>
                ) : (
                  <label key={p.id} className="chat-person">
                    <input type="checkbox" checked={picked.includes(p.id)} onChange={() => setPicked((s) => s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id])} />
                    <UserAvatar name={p.name} src={p.avatar} size={30} /><span><b>{p.name}</b><small>{p.role}</small></span>
                  </label>
                ))}
              </div>
            </div>
            {panel !== "direct" && (
              <footer className="modal-foot">
                <button className="btn btn-secondary" onClick={closePanel}>Annuler</button>
                <button className="btn btn-primary" disabled={pending || !picked.length || (panel === "group" && !groupName.trim())}
                  onClick={() => panel === "group"
                    ? act(() => createGroupAction(groupName, picked), (id) => { closePanel(); openRoom(id as string); })
                    : act(() => inviteAction(room!.id, picked), () => closePanel())}>
                  {panel === "group" ? `Créer et inviter (${picked.length})` : `Inviter (${picked.length})`}
                </button>
              </footer>
            )}
          </div>
        </div>
      )}
    </Window>
  );
}
