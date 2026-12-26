"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { askConfirm, tell } from "@/lib/dialogs";
import { useEffect, useState, useTransition, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Save, Trash2 } from "lucide-react";
import type { RecordForm, RecordKind, RecordValues } from "@/lib/record-edit";
import { suggestAccount } from "@/lib/expense-accounts";
import { Popup, rowEdit } from "./popup";
import { Spinner } from "./spinner";
import { fieldInput } from "./window";
import { deleteRecordAction, loadRecordAction, saveRecordAction } from "./record-edit-actions";

function RecordDialog({ kind, id, onClose }: { kind: RecordKind; id: string; onClose: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState<RecordForm | null>(null);
  const [values, setValues] = useState<RecordValues>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /** Comptes choisis à la main : la suggestion ne les remplace plus. */
  const [picked, setPicked] = useState<string[]>([]);

  /** Saisie d'un champ : les comptes qui en dépendent suivent. */
  function type(name: string, value: string) {
    setValues((v) => {
      const next = { ...v, [name]: value };
      for (const f of form?.fields ?? []) {
        if (f.suggest?.from !== name || picked.includes(f.name)) continue;
        const choices = (f.options ?? []).map((o) => ({ code: o.value, label: o.label.replace(/^\d+ — /, "") }));
        const code = suggestAccount(value, f.suggest.out, choices);
        if (code) next[f.name] = code;
      }
      return next;
    });
  }

  useEffect(() => {
    let live = true;
    loadRecordAction(kind, id).then((res) => {
      if (!live) return;
      if (!res.ok) return setError(res.message);
      setForm(res.form);
      setValues(Object.fromEntries(res.form.fields.map((f) => [f.name, f.value])));
    }).catch(() => { if (live) setError("Chargement impossible."); });
    return () => { live = false; };
  }, [kind, id]);

  function finish(action: () => Promise<{ ok: boolean; message: string }>) {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return setError(res.message);
      router.refresh();
      onClose();
      tell(res.message);
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    finish(async () => {
      if (kind === "item") {
        const price = (name: string) => (values[name] === undefined ? undefined : Number(values[name]));
        const accepted = await confirmBelowCost({ items: [{ id, salePrice: price("salePrice"), purchasePrice: price("purchasePrice") }] });
        if (!accepted) return { ok: false, message: "Modification non enregistrée." };
      }
      return saveRecordAction(kind, id, values);
    });
  }

  return (
    <Popup label={form?.title ?? "Modification"} onClose={onClose}>
      <form className="card win-form" onSubmit={submit}>
        <header className="card-head"><div><h2>{form?.title ?? "Modification"}</h2>{form && <p>{form.hint}</p>}</div></header>
        <div className="card-body">
          {error && <p role="alert" style={{ color: "var(--red)", margin: "0 0 8px", fontSize: 13 }}>{error}</p>}
          {!form && !error && <p className="cell-muted"><Spinner size={13} /> Chargement…</p>}
          {form && (
            <div className="form-grid-2">
              {form.fields.map((f, n) => f.type === "checkbox" ? (
                <label key={f.name} className="field field-check">
                  <input type="checkbox" disabled={!form.canEdit} checked={values[f.name] === true} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.checked }))} />
                  <span>{f.label}</span>
                </label>
              ) : (
                <label key={f.name} className="field">
                  <span>{f.label}{f.required ? " *" : ""}</span>
                  {f.type === "select" ? (
                    <select style={fieldInput} disabled={!form.canEdit} value={String(values[f.name] ?? "")} onChange={(e) => { setPicked((p) => [...p, f.name]); setValues((v) => ({ ...v, [f.name]: e.target.value })); }}>
                      {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : (
                    <input style={fieldInput} type={f.type} step={f.type === "number" ? "any" : undefined} min={f.type === "number" ? 0 : undefined} autoFocus={n === 0}
                      required={f.required} readOnly={!form.canEdit} value={String(values[f.name] ?? "")} onChange={(e) => type(f.name, e.target.value)} />
                  )}
                </label>
              ))}
            </div>
          )}
          {form && !form.canEdit && <p className="cell-muted" style={{ fontSize: 12 }}>Consultation seule : votre profil ne permet pas la modification.</p>}
        </div>
        <footer className="win-form-foot">
          {form?.canDelete && (
            <button type="button" className="btn btn-secondary" style={{ color: "var(--red)", marginRight: "auto" }} disabled={pending}
              onClick={async () => { if (await askConfirm(`Supprimer « ${form.title} » ?`)) finish(() => deleteRecordAction(kind, id)); }}>
              <Trash2 size={14} /> Supprimer
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>Annuler</button>
          {form?.canEdit && <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <Spinner size={13} /> : <Save size={14} />} Enregistrer</button>}
        </footer>
      </form>
    </Popup>
  );
}

/** Ligne de tableau dont le clic ouvre la fiche en pop-up. */
export function EditRow({ kind, id, children, className, style }: { kind: RecordKind; id: string; children: ReactNode; className?: string; style?: CSSProperties }) {
  const [open, setOpen] = useState(false);
  const row = rowEdit(() => setOpen(true));
  return (
    <tr {...row} className={[row.className, className].filter(Boolean).join(" ")} style={style}>
      {children}
      {open && <RecordDialog kind={kind} id={id} onClose={() => setOpen(false)} />}
    </tr>
  );
}

/** Libellé cliquable qui ouvre la fiche en pop-up. */
export function EditName({ kind, id, children }: { kind: RecordKind; id: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="link-btn" title="Cliquer pour modifier" onClick={(e) => { e.stopPropagation(); setOpen(true); }}>{children}</button>
      {open && <RecordDialog kind={kind} id={id} onClose={() => setOpen(false)} />}
    </>
  );
}
