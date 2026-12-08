"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Spinner } from "@/components/spinner";
import { saveAnnouncementAction } from "./actions";

export function AnnouncementForm({ text: initialText, level: initialLevel }: { text: string; level: "info" | "warning" }) {
  const [text, setText] = useState(initialText);
  const [level, setLevel] = useState(initialLevel);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function send(value: string) {
    setMsg(null);
    startTransition(async () => {
      const res = await saveAnnouncementAction({ text: value, level });
      if (!res.ok) return setMsg({ ok: false, text: res.error ?? "Erreur." });
      setText(value);
      setMsg({ ok: true, text: value.trim() ? "Annonce publiée." : "Annonce retirée." });
    });
  }

  return (
    <form className="card" onSubmit={(e: FormEvent) => { e.preventDefault(); send(text); }}>
      <header className="card-head"><div><h2>Annonce aux entreprises</h2><p>Bandeau affiché dans l&apos;application de tous les utilisateurs.</p></div></header>
      <div className="card-body sa-announce">
        <label className="field"><span>Message</span>
          <textarea rows={3} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex. : maintenance ce soir de 22 h à 23 h." />
        </label>
        <label className="field"><span>Type</span>
          <select value={level} onChange={(e) => setLevel(e.target.value as "info" | "warning")}>
            <option value="info">Information</option>
            <option value="warning">Avertissement</option>
          </select>
        </label>
        {msg && <p className={msg.ok ? "form-success" : "form-error"} role="status">{msg.text}</p>}
        <div className="sa-actions">
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending || !text} onClick={() => send("")}>Retirer</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !text.trim()}>{pending ? <Spinner size={13} /> : null} Publier</button>
        </div>
      </div>
    </form>
  );
}
