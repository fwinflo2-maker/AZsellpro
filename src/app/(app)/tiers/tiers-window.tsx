"use client";

import { EntryHint } from "@/components/entry-hint";
import { DeleteButton } from "@/components/delete-button";
import { useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Copy, Download, Globe, KeyRound, Plus, Power, Save, Truck, Upload, Users } from "lucide-react";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { grantPortalAccessAction, saveTiersAction, setPortalEnabledAction, toggleTiersAction } from "./actions";
import { Popup } from "@/components/popup";

interface Row {
  id: string; code: string; name: string; type: string;
  phone: string | null; email: string | null; address: string | null;
  creditLimit: number; paymentTermsDays: number; isActive: boolean;
  activity: string;
  /** Compte auxiliaire SYSCOHADA (411xxxx / 401xxxx), créé à la première pièce. */
  account?: string | null;
  /** Accès à l'espace client (portail), clients uniquement. */
  portal?: { email: string; enabled: boolean; lastLoginAt: string | null } | null;
  /** Identification fiscale SFEC (clients). */
  fiscal?: { recipientType: "business" | "individual" | "government" | "foreign"; niu: string; rccm: string; taxable: boolean } | null;
  /** Totaux débit / crédit du compte du tiers (grand livre). */
  debit?: number; credit?: number;
}

interface FormState {
  code: string; name: string; type: string; phone: string; email: string; address: string;
  creditLimit: string; paymentTermsDays: string;
  openingBalance: string; openingSide: "debit" | "credit";
  recipientType: "business" | "individual" | "government" | "foreign"; niu: string; rccm: string; taxable: boolean;
}

export function TiersWindow(props: {
  kind: "customer" | "supplier";
  rows: Row[];
  canCreate: boolean;
  canEdit: boolean;
  /** Import réservé à l'administration (Paramétrage → Imports). */
  canImport?: boolean;
  /** Accès à la liste des clients confirmés / comptoir (États & rapports). */
  canList?: boolean;
  initialEditId: string | null;
  /** Masque le solde d'ouverture (profil caissière). */
  noOpening?: boolean;
}) {
  const router = useRouter();
  const isCustomer = props.kind === "customer";
  const base = isCustomer ? "/clients" : "/fournisseurs";
  const label = isCustomer ? "client" : "fournisseur";

  const empty = (): FormState => ({
    code: "", name: "", type: isCustomer ? "CUSTOMER" : "SUPPLIER", phone: "", email: "", address: "",
    creditLimit: "0", paymentTermsDays: "30",
    openingBalance: "", openingSide: isCustomer ? "debit" : "credit",
    recipientType: "individual", niu: "", rccm: "", taxable: false
  });
  const fromRow = (r: Row): FormState => ({
    code: r.code, name: r.name, type: r.type, phone: r.phone ?? "", email: r.email ?? "", address: r.address ?? "",
    creditLimit: String(r.creditLimit), paymentTermsDays: String(r.paymentTermsDays),
    openingBalance: "", openingSide: isCustomer ? "debit" : "credit",
    recipientType: r.fiscal?.recipientType ?? "individual", niu: r.fiscal?.niu ?? "", rccm: r.fiscal?.rccm ?? "", taxable: r.fiscal?.taxable ?? false,
  });

  const initial = props.canEdit && props.initialEditId ? props.rows.find((r) => r.id === props.initialEditId) ?? null : null;
  const [editing, setEditing] = useState<Row | null>(initial);
  const [f, setF] = useState<FormState>(initial ? fromRow(initial) : empty());
  const [query, setQuery] = useState("");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof FormState, v: string | boolean) => setF((s) => ({ ...s, [k]: v }));
  const showForm = editing ? props.canEdit : props.canCreate;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return props.rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q) || (r.phone ?? "").includes(q));
  }, [props.rows, query]);

  function startNew() {
    setEditing(null);
    setF(empty());
    setError(null);
    window.history.replaceState(window.history.state, "", base);
    requestAnimationFrame(() => nameRef.current?.focus());
  }

  function startEdit(r: Row) {
    if (!props.canEdit) return;
    setEditing(r);
    setF(fromRow(r));
    setPortalEmail(r.portal?.email ?? r.email ?? "");
    setCredentials(null);
    setError(null);
    setNotice(null);
    window.history.replaceState(window.history.state, "", `${base}?id=${r.id}`);
    requestAnimationFrame(() => nameRef.current?.focus());
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!f.name.trim()) {
      setError("Le nom est obligatoire.");
      nameRef.current?.focus();
      return;
    }
    const wasEditing = editing;
    startTransition(async () => {
      const res = await saveTiersAction({
        id: wasEditing?.id, kind: props.kind, code: f.code.trim() || undefined, name: f.name.trim(), type: f.type,
        phone: f.phone.trim() || undefined, email: f.email.trim() || undefined, address: f.address.trim() || undefined,
        creditLimit: Number(f.creditLimit) || 0, paymentTermsDays: Number(f.paymentTermsDays) || 0,
        ...(wasEditing ? {} : { openingBalance: Number(f.openingBalance) || 0, openingSide: f.openingSide }),
        ...(isCustomer ? { fiscal: { recipientType: f.recipientType, niu: f.niu.trim(), rccm: f.rccm.trim(), taxable: f.taxable } } : {}),
      });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      if (wasEditing) setNotice(`Fiche « ${f.name.trim()} » mise à jour.`);
      else {
        setNotice(`${isCustomer ? "Client" : "Fournisseur"} « ${f.name.trim()} » créé. Vous pouvez saisir le suivant.`);
        setF(empty());
        requestAnimationFrame(() => nameRef.current?.focus());
      }
      router.refresh();
    });
  }

  const [portalEmail, setPortalEmail] = useState(initial?.portal?.email ?? initial?.email ?? "");
  const [credentials, setCredentials] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  function grantPortal() {
    if (!editing) return;
    setError(null); setNotice(null); setCredentials(null);
    const target = editing;
    startTransition(async () => {
      const res = await grantPortalAccessAction(target.id, portalEmail.trim());
      if (!res.ok || !res.password || !res.email) return setError(res.error ?? "Erreur.");
      setCredentials({ email: res.email, password: res.password });
      router.refresh();
    });
  }

  function togglePortal(enabled: boolean) {
    if (!editing) return;
    setError(null); setNotice(null);
    const target = editing;
    startTransition(async () => {
      const res = await setPortalEnabledAction(target.id, enabled);
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(`Espace client de ${target.name} ${enabled ? "réactivé" : "désactivé"}.`);
      router.refresh();
    });
  }

  function toggle(r: Row) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await toggleTiersAction(props.kind, r.id, !r.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(`${r.name} ${r.isActive ? "désactivé" : "réactivé"}.`); router.refresh(); }
    });
  }

  const formElement = (
          <form className="card win-form" onSubmit={submit}>
            <header className="card-head">
              <div>
                <h2>{editing ? `Modifier ${editing.code}` : `Nouveau ${label}`}</h2>
                <p>{editing ? "Mise à jour de la fiche." : "Seul le nom est obligatoire — le code est généré si vide."}</p>
              </div>
            </header>
            {editing && (notice || error) && <div className="popup-flash"><Flash notice={notice} error={error} /></div>}
            {editing && <SoldeBand kind={props.kind} id={editing.id} debit={editing.debit ?? 0} credit={editing.credit ?? 0} />}
            <div className="card-body">
              <div className="form-grid-2">
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Nom / Raison sociale *</span>
                  <input ref={nameRef} autoFocus style={fieldInput} value={f.name} onChange={(e) => set("name", e.target.value)} />
                </label>
                <label className="field"><span>Téléphone</span><input style={fieldInput} value={f.phone} onChange={(e) => set("phone", e.target.value)} /></label>
                <label className="field"><span>Email</span><input style={fieldInput} type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Adresse</span><input style={fieldInput} value={f.address} onChange={(e) => set("address", e.target.value)} /></label>
                {isCustomer && (
                  <label className="field"><span>Type</span>
                    <select style={fieldInput} value={f.type} onChange={(e) => set("type", e.target.value)}>
                      <option value="CUSTOMER">Client</option>
                      <option value="PROSPECT">Prospect</option>
                    </select>
                  </label>
                )}
                <label className="field"><span>Délai de règlement (jours)</span>
                  <input style={fieldInput} type="number" min={0} value={f.paymentTermsDays} onChange={(e) => set("paymentTermsDays", e.target.value)} />
                </label>
                {isCustomer && (
                  <>
                    <label className="field"><span>Type (facture certifiée)</span>
                      <select style={fieldInput} value={f.recipientType} onChange={(e) => set("recipientType", e.target.value)}>
                        <option value="individual">Particulier</option>
                        <option value="business">Entreprise</option>
                        <option value="government">Administration / État</option>
                        <option value="foreign">Client étranger</option>
                      </select>
                    </label>
                    <label className="field"><span>NIU{f.recipientType === "business" ? " *" : ""}</span>
                      <input style={fieldInput} value={f.niu} onChange={(e) => set("niu", e.target.value.toUpperCase())} placeholder="Numéro d'identification unique" maxLength={20} />
                    </label>
                    <label className="field"><span>RCCM</span><input style={fieldInput} value={f.rccm} onChange={(e) => set("rccm", e.target.value)} /></label>
                    <label className="field" style={{ display: "flex", gap: 8, alignItems: "center", flexDirection: "row" }}>
                      <input type="checkbox" checked={f.taxable} onChange={(e) => set("taxable", e.target.checked)} /> <span>Assujetti à la TVA</span>
                    </label>
                  </>
                )}
                {!editing && !props.noOpening && (
                  <>
                    <label className="field"><span>Solde d&apos;ouverture (FCFA)</span>
                      <input style={fieldInput} type="number" min={0} value={f.openingBalance} onChange={(e) => set("openingBalance", e.target.value)} placeholder="0" />
                    </label>
                    <label className="field"><span>Sens du solde</span>
                      <select style={fieldInput} value={f.openingSide} onChange={(e) => set("openingSide", e.target.value)}>
                        <option value="debit">{isCustomer ? "Débiteur (le client nous doit)" : "Débiteur (le fournisseur nous doit)"}</option>
                        <option value="credit">{isCustomer ? "Créditeur (nous lui devons)" : "Créditeur (nous lui devons)"}</option>
                      </select>
                    </label>
                    <div style={{ gridColumn: "1 / -1" }}><EntryHint
                      debit={f.openingSide === "debit" ? (isCustomer ? "411 (compte du client)" : "401 (compte du fournisseur)") : "471 Compte d'attente"}
                      credit={f.openingSide === "debit" ? "471 Compte d'attente" : isCustomer ? "411 (compte du client)" : "401 (compte du fournisseur)"}
                      note="Passée seulement si le solde d'ouverture n'est pas nul." /></div>
                  </>
                )}
                {isCustomer && (
                  <label className="field"><span>Plafond de crédit (FCFA)</span>
                    <input style={fieldInput} type="number" min={0} value={f.creditLimit} onChange={(e) => set("creditLimit", e.target.value)} />
                  </label>
                )}
                <label className="field"><span>Code (auto si vide)</span>
                  <input style={fieldInput} value={f.code} onChange={(e) => set("code", e.target.value)} placeholder={isCustomer ? "CL-0001" : "FR-0001"} />
                </label>
              </div>
            </div>
            <footer className="win-form-foot">
              {editing && <button type="button" className="btn btn-secondary" onClick={startNew}>Annuler</button>}
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? <><Spinner size={13} /> Enregistrement…</> : editing ? <><Save size={14} /> Enregistrer</> : <><Plus size={14} /> Créer le {label}</>}
              </button>
            </footer>
            {isCustomer && editing && (
              <div className="card-body portal-admin">
                <h3><Globe size={14} /> Espace client en ligne</h3>
                {editing.portal ? (
                  <p className="cell-muted">
                    Accès {editing.portal.enabled ? <b style={{ color: "var(--green)" }}>actif</b> : <b style={{ color: "var(--red)" }}>désactivé</b>} pour <b>{editing.portal.email}</b>
                    {editing.portal.lastLoginAt ? ` · dernière connexion le ${new Date(editing.portal.lastLoginAt).toLocaleString("fr-FR")}` : " · jamais connecté"}.
                  </p>
                ) : (
                  <p className="cell-muted">Le client pourra consulter ses factures, devis, règlements et son solde, et télécharger ses PDF.</p>
                )}
                <div className="portal-admin-row">
                  <input aria-label="Email de connexion" type="email" style={fieldInput} placeholder="email du client" value={portalEmail} onChange={(e) => setPortalEmail(e.target.value)} />
                  <button type="button" className="btn btn-secondary btn-sm" disabled={pending || !portalEmail.trim()} onClick={grantPortal}>
                    <KeyRound size={14} /> {editing.portal ? "Réinitialiser l'accès" : "Créer l'accès"}
                  </button>
                  {editing.portal && (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => togglePortal(!editing.portal!.enabled)}>
                      <Power size={14} /> {editing.portal.enabled ? "Désactiver" : "Réactiver"}
                    </button>
                  )}
                </div>
                {credentials && (
                  <div className="portal-credentials" role="status">
                    <b>Identifiants à transmettre au client (affichés une seule fois) :</b>
                    <div>Email : <code>{credentials.email}</code></div>
                    <div>Mot de passe provisoire : <code>{credentials.password}</code></div>
                    <div>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                        const text = `Email : ${credentials.email}\nMot de passe provisoire : ${credentials.password}`;
                        navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
                      }}>
                        <Copy size={14} /> {copied ? "Copié ✓" : "Copier les identifiants"}
                      </button>
                    </div>
                    <small>Le client se connecte via l’application. Il devra choisir son propre mot de passe à la première connexion.</small>
                  </div>
                )}
              </div>
            )}
          </form>
  );
  const editForm = editing ? <Popup label="Modifier la fiche" onClose={startNew}>{formElement}</Popup> : formElement;

  return (
    <Window
      domain={isCustomer ? "ventes" : "achats"}
      eyebrow="Tiers"
      title={isCustomer ? "Clients" : "Fournisseurs"}
      subtitle={isCustomer ? "Fiches clients et prospects, plafonds de crédit et conditions de règlement." : "Fiches fournisseurs et conditions de règlement."}
      icon={isCustomer ? Users : Truck}
      actions={
        <>
          {isCustomer && props.canList && (
            <details className="io-menu">
              <summary className="btn btn-secondary btn-sm"><Users size={14} /> Liste des clients</summary>
              <div>
                <Link href="/rapports/etats?etat=liste-clients&liste=confirmes">Clients confirmés</Link>
                <Link href="/rapports/etats?etat=liste-clients&liste=comptoir">Clients comptoir</Link>
                <Link href="/rapports/etats?etat=liste-clients">Confirmés et comptoir</Link>
              </div>
            </details>
          )}
          <details className="io-menu">
            <summary className="btn btn-secondary btn-sm"><Download size={14} /> Exporter</summary>
            <div>
              {([["csv", "CSV (Excel, LibreOffice)"], ["excel", "Excel (.xlsx)"], ["sage", "Sage Saari / Sage 100 (.txt)"]] as const).map(([f, l]) => (
                <a key={f} href={`/api/exports/${isCustomer ? "clients" : "fournisseurs"}?format=${f}`} download>{l}</a>
              ))}
            </div>
          </details>
          {props.canImport && (
            <Link className="btn btn-secondary btn-sm" href="/administration/parametrage?tab=imports"><Upload size={14} /> Importer</Link>
          )}
          {editing && props.canCreate && <button className="btn btn-primary btn-sm" onClick={startNew}><Plus size={14} /> Nouveau {label}</button>}
        </>
      }
    >
      <Flash notice={notice} error={error} />
      <div className={props.canCreate ? "win-split" : undefined}>
        {editing && props.canCreate && <div aria-hidden />}
        {showForm && editForm}

        <section className="card">
          <header className="card-head">
            <div>
              <h2>{isCustomer ? "Liste des clients" : "Liste des fournisseurs"}</h2>
              <p>{props.rows.length} fiche(s){props.canEdit ? " — cliquer sur une ligne pour la modifier" : ""}.</p>
            </div>
            <input aria-label="Rechercher" style={{ ...fieldInput, width: 190, padding: "7px 10px", fontSize: 12 }} placeholder="Nom, code, téléphone…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Code</th><th>Nom</th><th>Contact</th>{isCustomer && <th className="num">Plafond</th>}<th className="num">Solde</th><th>Activité</th>{props.canEdit && <th />}</tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={`${props.canEdit ? "is-clickable" : ""} ${editing?.id === r.id ? "is-selected" : ""}`}
                    style={{ opacity: r.isActive ? 1 : 0.55 }} onClick={() => startEdit(r)}>
                    <td className="cell-muted num">{r.code}{r.account && <div style={{ fontSize: 10.5 }} title="Compte auxiliaire SYSCOHADA">Cpte {r.account}</div>}</td>
                    <td className="cell-strong">
                      {r.name}
                      {isCustomer && r.type === "PROSPECT" && <span className="pill amber" style={{ marginLeft: 6 }}><i />Prospect</span>}
                      {!r.isActive && <span className="pill gray" style={{ marginLeft: 6 }}><i />Inactif</span>}
                    </td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{r.phone ?? r.email ?? "—"}</td>
                    {isCustomer && <td className="num">{amount(r.creditLimit)}</td>}
                    <td className="num" style={{ color: soldeColor(props.kind, (r.debit ?? 0) - (r.credit ?? 0)) }}>{soldeText(props.kind, (r.debit ?? 0) - (r.credit ?? 0))}</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{r.activity}</td>
                    {props.canEdit && (
                      <td style={{ textAlign: "right" }}>
                        <button className="icon-btn" title={r.isActive ? "Désactiver" : "Réactiver"} aria-label={r.isActive ? "Désactiver" : "Réactiver"}
                          onClick={(e) => { e.stopPropagation(); toggle(r); }}><Power size={14} /></button>
                        <DeleteButton kind={isCustomer ? "customer" : "supplier"} id={r.id} name={r.name} />
                      </td>
                    )}
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune fiche.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}

/** Solde lisible : montant absolu suivi de D (débiteur) ou C (créditeur). */
function soldeText(kind: "customer" | "supplier", bal: number) {
  if (Math.abs(bal) < 0.005) return "0";
  // Client : « − » il doit (rouge), « + » avance versée non servie.
  if (kind === "customer") return `${bal > 0 ? "−" : "+"} ${amount(Math.abs(bal))}`;
  return `${amount(Math.abs(bal))} ${bal > 0 ? "D" : "C"}`;
}

function soldeColor(kind: "customer" | "supplier", bal: number) {
  if (Math.abs(bal) < 0.005) return undefined;
  if (kind === "customer") return bal > 0 ? "var(--red)" : "var(--green)";
  return abnormal(kind, bal) ? "var(--amber, #b45309)" : undefined;
}

/** Solde anormal au sens SYSCOHADA : client créditeur (→ 419) ou fournisseur débiteur (→ 409). */
function abnormal(kind: "customer" | "supplier", bal: number) {
  return kind === "customer" ? bal < -0.005 : bal > 0.005;
}

function SoldeBand({ kind, id, debit, credit }: { kind: "customer" | "supplier"; id: string; debit: number; credit: number }) {
  const bal = debit - credit;
  const nature = Math.abs(bal) < 0.005 ? "soldé" : bal > 0 ? "débiteur" : "créditeur";
  const meaning = Math.abs(bal) < 0.005 ? "" : kind === "customer"
    ? (bal > 0 ? "le client nous doit" : "avance reçue — présentée en 419")
    : (bal < 0 ? "nous devons au fournisseur" : "avance versée — présentée en 409");
  const cell = { flex: "1 1 110px" } as const;
  return (
    <div className="card-body" style={{ display: "flex", gap: 10, flexWrap: "wrap", borderBottom: "1px solid var(--line)" }}>
      <div style={cell}><small style={{ color: "var(--muted)" }}>Total débit</small><div className="num"><b>{amount(debit)}</b> FCFA</div></div>
      <div style={cell}><small style={{ color: "var(--muted)" }}>Total crédit</small><div className="num"><b>{amount(credit)}</b> FCFA</div></div>
      <div style={cell}>
        <small style={{ color: "var(--muted)" }}>Solde {nature}</small>
        <div className="num" style={{ color: soldeColor(kind, bal) }}><b>{kind === "customer" ? soldeText(kind, bal) : amount(Math.abs(bal))}</b> FCFA</div>
        {meaning && <small style={{ color: "var(--faint)", fontSize: 10.5 }}>{meaning}</small>}
      </div>
      <div style={{ flexBasis: "100%", fontSize: 11.5, display: "flex", gap: 14 }}>
        <Link href={`/releves?type=${kind === "customer" ? "clients" : "fournisseurs"}&id=${id}`}>Relevé de compte →</Link>
        <Link href={`/creances-dettes?type=${kind === "customer" ? "clients" : "fournisseurs"}`}>Balance {kind === "customer" ? "clients" : "fournisseurs"} →</Link>
      </div>
    </div>
  );
}
