"use client";

import { askConfirm, askText } from "@/lib/dialogs";
import Link from "next/link";
import { useMemo, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FolderTree, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { deleteCategoryAction, saveCategoryAction } from "./actions";
import { Popup } from "@/components/popup";

interface Row {
  id: string; name: string; parentId: string | null; parentName: string | null;
  items: number; children: number; path: string;
}

export function CategoriesWindow(props: {
  rows: Row[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  initialEditId: string | null;
}) {
  const router = useRouter();
  const initial = props.rows.find((r) => r.id === props.initialEditId) ?? null;
  const [editing, setEditing] = useState<Row | null>(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [parentId, setParentId] = useState(initial?.parentId ?? "");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const showForm = editing ? props.canEdit : props.canCreate;
  const sorted = useMemo(() => [...props.rows].sort((a, b) => a.path.localeCompare(b.path, "fr")), [props.rows]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? sorted.filter((r) => r.path.toLowerCase().includes(q)) : sorted;
  }, [sorted, search]);
  const totalItems = props.rows.reduce((s, r) => s + r.items, 0);

  function startNew() {
    setEditing(null); setName(""); setParentId(""); setError(null); setNotice(null);
  }
  function edit(r: Row) {
    setEditing(r); setName(r.name); setParentId(r.parentId ?? ""); setError(null); setNotice(null);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await saveCategoryAction({ id: editing?.id, name, parentId: parentId || null });
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      setNotice(res.message ?? "Enregistré.");
      if (!editing) { setName(""); }
      router.refresh();
    });
  }

  async function remove(r: Row) {
    let target: string | null = null;
    if (r.items > 0) {
      const others = sorted.filter((x) => x.id !== r.id);
      const answer = await askText(
        `« ${r.name} » contient ${r.items} article(s).\n\nTapez le nom de la catégorie qui doit les recevoir, ou laissez vide pour les laisser sans catégorie :\n\n${others.slice(0, 30).map((x) => `• ${x.path}`).join("\n")}`,
        "",
      );
      if (answer === null) return;
      if (answer.trim()) {
        const found = others.find((x) => x.name.toLowerCase() === answer.trim().toLowerCase() || x.path.toLowerCase() === answer.trim().toLowerCase());
        if (!found) { setError(`Catégorie « ${answer.trim()} » introuvable.`); return; }
        target = found.id;
      }
    } else if (!await askConfirm(`Supprimer la catégorie « ${r.name} » ?`)) return;
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await deleteCategoryAction(r.id, target);
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      setNotice(res.message ?? "Supprimée.");
      if (editing?.id === r.id) startNew();
      router.refresh();
    });
  }

  // Une catégorie ne peut pas être rangée dans elle-même ni dans ses descendantes.
  const forbidden = useMemo(() => {
    if (!editing) return new Set<string>();
    const out = new Set([editing.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const r of props.rows) if (r.parentId && out.has(r.parentId) && !out.has(r.id)) { out.add(r.id); grew = true; }
    }
    return out;
  }, [editing, props.rows]);

  const formElement = (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head">
              <div>
                <h2>{editing ? `Modifier « ${editing.name} »` : "Nouvelle catégorie"}</h2>
                <p>{editing ? `${editing.items} article(s) · ${editing.children} sous-catégorie(s)` : "Créez une famille, ou une sous-famille en choisissant sa catégorie parente."}</p>
              </div>
            </header>
            {editing && (notice || error) && <div className="popup-flash"><Flash notice={notice} error={error} /></div>}
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <label className="field">
                <span>Nom de la catégorie *</span>
                <input style={fieldInput} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="Ex : Bureautique, Boissons, Pièces détachées…" autoFocus />
              </label>
              <label className="field">
                <span>Catégorie parente (facultatif)</span>
                <select style={fieldInput} value={parentId} onChange={(e) => setParentId(e.target.value)}>
                  <option value="">— Aucune (famille principale) —</option>
                  {sorted.filter((r) => !forbidden.has(r.id)).map((r) => <option key={r.id} value={r.id}>{r.path}</option>)}
                </select>
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-primary btn-sm" disabled={pending}>
                  {pending ? <Spinner size={13} /> : editing ? <Save size={14} /> : <Plus size={14} />} {editing ? "Enregistrer" : "Créer la catégorie"}
                </button>
                {editing && <button type="button" className="btn btn-secondary btn-sm" onClick={startNew}>Annuler</button>}
              </div>
            </div>
          </form>
  );
  const editForm = editing ? <Popup label="Modifier la catégorie" onClose={startNew}>{formElement}</Popup> : formElement;

  return (
    <Window
      domain="stocks"
      eyebrow="Stock"
      title="Catégories d'articles"
      subtitle={`${props.rows.length} catégorie(s) · ${totalItems} article(s) classé(s). Familles et sous-familles utilisées dans les fiches articles, filtres et rapports.`}
      icon={FolderTree}
      actions={
        <>
          <Link className="btn btn-secondary btn-sm" href="/articles">Articles</Link>
          {editing && props.canCreate && <button className="btn btn-primary btn-sm" onClick={startNew}><Plus size={14} /> Nouvelle catégorie</button>}
        </>
      }
    >
      <Flash notice={notice} error={error} />
      <div className={props.canCreate ? "win-split" : undefined}>
        {editing && props.canCreate && <div aria-hidden />}
        {showForm && editForm}

        <section className="card">
          <header className="card-head">
            <div><h2>Liste des catégories</h2><p>Cliquez sur une ligne pour la modifier.</p></div>
            <input style={{ ...fieldInput, maxWidth: 220 }} placeholder="Rechercher…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Catégorie</th><th>Parente</th><th className="num">Articles</th><th className="num">Sous-cat.</th><th /></tr></thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id} style={{ cursor: props.canEdit ? "pointer" : undefined, background: editing?.id === r.id ? "var(--accent-soft, #eef2ff)" : undefined }} onClick={() => props.canEdit && edit(r)}>
                    <td><div className="cell-strong">{r.name}</div>{r.parentId && <div className="cell-muted" style={{ fontSize: 11 }}>{r.path}</div>}</td>
                    <td className="cell-muted">{r.parentName ?? "—"}</td>
                    <td className="num">{r.items}</td>
                    <td className="num">{r.children}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                      {props.canEdit && <button className="icon-btn" title="Modifier" aria-label="Modifier" onClick={() => edit(r)}><Pencil size={14} /></button>}
                      {props.canDelete && <button className="icon-btn" title="Supprimer" aria-label="Supprimer" disabled={pending} onClick={() => remove(r)}><Trash2 size={14} /></button>}
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>
                    {props.rows.length === 0 ? "Aucune catégorie : créez la première avec le formulaire." : "Aucun résultat."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}
