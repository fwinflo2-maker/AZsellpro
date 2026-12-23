"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { Plus, Save, Trash2, GitBranch, FlaskConical } from "lucide-react";
import {
  saveApprovalFlowAction, toggleApprovalFlowAction, deleteApprovalFlowAction,
  previewApprovalFlowAction, saveDelegationAction, deleteDelegationAction,
} from "../actions";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { Popup, rowEdit } from "@/components/popup";

interface StepRow { order: number; minAmount: number; maxAmount: number | null; approverRoleId: string; approverRoleName: string; requiredCount: number }
interface FlowRow {
  id: string; name: string; documentType: string; documentTypeLabel: string;
  agencyId: string; agencyLabel: string; escalationHours: number; active: boolean;
  requests: number; steps: StepRow[];
}
interface RoleOpt { id: string; name: string }
interface AgencyOpt { id: string; code: string; name: string }
interface UserOpt { id: string; name: string; email: string }
interface DelegRow { id: string; fromUserId: string; fromName: string; toUserId: string; toName: string; startsAt: string; endsAt: string; flowIds: string; active: boolean }

const inputStyle: React.CSSProperties = { padding: "7px 10px", borderRadius: 8, border: "1px solid var(--line)", font: "inherit", fontSize: 12.5, color: "var(--ink)", background: "var(--surface)" };

interface PreviewStep { order: number; roleName: string; requiredCount: number; minAmount: number; maxAmount: number | null }
interface Preview { flowName: string; escalationHours: number; steps: PreviewStep[] }

export function CircuitsClient(props: {
  flows: FlowRow[];
  roles: RoleOpt[];
  agencies: AgencyOpt[];
  users: UserOpt[];
  delegations: DelegRow[];
  docTypes: { value: string; label: string }[];
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [editing, setEditing] = useState<FlowRow | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // ─── Formulaire de circuit ──────────────────────────────────────────────
  const [name, setName] = useState("");
  const [docType, setDocType] = useState(props.docTypes[0]?.value ?? "COMMANDE_ACHAT");
  const [agencyId, setAgencyId] = useState("");
  const [escalation, setEscalation] = useState(48);
  const [active, setActive] = useState(true);
  const [steps, setSteps] = useState<{ minAmount: string; maxAmount: string; approverRoleId: string; requiredCount: number }[]>([
    { minAmount: "0", maxAmount: "", approverRoleId: props.roles[0]?.id ?? "", requiredCount: 1 },
  ]);

  // ─── Test à blanc ───────────────────────────────────────────────────────
  const [testType, setTestType] = useState(props.docTypes[0]?.value ?? "COMMANDE_ACHAT");
  const [testAgency, setTestAgency] = useState("");
  const [testAmount, setTestAmount] = useState("1000000");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewMsg, setPreviewMsg] = useState<string | null>(null);

  // ─── Délégation ─────────────────────────────────────────────────────────
  const [delFrom, setDelFrom] = useState("");
  const [delTo, setDelTo] = useState("");
  const [delStart, setDelStart] = useState("");
  const [delEnd, setDelEnd] = useState("");
  const [delFlowIds, setDelFlowIds] = useState("");

  function openEditor(flow: FlowRow | "new") {
    setError(null);
    if (flow === "new") {
      setEditing("new"); setName(""); setDocType(props.docTypes[0]?.value ?? "COMMANDE_ACHAT");
      setAgencyId(""); setEscalation(48); setActive(true);
      setSteps([{ minAmount: "0", maxAmount: "", approverRoleId: props.roles[0]?.id ?? "", requiredCount: 1 }]);
    } else {
      setEditing(flow); setName(flow.name); setDocType(flow.documentType); setAgencyId(flow.agencyId);
      setEscalation(flow.escalationHours); setActive(flow.active);
      setSteps(flow.steps.map((s) => ({
        minAmount: String(s.minAmount), maxAmount: s.maxAmount == null ? "" : String(s.maxAmount),
        approverRoleId: s.approverRoleId, requiredCount: s.requiredCount,
      })));
    }
  }

  function save() {
    setError(null);
    const payload = {
      id: editing !== "new" && editing ? editing.id : undefined,
      name, documentType: docType, agencyId: agencyId || undefined,
      escalationHours: escalation, active,
      steps: steps.map((s, i) => ({
        order: i + 1,
        minAmount: Number(s.minAmount) || 0,
        maxAmount: s.maxAmount === "" ? null : Number(s.maxAmount),
        approverRoleId: s.approverRoleId,
        requiredCount: s.requiredCount,
      })),
    };
    startTransition(async () => {
      const res = await saveApprovalFlowAction(payload);
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      setEditing(null); setNotice("Circuit enregistré.");
    });
  }

  function runPreview() {
    setError(null); setPreview(null); setPreviewMsg(null);
    startTransition(async () => {
      const res = await previewApprovalFlowAction({ documentType: testType, agencyId: testAgency || undefined, amount: Number(testAmount) || 0 });
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      const p = res.preview as Preview | null;
      if (!p) setPreviewMsg("Aucun circuit actif ne s'applique à ce montant — l'opération se déroule sans validation.");
      else setPreview(p);
    });
  }

  return (
    <div className="page-stack">
      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ color: "var(--green)", fontWeight: 600, fontSize: 13 }}>{notice}</p>}

      {/* ─── Liste des circuits ─────────────────────────────────────────── */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Circuits de validation</h2>
            <p>Un circuit s&apos;applique à la création d&apos;un document selon son type, son agence et son montant. Chaque étape exige les approbations du profil choisi.</p>
          </div>
          {props.canEdit && (
            <button className="btn btn-primary btn-sm" onClick={() => openEditor("new")}><Plus size={14} /> Nouveau circuit</button>
          )}
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Circuit</th><th>Type</th><th>Périmètre</th><th>Étapes</th><th>Escalade</th><th>Statut</th><th>Demandes</th><th /></tr>
            </thead>
            <tbody>
              {props.flows.map((f) => (
                <tr key={f.id} {...rowEdit(props.canEdit && (() => openEditor(f)))}>
                  <td className="cell-strong">{f.name}</td>
                  <td className="cell-muted">{f.documentTypeLabel}</td>
                  <td className="cell-muted">{f.agencyLabel}</td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>
                    {f.steps.map((s) => (
                      <div key={s.order}>
                        Niv. {s.order} : {amount(s.minAmount)}{s.maxAmount != null ? ` – ${amount(s.maxAmount)}` : " +"} → {s.approverRoleName} ({s.requiredCount})
                      </div>
                    ))}
                  </td>
                  <td className="cell-muted">{f.escalationHours} h</td>
                  <td><span className={`pill ${f.active ? "green" : "gray"}`}><i />{f.active ? "Actif" : "Inactif"}</span></td>
                  <td className="num cell-muted">{f.requests}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {props.canEdit && (
                      <button className="btn btn-secondary btn-sm" onClick={() => openEditor(f)}>Modifier</button>
                    )}
                    {props.canEdit && (
                      <button className="btn btn-secondary btn-sm" style={{ marginLeft: 6 }}
                        onClick={() => startTransition(async () => {
                          const res = await toggleApprovalFlowAction(f.id, !f.active);
                          if (!res.ok) setError(res.error ?? "Erreur."); else setNotice(f.active ? "Circuit désactivé." : "Circuit activé.");
                        })}>
                        {pending ? <Spinner size={12} /> : null}{f.active ? "Désactiver" : "Activer"}
                      </button>
                    )}
                    {props.canDelete && f.requests === 0 && (
                      <button className="icon-btn" style={{ marginLeft: 6 }} aria-label="Supprimer"
                        onClick={async () => { if (await askConfirm(`Supprimer le circuit « ${f.name} » ?`)) startTransition(async () => { const r = await deleteApprovalFlowAction(f.id); if (!r.ok) setError(r.error ?? "Erreur."); }); }}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {props.flows.length === 0 && (
                <tr><td colSpan={8} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun circuit — les opérations ne sont pas soumises à validation.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ─── Éditeur de circuit ─────────────────────────────────────────── */}
      {editing && (
        <Popup wide label="Circuit de validation" onClose={() => setEditing(null)}>
        <section className="card">
          <header className="card-head">
            <div>
              <h2>{editing === "new" ? "Nouveau circuit" : `Modifier — ${editing.name}`}</h2>
              <p>Les étapes s&apos;enchaînent par ordre ; la bande de montant détermine lesquelles s&apos;appliquent.</p>
            </div>
          </header>
          {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
          <div style={{ padding: "0 16px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="form-grid-2">
              <label className="field"><span>Nom du circuit</span>
                <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Achats > 2 000 000 FCFA" />
              </label>
              <label className="field"><span>Type de document</span>
                <select style={inputStyle} value={docType} onChange={(e) => setDocType(e.target.value)}>
                  {props.docTypes.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </label>
              <label className="field"><span>Agence (vide = toutes)</span>
                <select style={inputStyle} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                  <option value="">— Toutes agences —</option>
                  {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                </select>
              </label>
              <label className="field"><span>Escalade après (heures)</span>
                <input style={inputStyle} type="number" min={1} max={720} value={escalation} onChange={(e) => setEscalation(Number(e.target.value))} />
              </label>
            </div>

            <div>
              <div style={{ fontSize: 11.5, fontWeight: 650, color: "var(--ink-3)", marginBottom: 6 }}>Étapes</div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th style={{ width: 40 }}>Niv.</th><th className="num">Seuil min</th><th className="num">Plafond</th><th>Profil valideur</th><th className="num" style={{ width: 90 }}>Quorum</th><th style={{ width: 36 }} /></tr></thead>
                  <tbody>
                    {steps.map((s, i) => (
                      <tr key={i}>
                        <td className="cell-muted">{i + 1}</td>
                        <td><input style={{ ...inputStyle, width: "100%" }} type="number" min={0} value={s.minAmount} onChange={(e) => setSteps((ls) => ls.map((x, j) => j === i ? { ...x, minAmount: e.target.value } : x))} /></td>
                        <td><input style={{ ...inputStyle, width: "100%" }} type="number" min={0} placeholder="illimité" value={s.maxAmount} onChange={(e) => setSteps((ls) => ls.map((x, j) => j === i ? { ...x, maxAmount: e.target.value } : x))} /></td>
                        <td>
                          <select style={{ ...inputStyle, width: "100%" }} value={s.approverRoleId} onChange={(e) => setSteps((ls) => ls.map((x, j) => j === i ? { ...x, approverRoleId: e.target.value } : x))}>
                            {props.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                          </select>
                        </td>
                        <td><input style={{ ...inputStyle, width: "100%" }} type="number" min={1} max={10} value={s.requiredCount} onChange={(e) => setSteps((ls) => ls.map((x, j) => j === i ? { ...x, requiredCount: Number(e.target.value) } : x))} /></td>
                        <td><button className="icon-btn" disabled={steps.length === 1} onClick={() => setSteps((ls) => ls.filter((_, j) => j !== i))} aria-label="Retirer"><Trash2 size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => setSteps((ls) => [...ls, { minAmount: "", maxAmount: "", approverRoleId: props.roles[0]?.id ?? "", requiredCount: 1 }])}>
                <Plus size={13} /> Ajouter un niveau
              </button>
            </div>

            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5 }}>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Circuit actif
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="btn btn-secondary" onClick={() => setEditing(null)}>Annuler</button>
              <button className="btn btn-primary" onClick={save} disabled={pending || !props.canEdit}>
                <Save size={14} /> {pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}
              </button>
            </div>
          </div>
        </section>
        </Popup>
      )}

      {/* ─── Test à blanc ───────────────────────────────────────────────── */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Test à blanc</h2>
            <p>Vérifiez quel circuit et quelles étapes s&apos;appliqueraient à un montant donné.</p>
          </div>
          <FlaskConical size={16} style={{ color: "var(--muted)" }} />
        </header>
        <div style={{ padding: "0 16px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="form-grid-2" style={{ alignItems: "end" }}>
            <label className="field"><span>Type de document</span>
              <select style={inputStyle} value={testType} onChange={(e) => setTestType(e.target.value)}>
                {props.docTypes.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </label>
            <label className="field"><span>Agence</span>
              <select style={inputStyle} value={testAgency} onChange={(e) => setTestAgency(e.target.value)}>
                <option value="">— Toutes agences —</option>
                {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Montant (FCFA)</span>
              <input style={inputStyle} type="number" min={0} value={testAmount} onChange={(e) => setTestAmount(e.target.value)} />
            </label>
            <button className="btn btn-secondary" onClick={runPreview} disabled={pending}>{pending ? <><Spinner size={13} /> Test…</> : "Tester"}</button>
          </div>
          {previewMsg && <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>{previewMsg}</p>}
          {preview && (
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Circuit</th><th>Niveau</th><th>Profil</th><th className="num">Quorum</th><th className="num">Bande</th></tr></thead>
                <tbody>
                  <tr><td className="cell-strong" rowSpan={preview.steps.length + 1}>{preview.flowName}</td><td colSpan={4} className="cell-muted">Escalade après {preview.escalationHours} h</td></tr>
                  {preview.steps.map((s) => (
                    <tr key={s.order}>
                      <td className="cell-muted">{s.order}</td>
                      <td>{s.roleName}</td>
                      <td className="num">{s.requiredCount}</td>
                      <td className="num cell-muted">{amount(s.minAmount)}{s.maxAmount != null ? ` – ${amount(s.maxAmount)}` : " +"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* ─── Délégations ────────────────────────────────────────────────── */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Délégations de validation</h2>
            <p>Un valideur absent peut déléguer ses décisions à un collègue pour une période donnée.</p>
          </div>
        </header>
        {props.canEdit && (
          <div style={{ padding: "0 16px 12px", display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="form-grid-2" style={{ alignItems: "end" }}>
              <label className="field"><span>De (valideur)</span>
                <select style={inputStyle} value={delFrom} onChange={(e) => setDelFrom(e.target.value)}>
                  <option value="">— Choisir —</option>
                  {props.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <label className="field"><span>À (délégué)</span>
                <select style={inputStyle} value={delTo} onChange={(e) => setDelTo(e.target.value)}>
                  <option value="">— Choisir —</option>
                  {props.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <label className="field"><span>Du</span>
                <input style={inputStyle} type="date" value={delStart} onChange={(e) => setDelStart(e.target.value)} />
              </label>
              <label className="field"><span>Au</span>
                <input style={inputStyle} type="date" value={delEnd} onChange={(e) => setDelEnd(e.target.value)} />
              </label>
            </div>
            <label className="field"><span>Circuits concernés (ids séparés par des virgules — vide = tous)</span>
              <input style={inputStyle} value={delFlowIds} onChange={(e) => setDelFlowIds(e.target.value)} placeholder={props.flows.map((f) => f.id).join(", ") || "tous"} />
            </label>
            <div>
              <button className="btn btn-primary btn-sm" disabled={pending || !delFrom || !delTo || !delStart || !delEnd}
                onClick={() => startTransition(async () => {
                  const res = await saveDelegationAction({ fromUserId: delFrom, toUserId: delTo, startsAt: delStart, endsAt: delEnd, flowIds: delFlowIds || undefined });
                  if (!res.ok) setError(res.error ?? "Erreur."); else { setNotice("Délégation créée."); setDelFrom(""); setDelTo(""); setDelStart(""); setDelEnd(""); setDelFlowIds(""); }
                })}>
                {pending ? <Spinner size={13} /> : <GitBranch size={13} />} Créer la délégation
              </button>
            </div>
          </div>
        )}
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>De</th><th>À</th><th>Du</th><th>Au</th><th>Circuits</th><th>Statut</th><th /></tr></thead>
            <tbody>
              {props.delegations.map((d) => (
                <tr key={d.id}>
                  <td className="cell-strong">{d.fromName}</td>
                  <td>{d.toName}</td>
                  <td className="cell-muted">{d.startsAt}</td>
                  <td className="cell-muted">{d.endsAt}</td>
                  <td className="cell-muted" style={{ fontSize: 11 }}>{d.flowIds || "Tous"}</td>
                  <td><span className={`pill ${d.active ? "green" : "gray"}`}><i />{d.active ? "Active" : "Terminée"}</span></td>
                  <td style={{ textAlign: "right" }}>
                    {props.canDelete && (
                      <button className="icon-btn" aria-label="Supprimer" onClick={async () => { if (await askConfirm("Supprimer cette délégation ?")) startTransition(async () => { await deleteDelegationAction(d.id); }); }}>
                        <Trash2 size={13} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {props.delegations.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune délégation.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
