"use client";

// Azi — petit robot assistant flottant (bas droite). Répond via /api/assistant
// (Groq, contexte borné aux droits de l'utilisateur), recherche internet en option.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Globe, RotateCcw, SendHorizontal, ThumbsDown, ThumbsUp, X } from "lucide-react";

interface Msg { role: "user" | "assistant"; content: string; error?: boolean; logId?: string | null; fb?: 1 | -1 }

const STORE = "azp_assistant_history";

const SUGGESTIONS: { match: RegExp; items: string[] }[] = [
  { match: /^\/(direction|administration|espace|dashboard)/, items: ["Fais-moi un résumé commercial du mois", "Quelle agence vend le plus ?", "Comment lire la performance des équipes ?"] },
  { match: /^\/ventes/, items: ["Comment créer une facture ?", "Comment transformer un devis en facture ?", "Comment faire un avoir ?"] },
  { match: /^\/caisses/, items: ["Comment ouvrir et clôturer une caisse ?", "Que faire en cas d'écart de caisse ?"] },
  { match: /^\/(stocks|articles|inventaires|transferts|ajustements)/, items: ["Comment faire un inventaire ?", "Comment transférer du stock entre agences ?"] },
  { match: /^\/comptabilite/, items: ["Explique-moi le lettrage", "Comment sortir la balance SYSCOHADA ?"] },
];
const DEFAULT_SUGGESTIONS = ["Que puis-je faire dans le logiciel ?", "Comment fonctionne la messagerie ?", "Comment changer mon mot de passe ?"];

/** Rendu minimal : **gras**, [lien](/chemin), listes et paragraphes. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      const href = m[2];
      out.push(href.startsWith("/")
        ? <Link key={`${key}-${i++}`} href={href}>{m[1]}</Link>
        : /^https?:\/\//.test(href)
          ? <a key={`${key}-${i++}`} href={href} target="_blank" rel="noopener noreferrer">{m[1]}</a>
          : m[1]);
    } else {
      out.push(<b key={`${key}-${i++}`}>{m[3]}</b>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Rich({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  return (
    <>
      {blocks.map((b, bi) => {
        const lines = b.split("\n").filter((l) => l.trim());
        const isList = lines.length > 0 && lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l));
        if (isList) {
          const ordered = /^\s*\d/.test(lines[0]);
          const items = lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""), `${bi}-${li}`)}</li>);
          return ordered ? <ol key={bi}>{items}</ol> : <ul key={bi}>{items}</ul>;
        }
        return (
          <p key={bi}>
            {lines.map((l, li) => (
              <Fragment key={li}>{li > 0 && <br />}{inline(l.replace(/^#+\s*/, ""), `${bi}-${li}`)}</Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}

export function RobotFace({ talking = false }: { talking?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={`azi-bot ${talking ? "is-talking" : ""}`} aria-hidden="true">
      <line x1="32" y1="6" x2="32" y2="14" className="azi-antenna" />
      <circle cx="32" cy="5" r="3.2" className="azi-bulb" />
      <rect x="10" y="14" width="44" height="34" rx="12" className="azi-head" />
      <rect x="16" y="21" width="32" height="18" rx="8" className="azi-screen" />
      <g className="azi-eyes">
        <ellipse cx="25" cy="29" rx="3.4" ry="3.8" />
        <ellipse cx="39" cy="29" rx="3.4" ry="3.8" />
      </g>
      <path d="M26 35 Q32 39 38 35" className="azi-mouth" />
      <rect x="5" y="26" width="5" height="11" rx="2.5" className="azi-ear" />
      <rect x="54" y="26" width="5" height="11" rx="2.5" className="azi-ear" />
      <rect x="22" y="48" width="20" height="9" rx="4" className="azi-neck" />
    </svg>
  );
}

export function AssistantRobot({ firstName }: { firstName: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [web, setWeb] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const restore = setTimeout(() => {
      try {
        const raw = sessionStorage.getItem(STORE);
        if (raw) setMsgs(JSON.parse(raw) as Msg[]);
      } catch { /* ignore */ }
    }, 0);
    const hintTimer = localStorage.getItem("azp_assistant_seen") ? undefined : setTimeout(() => setHint(true), 2500);
    return () => { clearTimeout(restore); if (hintTimer) clearTimeout(hintTimer); };
  }, []);

  useEffect(() => {
    try { sessionStorage.setItem(STORE, JSON.stringify(msgs.slice(-30))); } catch { /* ignore */ }
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, busy]);

  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);

  function toggle() {
    setOpen((o) => !o);
    setHint(false);
    localStorage.setItem("azp_assistant_seen", "1");
  }

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const next: Msg[] = [...msgs.filter((m) => !m.error), { role: "user", content: q }];
    setMsgs(next);
    setText("");
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })), path: pathname, web }),
      });
      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string; logId?: string | null };
      setMsgs((m) => [...m, data.reply
        ? { role: "assistant", content: data.reply, logId: data.logId ?? null }
        : { role: "assistant", content: data.error ?? "Je n'arrive pas à répondre pour le moment.", error: true }]);
    } catch {
      setMsgs((m) => [...m, { role: "assistant", content: "Connexion impossible. Vérifiez votre accès internet.", error: true }]);
    } finally {
      setBusy(false);
    }
  }

  /** Avis « utile / pas utile » : enregistré dans le journal des questions (administration). */
  function rate(index: number, value: 1 | -1) {
    const id = msgs[index]?.logId;
    if (!id || msgs[index].fb) return;
    setMsgs((m) => m.map((x, i) => (i === index ? { ...x, fb: value } : x)));
    void fetch("/api/assistant/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, value }) }).catch(() => undefined);
  }

  function submit(e: FormEvent) { e.preventDefault(); void ask(text); }

  // Ouverture depuis le reste de l'interface (bandeau de bienvenue…) :
  // window.dispatchEvent(new CustomEvent("azi:ask", { detail: { question } })).
  const askRef = useRef(ask);
  useEffect(() => { askRef.current = ask; });
  useEffect(() => {
    const onAsk = (e: Event) => {
      const q = (e as CustomEvent<{ question?: string }>).detail?.question;
      setOpen(true);
      setHint(false);
      localStorage.setItem("azp_assistant_seen", "1");
      if (q) void askRef.current(q);
    };
    window.addEventListener("azi:ask", onAsk);
    return () => window.removeEventListener("azi:ask", onAsk);
  }, []);

  const suggestions = SUGGESTIONS.find((s) => s.match.test(pathname))?.items ?? DEFAULT_SUGGESTIONS;

  return (
    <div className="azi" data-no-busy>
      {open && (
        <section className="azi-panel" role="dialog" aria-label="Assistant Azi">
          <header className="azi-head-bar">
            <RobotFace talking={busy} />
            <div><b>Azi</b><small>{busy ? "réfléchit…" : "Votre assistant AZsellpro+"}</small></div>
            <button className="azi-icon" onClick={() => setMsgs([])} title="Nouvelle conversation" aria-label="Nouvelle conversation"><RotateCcw size={15} /></button>
            <button className="azi-icon" onClick={toggle} aria-label="Fermer"><X size={16} /></button>
          </header>
          <div className="azi-thread">
            {msgs.length === 0 && (
              <div className="azi-msg bot">
                <p>Bonjour {firstName} ! Je suis <b>Azi</b>. Je vous explique les fonctions du logiciel, je vous guide pas à pas et je peux chercher sur internet pour les questions plus poussées.</p>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={`azi-msg ${m.role === "user" ? "me" : "bot"} ${m.error ? "err" : ""}`}>
                {m.role === "user" ? <p>{m.content}</p> : <Rich text={m.content} />}
                {m.role === "assistant" && m.logId && !m.error && (
                  <div className="azi-rate" aria-label="Cette réponse vous a-t-elle aidé ?">
                    {m.fb ? <span>{m.fb === 1 ? "Merci !" : "Merci, nous allons l'améliorer."}</span> : (
                      <>
                        <span>Utile ?</span>
                        <button type="button" onClick={() => rate(i, 1)} aria-label="Réponse utile"><ThumbsUp size={13} /></button>
                        <button type="button" onClick={() => rate(i, -1)} aria-label="Réponse inutile"><ThumbsDown size={13} /></button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="azi-msg bot azi-typing"><i /><i /><i /></div>}
            {msgs.length === 0 && (
              <div className="azi-suggest">
                {suggestions.map((s) => <button key={s} onClick={() => void ask(s)}>{s}</button>)}
              </div>
            )}
            <div ref={bottomRef} />
          </div>
          <form className="azi-input" onSubmit={submit}>
            <button type="button" className={`azi-web ${web ? "is-on" : ""}`} onClick={() => setWeb((w) => !w)}
              title={web ? "Recherche internet activée (encyclopédie)" : "Activer la recherche internet (encyclopédie)"} aria-pressed={web}>
              <Globe size={15} />
            </button>
            <textarea ref={inputRef} rows={1} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000}
              placeholder={web ? "Question (recherche internet)…" : "Posez votre question…"}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(text); } }} />
            <button type="submit" className="azi-send" disabled={!text.trim() || busy} aria-label="Envoyer"><SendHorizontal size={15} /></button>
          </form>
        </section>
      )}
      {hint && !open && <button className="azi-hint" onClick={toggle}>Besoin d&apos;aide ? Je suis Azi 👋</button>}
      <button className={`azi-fab ${open ? "is-open" : ""}`} onClick={toggle} aria-label={open ? "Fermer l'assistant" : "Ouvrir l'assistant Azi"} aria-expanded={open}>
        <RobotFace talking={busy} />
      </button>
    </div>
  );
}
