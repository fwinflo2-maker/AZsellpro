"use client";

import { PdfPreviewButton } from "@/components/pdf-preview-button";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/spinner";
import {
  CheckSquare,
  Download,
  FileDown,
  Landmark,
  Link2,
  Lock,
  RotateCcw,
  Scale,
  Sparkles,
  TrendingUp,
  Unlink2,
} from "lucide-react";
import {
  autoLetterAction,
  closeFiscalYearAction,
  letterLinesAction,
  reverseEntryAction,
  unletterCodeAction,
} from "./actions";
import { ComptaNav } from "./compta-nav";
import { amount, fcfa } from "@/lib/format";

// ─── Types ───────────────────────────────────────────────────────────────────

interface BalanceRow {
  code: string;
  label: string;
  class: number;
  debit: number;
  credit: number;
  balance: number;
}

interface EntryRow {
  id: string;
  date: string;
  journal: string;
  journalLabel: string;
  journalId: string;
  reference: string | null;
  label: string;
  posted: boolean;
  isReversed: boolean;
  debit: number;
  credit: number;
}

interface LettrageRow {
  id: string;
  accountId: string;
  accountCode: string;
  accountLabel: string;
  date: string;
  journal: string;
  reference: string | null;
  label: string;
  debit: number;
  credit: number;
  lettrage: string | null;
}

interface LivreRow {
  id: string;
  date: string;
  journal: string;
  reference: string | null;
  label: string;
  debit: number;
  credit: number;
}

interface FluxRow {
  code: string;
  label: string;
  debit: number;
  credit: number;
}

const TABS = [
  { key: "balance", label: "Balance générale" },
  { key: "journaux", label: "Journaux" },
  { key: "livre", label: "Grand livre" },
  { key: "lettrage", label: "Lettrage tiers" },
  { key: "bilan", label: "Bilan" },
  { key: "cr", label: "Compte de résultat" },
  { key: "flux", label: "Flux de trésorerie" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

const TAB_HELP: Record<string, string> = {
  balance: "Soldes débiteurs et créditeurs de tous les comptes sur l'exercice.",
  journaux: "Écritures passées dans les journaux, avec recherche et extourne.",
  livre: "Mouvements détaillés d'un compte avec solde progressif.",
  lettrage: "Rapprochement des factures et règlements sur les comptes de tiers.",
  bilan: "Actif et passif (classes 1 à 5) à la date de l'exercice.",
  cr: "Produits, charges et résultat de l'exercice.",
  flux: "Mouvements des comptes de trésorerie (classe 5) sur la période.",
};

const CLASS_NAMES: Record<number, string> = {
  1: "Capitaux",
  2: "Immobilisations",
  3: "Stocks",
  4: "Tiers",
  5: "Trésorerie",
  6: "Charges",
  7: "Produits",
  8: "Autres charges et produits (HAO, impôt)",
};

export function ComptabiliteClient(props: {
  fiscalYear: { id: string; label: string; status: string } | null;
  fiscalYears?: { id: string; label: string }[];
  balance: BalanceRow[];
  entries: EntryRow[];
  journals: { id: string; code: string; label: string }[];
  accounts: { id: string; code: string; label: string; class: number }[];
  livre: { account: { id: string; code: string; label: string; class: number } | null; opening?: number; rows: LivreRow[] } | null;
  flux: FluxRow[];
  agencies: { code: string; name: string }[];
  agencyFilter: string;
  journalFilter: string | null;
  accountFilter: string | null;
  lettrageAccountFilter: string | null;
  lettrageLines: LettrageRow[];
  query: string;
  canEdit: boolean;
  canReverse: boolean;
  canClose: boolean;
  canExport: boolean;
  /** Onglet ouvert à l'arrivée (?tab=journaux, livre, balance, cr…). */
  initialTab?: string | null;
  /** Fenêtre dédiée à un seul état : pas de barre d'onglets. */
  lockTab?: string;
  /** Route de la fenêtre (pour la navigation des filtres). */
  basePath?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>(TABS.some((t) => t.key === props.initialTab) ? (props.initialTab as TabKey) : "balance");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showClose, setShowClose] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<EntryRow | null>(null);
  const [onlyUnlettered, setOnlyUnlettered] = useState(true);
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pending, startTransition] = useTransition();

  const totalD = props.balance.reduce((s, a) => s + a.debit, 0);
  const totalC = props.balance.reduce((s, a) => s + a.credit, 0);
  const balanced = Math.abs(totalD - totalC) < 0.01;

  // ─── Agrégats Bilan / CR / Flux ────────────────────────────────────────
  const aggregates = useMemo(() => {
    let actif = 0;
    let passif = 0;
    let produits = 0;
    let charges = 0;
    const byClass = new Map<number, { actif: number; passif: number }>();

    for (const r of props.balance) {
      const solde = r.balance; // débit − crédit
      if (r.class >= 1 && r.class <= 5) {
        if (solde > 0) actif += solde;
        else passif += -solde;
        const c = byClass.get(r.class) ?? { actif: 0, passif: 0 };
        if (solde > 0) c.actif += solde;
        else c.passif += -solde;
        byClass.set(r.class, c);
      } else if (r.class === 6) {
        charges += solde; // solde débiteur = charge
      } else if (r.class === 7) {
        produits += -solde; // solde créditeur = produit
      } else if (r.class === 8) {
        // SYSCOHADA révisé, classe 8 : HAO (81-86), participation (87),
        // subventions d'équilibre (88), impôt sur le résultat (89).
        if (solde > 0) charges += solde; else produits += -solde;
      }
    }
    const resultat = produits - charges;
    // Le résultat s'ajoute du côté passif s'il est positif, actif sinon.
    const bilanActif = actif + (resultat < 0 ? -resultat : 0);
    const bilanPassif = passif + (resultat > 0 ? resultat : 0);
    return { actif, passif, bilanActif, bilanPassif, produits, charges, resultat, byClass };
  }, [props.balance]);

  const fluxTotals = useMemo(() => {
    const encaissements = props.flux.reduce((s, f) => s + f.debit, 0);
    const decaissements = props.flux.reduce((s, f) => s + f.credit, 0);
    return { encaissements, decaissements, net: encaissements - decaissements };
  }, [props.flux]);

  // Grand livre : solde d'ouverture + solde progressif (D = débiteur, C = créditeur).
  const livreOpening = props.livre?.opening ?? 0;
  const livre = props.livre;
  const livreRunning = useMemo(() => {
    const opening = livre?.opening ?? 0;
    return (livre?.rows ?? []).reduce<Array<NonNullable<typeof livre>["rows"][number] & { running: number }>>((acc, l) => {
      const prev = acc.length ? acc[acc.length - 1].running : opening;
      acc.push({ ...l, running: Math.round((prev + l.debit - l.credit) * 100) / 100 });
      return acc;
    }, []);
  }, [livre]);
  const livreTotals = useMemo(() => {
    const debit = (props.livre?.rows ?? []).reduce((s, l) => s + l.debit, 0);
    const credit = (props.livre?.rows ?? []).reduce((s, l) => s + l.credit, 0);
    return { debit, credit, closing: Math.round(((props.livre?.opening ?? 0) + debit - credit) * 100) / 100 };
  }, [props.livre]);
  const signedBalance = (n: number) => (n === 0 ? "0" : `${amount(Math.abs(n))} ${n > 0 ? "D" : "C"}`);

  const tierAccounts = useMemo(
    () => props.accounts.filter((a) => /^(40|41|42)/.test(a.code)),
    [props.accounts],
  );

  const visibleLettrageLines = useMemo(() => {
    let rows = props.lettrageLines;
    if (props.lettrageAccountFilter) {
      rows = rows.filter((l) => l.accountId === props.lettrageAccountFilter);
    }
    if (onlyUnlettered) {
      rows = rows.filter((l) => !l.lettrage);
    }
    return rows;
  }, [props.lettrageLines, props.lettrageAccountFilter, onlyUnlettered]);

  const lettrageSelection = useMemo(() => {
    const set = new Set(selectedLineIds);
    const picked = props.lettrageLines.filter((l) => set.has(l.id) && !l.lettrage);
    const debit = picked.reduce((s, l) => s + l.debit, 0);
    const credit = picked.reduce((s, l) => s + l.credit, 0);
    const accountIds = new Set(picked.map((l) => l.accountId));
    const balanced = picked.length >= 2 && accountIds.size === 1 && Math.abs(debit - credit) <= 0.01;
    return { count: picked.length, debit, credit, diff: debit - credit, sameAccount: accountIds.size <= 1, balanced, ids: picked.map((l) => l.id) };
  }, [props.lettrageLines, selectedLineIds]);

  const letteredGroups = useMemo(() => {
    const groups = new Map<string, { key: string; accountId: string; accountCode: string; code: string; count: number; total: number }>();
    for (const l of props.lettrageLines) {
      if (!l.lettrage) continue;
      const key = `${l.accountId}:${l.lettrage}`;
      const g = groups.get(key) ?? { key, accountId: l.accountId, accountCode: l.accountCode, code: l.lettrage, count: 0, total: 0 };
      g.count += 1;
      g.total += l.debit;
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.accountCode.localeCompare(b.accountCode) || a.code.localeCompare(b.code));
  }, [props.lettrageLines]);

  // ─── Navigation filtres ───────────────────────────────────────────────
  function nav(over: Record<string, string | null>) {
    const p = new URLSearchParams(props.query);
    for (const [k, v] of Object.entries(over)) {
      if (v === null || v === "" || v === "ALL") p.delete(k);
      else p.set(k, v);
    }
    const s = p.toString();
    const base = props.basePath ?? "/comptabilite";
    router.push(s ? `${base}?${s}` : base);
  }

  function exportCsv() {
    const header = "Compte;Libellé;Classe;Débit;Crédit;Solde";
    const rows = props.balance.map(
      (r) => `${r.code};${r.label};${r.class};${r.debit};${r.credit};${r.balance}`,
    );
    const csv = "\uFEFF" + [header, ...rows, `;TOTAL;;${totalD};${totalC};${totalD - totalC}`].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `balance-${props.fiscalYear?.label ?? "exercice"}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function exportPdf() {
    // États officiels calculés côté serveur : grand livre par compte et
    // balance générale à 6 colonnes (solde d'ouverture, totaux, visas).
    if ((tab === "livre" && props.livre?.account) || tab === "balance") {
      const q = new URLSearchParams();
      q.set("type", tab === "livre" ? "grand-livre" : "balance");
      if (tab === "livre" && props.livre?.account) q.set("compte", props.livre.account.id);
      if (props.fiscalYear) q.set("ex", props.fiscalYear.id);
      if (props.agencyFilter !== "ALL") q.set("agence", props.agencyFilter);
      // Téléchargement d'un fichier servi par une route API (pas une page) :
      // lien temporaire plutôt qu'une navigation du routeur.
      const a = document.createElement("a");
      a.href = `/api/rapports/comptable?${q.toString()}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    setPdfLoading(true);
    setError(null);
    try {
      const fyLabel = props.fiscalYear?.label ?? "Exercice courant";
      const scopeLabel = props.agencyFilter === "ALL" ? "Toutes agences" : props.agencyFilter;
      let payload: Record<string, unknown>;
      if (tab === "journaux") {
        payload = {
          key: `journaux-${fyLabel}`,
          title: `Journal des écritures — ${fyLabel}`,
          subtitle: `SYSCOHADA révisé · ${scopeLabel}`,
          period: fyLabel,
          orientation: "landscape",
          headers: ["Date", "Journal", "Pièce", "Libellé", "Débit", "Crédit"],
          rows: props.entries.map((e) => [e.date, e.journal, e.reference ?? "—", e.label, amount(e.debit), amount(e.credit)]),
        };
      } else if (tab === "livre" && props.livre?.account) {
        payload = {
          key: `grand-livre-${props.livre.account.code}-${fyLabel}`,
          title: `Grand livre ${props.livre.account.code} — ${props.livre.account.label}`,
          subtitle: `SYSCOHADA révisé · ${scopeLabel} · ${fyLabel}`,
          period: fyLabel,
          orientation: "landscape",
          headers: ["Date", "Journal", "Pièce", "Libellé", "Débit", "Crédit"],
          rows: props.livre.rows.map((l) => [l.date, l.journal, l.reference ?? "—", l.label, amount(l.debit), amount(l.credit)]),
        };
      } else if (tab === "bilan") {
        payload = {
          key: `bilan-synthetique-${fyLabel}`,
          title: `Bilan synthétique — ${fyLabel}`,
          subtitle: `SYSCOHADA révisé · ${scopeLabel}`,
          period: fyLabel,
          kpis: [
            { label: "Total Actif", value: fcfa(Math.round(aggregates.bilanActif)) },
            { label: "Total Passif", value: fcfa(Math.round(aggregates.bilanPassif)) },
            { label: "Résultat net", value: fcfa(Math.round(aggregates.resultat)) },
          ],
          headers: ["Classe", "Intitulé", "Actif (FCFA)", "Passif (FCFA)"],
          rows: [1, 2, 3, 4, 5].map((c) => {
            const val = aggregates.byClass.get(c) ?? { actif: 0, passif: 0 };
            return [`Classe ${c}`, CLASS_NAMES[c] ?? "", amount(Math.round(val.actif)), amount(Math.round(val.passif))];
          }),
        };
      } else if (tab === "cr") {
        payload = {
          key: `compte-resultat-${fyLabel}`,
          title: `Compte de résultat synthétique — ${fyLabel}`,
          subtitle: `SYSCOHADA révisé · ${scopeLabel}`,
          period: fyLabel,
          kpis: [
            { label: "Produits (cl. 7 et 8)", value: fcfa(Math.round(aggregates.produits)) },
            { label: "Charges (cl. 6 et 8)", value: fcfa(Math.round(aggregates.charges)) },
            { label: "Résultat net", value: fcfa(Math.round(aggregates.resultat)) },
          ],
          headers: ["Rubrique", "Montant (FCFA)"],
          rows: [
            ["Total Produits (classe 7 et produits HAO de la classe 8)", amount(Math.round(aggregates.produits))],
            ["Total Charges (classe 6, charges HAO, participation et impôt de la classe 8)", amount(Math.round(aggregates.charges))],
            ["Résultat net de l'exercice (131/139)", amount(Math.round(aggregates.resultat))],
          ],
        };
      } else if (tab === "flux") {
        payload = {
          key: `flux-tresorerie-${fyLabel}`,
          title: `Flux de trésorerie — ${fyLabel}`,
          subtitle: `SYSCOHADA révisé · ${scopeLabel}`,
          period: fyLabel,
          kpis: [
            { label: "Encaissements", value: fcfa(Math.round(fluxTotals.encaissements)) },
            { label: "Décaissements", value: fcfa(Math.round(fluxTotals.decaissements)) },
            { label: "Variation nette", value: fcfa(Math.round(fluxTotals.net)) },
          ],
          headers: ["Compte", "Libellé", "Encaissements", "Décaissements", "Variation"],
          rows: props.flux.map((f) => [f.code, f.label, amount(f.debit), amount(f.credit), amount(f.debit - f.credit)]),
        };
      } else {
        payload = {
          key: `balance-generale-${fyLabel}`,
          title: `Balance générale — ${fyLabel}`,
          subtitle: `SYSCOHADA révisé · ${scopeLabel}`,
          period: fyLabel,
          orientation: "landscape",
          kpis: [
            { label: "Total Débit", value: fcfa(Math.round(totalD)) },
            { label: "Total Crédit", value: fcfa(Math.round(totalC)) },
            { label: "Équilibre", value: balanced ? "Équilibrée" : "Déséquilibrée" },
          ],
          headers: ["Compte", "Libellé", "Classe", "Débit", "Crédit", "Solde"],
          rows: [
            ...props.balance.map((r) => [
              r.code,
              r.label,
              CLASS_NAMES[r.class] ?? `Cl. ${r.class}`,
              amount(r.debit),
              amount(r.credit),
              amount(r.balance),
            ]),
            ["", "TOTAUX", "", amount(Math.round(totalD * 100) / 100), amount(Math.round(totalC * 100) / 100), amount(Math.round((totalD - totalC) * 100) / 100)],
          ],
        };
      }

      const res = await fetch("/api/rapports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Impossible de générer le PDF.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${String(payload.key)}-${new Date().toISOString().slice(0, 10)}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur PDF.");
    } finally {
      setPdfLoading(false);
    }
  }

  function closeYear() {
    if (!props.fiscalYear) return;
    setError(null);
    setShowClose(false);
    startTransition(async () => {
      const res = await closeFiscalYearAction(props.fiscalYear!.id);
      if (res.ok) {
        setNotice(`Exercice ${props.fiscalYear!.label} clôturé.`);
        router.refresh();
      } else {
        setError(res.error ?? "Erreur.");
      }
    });
  }

  function confirmReverse() {
    if (!reverseTarget) return;
    const id = reverseTarget.id;
    setError(null);
    setNotice(null);
    setReverseTarget(null);
    startTransition(async () => {
      const res = await reverseEntryAction(id);
      if (res.ok) {
        setNotice(res.message ?? "Écriture extournée.");
        router.refresh();
      } else {
        setError(res.error ?? "Erreur d'extourne.");
      }
    });
  }

  function toggleLineSelection(id: string) {
    setSelectedLineIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function applyManualLettrage() {
    if (!lettrageSelection.balanced) return;
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await letterLinesAction(lettrageSelection.ids);
      if (res.ok) {
        setSelectedLineIds([]);
        setNotice(res.message ?? "Lettrage appliqué.");
        router.refresh();
      } else {
        setError(res.error ?? "Erreur de lettrage.");
      }
    });
  }

  function runAutoLettrage() {
    const targetAccountId = props.lettrageAccountFilter ?? tierAccounts[0]?.id;
    if (!targetAccountId) return;
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await autoLetterAction(targetAccountId);
      if (res.ok) {
        setSelectedLineIds([]);
        setNotice(res.message ?? "Auto-lettrage exécuté.");
        router.refresh();
      } else {
        setError(res.error ?? "Erreur d'auto-lettrage.");
      }
    });
  }

  function runUnletter(accountId: string, code: string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await unletterCodeAction(accountId, code);
      if (res.ok) {
        setNotice(res.message ?? "Délettrage effectué.");
        router.refresh();
      } else {
        setError(res.error ?? "Erreur de délettrage.");
      }
    });
  }

  const yearOpen = props.fiscalYear?.status === "OPEN";

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* ─── En-tête ─────────────────────────────────────────── */}
      <header className="page-head">
        <div>
          <span className="eyebrow">Comptabilité · SYSCOHADA révisé</span>
          <h1 style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            {props.lockTab ? TABS.find((t) => t.key === props.lockTab)?.label ?? "Comptabilité" : "Comptabilité"}
            {props.fiscalYear && (
              <span className={`pill ${yearOpen ? "green" : "gray"}`}><i />
                Exercice {props.fiscalYear.label} — {yearOpen ? "Ouvert" : "Clôturé"}
              </span>
            )}
          </h1>
          <p>{props.lockTab ? TAB_HELP[props.lockTab] ?? "" : "Journaux, grand livre, balance, bilan, compte de résultat et flux de trésorerie."}</p>
        </div>
        <div className="head-actions">
          {props.fiscalYears && props.fiscalYears.length > 1 && (
            <select
              aria-label="Exercice comptable"
              value={props.fiscalYear?.id ?? ""}
              onChange={(e) => nav({ exercice: e.target.value, compte: null })}
              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 12.5 }}
            >
              {props.fiscalYears.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          )}
          <select
            aria-label="Filtre analytique par agence"
            value={props.agencyFilter}
            onChange={(e) => nav({ agence: e.target.value === "ALL" ? null : e.target.value, compte: null })}
            style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 12.5 }}
          >
            <option value="ALL">Toutes les agences</option>
            {props.agencies.map((a) => (
              <option key={a.code} value={a.code}>{a.code} — {a.name}</option>
            ))}
          </select>
          {props.canExport && (
            <>
              {((tab === "livre" && props.livre?.account) || tab === "balance") && (
                <PdfPreviewButton
                  url={`/api/rapports/comptable?${new URLSearchParams({
                    inline: "1",
                    type: tab === "livre" ? "grand-livre" : "balance",
                    ...(tab === "livre" && props.livre?.account ? { compte: props.livre.account.id } : {}),
                    ...(props.fiscalYear ? { ex: props.fiscalYear.id } : {}),
                    ...(props.agencyFilter !== "ALL" ? { agence: props.agencyFilter } : {}),
                  }).toString()}`}
                  title={tab === "livre" ? "Grand livre" : "Balance générale"}
                  className="btn btn-secondary"
                />
              )}
              <button className="btn btn-primary" onClick={exportPdf} disabled={pdfLoading}>
                {pdfLoading ? <Spinner size={14} /> : <FileDown size={14} />} Télécharger PDF
              </button>
              <button className="btn btn-secondary" onClick={exportCsv}>
                <Download size={14} /> CSV
              </button>
            </>
          )}
          {yearOpen && props.canClose && (
            <button className="btn btn-danger" onClick={() => setShowClose(true)}>
              <Lock size={14} /> Clôturer l&apos;exercice
            </button>
          )}
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ margin: 0, color: "var(--green)", fontSize: 12.5 }}>{notice}</p>}

      {!props.lockTab && <ComptaNav current="ecritures" />}

      {/* ─── Onglets (absents dans une fenêtre dédiée) ───────── */}
      {!props.lockTab && <nav className="seg" aria-label="États comptables">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={tab === t.key ? "is-active" : undefined}
            aria-pressed={tab === t.key}
          >
            {t.label}
          </button>
        ))}
      </nav>}

      {/* ═══ Balance générale ═══ */}
      {tab === "balance" && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Balance générale</h2>
              <p>{props.balance.length} compte(s) mouvementé(s) — analytique {props.agencyFilter === "ALL" ? "toutes agences" : props.agencyFilter}</p>
            </div>
            <span className={`pill ${balanced ? "green" : "red"}`}><i />{balanced ? "Balance équilibrée" : "Balance déséquilibrée"}</span>
          </header>
          <div className="table-wrap" style={{ maxHeight: 560, overflowY: "auto" }}>
            <table className="tbl">
              <thead>
                <tr><th>Compte</th><th>Libellé</th><th>Classe</th><th className="num">Débit</th><th className="num">Crédit</th><th className="num">Solde</th></tr>
              </thead>
              <tbody>
                {props.balance.map((a) => (
                  <tr key={a.code}>
                    <td className="cell-strong num">{a.code}</td>
                    <td className="cell-muted" style={{ fontSize: 12 }}>{a.label}</td>
                    <td className="cell-muted">{CLASS_NAMES[a.class] ?? `Classe ${a.class}`}</td>
                    <td className="num">{a.debit ? amount(a.debit) : "—"}</td>
                    <td className="num">{a.credit ? amount(a.credit) : "—"}</td>
                    <td className="num cell-strong" style={{ color: a.balance >= 0 ? "var(--ink)" : "var(--red, #e5484d)" }}>
                      {amount(a.balance)}
                    </td>
                  </tr>
                ))}
                {props.balance.length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune écriture sur la période.</td></tr>
                )}
              </tbody>
              {props.balance.length > 0 && (
                <tfoot>
                  <tr style={{ borderTop: "2px solid var(--line)", fontWeight: 700 }}>
                    <td colSpan={3} style={{ textAlign: "right", paddingRight: 12 }}>Totaux</td>
                    <td className="num">{amount(Math.round(totalD * 100) / 100)}</td>
                    <td className="num">{amount(Math.round(totalC * 100) / 100)}</td>
                    <td className="num solde-total">{amount(Math.round((totalD - totalC) * 100) / 100)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      )}

      {/* ═══ Journaux ═══ */}
      {tab === "journaux" && (
        <section className="card">
          <header className="card-head">
            <div><h2>Journal des écritures</h2><p>{props.entries.length} écriture(s) — cliquer un journal pour filtrer</p></div>
          </header>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "0 16px 10px" }}>
            <button
              className={`btn btn-sm ${!props.journalFilter ? "btn-primary" : "btn-secondary"}`}
              onClick={() => nav({ journal: null })}
            >
              Tous
            </button>
            {props.journals.map((j) => (
              <button
                key={j.id}
                className={`btn btn-sm ${props.journalFilter === j.code ? "btn-primary" : "btn-secondary"}`}
                onClick={() => nav({ journal: props.journalFilter === j.code ? null : j.code })}
              >
                {j.code} — {j.label}
              </button>
            ))}
          </div>
          <div className="table-wrap" style={{ maxHeight: 540, overflowY: "auto" }}>
            <table className="tbl">
              <thead>
                <tr><th>Date</th><th>Journal</th><th>Pièce</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th>{props.canReverse && <th />}</tr>
              </thead>
              <tbody>
                {props.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="cell-muted" style={{ whiteSpace: "nowrap" }}>{e.date}</td>
                    <td><span className="pill blue"><i />{e.journal}</span></td>
                    <td className="cell-muted num" style={{ fontSize: 11 }}>{e.reference ?? "—"}</td>
                    <td className="cell-strong" style={{ fontSize: 12 }}>{e.label}</td>
                    <td className="num">{e.debit ? amount(e.debit) : ""}</td>
                    <td className="num">{e.credit ? amount(e.credit) : ""}</td>
                    {props.canReverse && (
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        {e.posted && !e.isReversed ? (
                          <button
                            className="btn btn-secondary btn-sm"
                            disabled={pending}
                            onClick={() => setReverseTarget(e)}
                            title="Contre-passer cette écriture (droit EXTOURNER_ECRITURE)"
                          >
                            <RotateCcw size={13} /> Extourner
                          </button>
                        ) : (
                          <span className="cell-muted" style={{ fontSize: 11 }}>
                            {e.isReversed ? "Extournée" : ""}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {props.entries.length === 0 && (
                  <tr><td colSpan={props.canReverse ? 7 : 6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune écriture.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ═══ Grand livre ═══ */}
      {tab === "livre" && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Grand livre</h2>
              <p>{props.livre?.account ? `Compte ${props.livre.account.code} — ${props.livre.account.label}` : "Sélectionnez un compte"}</p>
            </div>
          </header>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "0 16px 10px", maxHeight: 110, overflowY: "auto" }}>
            {props.accounts.map((a) => (
              <button
                key={a.id}
                className={`btn btn-sm ${props.accountFilter === a.id ? "btn-primary" : "btn-secondary"}`}
                onClick={() => nav({ compte: props.accountFilter === a.id ? null : a.id })}
              >
                {a.code}
              </button>
            ))}
          </div>
          {props.livre ? (
            <div className="table-wrap" style={{ maxHeight: 480, overflowY: "auto" }}>
              <table className="tbl">
                <thead>
                  <tr><th>Date</th><th>Journal</th><th>Pièce</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th><th className="num">Solde</th></tr>
                </thead>
                <tbody>
                  <tr style={{ background: "var(--accent-soft, #eef2ff)" }}>
                    <td colSpan={4} className="cell-strong" style={{ fontSize: 12 }}>Solde d&apos;ouverture (report à nouveau)</td>
                    <td className="num" /><td className="num" />
                    <td className="num cell-strong">{signedBalance(livreOpening)}</td>
                  </tr>
                  {livreRunning.map((l) => (
                    <tr key={l.id}>
                      <td className="cell-muted" style={{ whiteSpace: "nowrap" }}>{l.date}</td>
                      <td><span className="pill gray"><i />{l.journal}</span></td>
                      <td className="cell-muted num" style={{ fontSize: 11 }}>{l.reference ?? "—"}</td>
                      <td className="cell-strong" style={{ fontSize: 12 }}>{l.label}</td>
                      <td className="num">{l.debit ? amount(l.debit) : ""}</td>
                      <td className="num">{l.credit ? amount(l.credit) : ""}</td>
                      <td className="num">{signedBalance(l.running)}</td>
                    </tr>
                  ))}
                  {props.livre.rows.length === 0 && (
                    <tr><td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune écriture sur ce compte pour l&apos;exercice.</td></tr>
                  )}
                  <tr style={{ fontWeight: 700, borderTop: "2px solid var(--line)" }}>
                    <td colSpan={4}>Totaux de l&apos;exercice · solde de clôture</td>
                    <td className="num">{amount(livreTotals.debit)}</td>
                    <td className="num">{amount(livreTotals.credit)}</td>
                    <td className="num">{signedBalance(livreTotals.closing)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <p style={{ padding: "0 16px 20px", fontSize: 12.5, color: "var(--muted)" }}>
              Sélectionnez un compte ci-dessus pour afficher son grand livre.
            </p>
          )}
        </section>
      )}

      {/* ═══ Lettrage tiers ═══ */}
      {tab === "lettrage" && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Lettrage des comptes de tiers</h2>
              <p>Rapprochez factures et règlements (401 fournisseurs, 411 clients) — débit = crédit.</p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                aria-label="Compte de tiers à lettrer"
                value={props.lettrageAccountFilter ?? ""}
                onChange={(e) => {
                  setSelectedLineIds([]);
                  nav({ lettrageCompte: e.target.value || null });
                }}
                style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 12.5 }}
              >
                <option value="">Tous les comptes de tiers (40/41/42)</option>
                {tierAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.code} — {a.label}</option>
                ))}
              </select>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={onlyUnlettered}
                  onChange={(e) => setOnlyUnlettered(e.target.checked)}
                />
                Non lettrées uniquement
              </label>
              {props.canEdit && (
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={pending || !(props.lettrageAccountFilter || tierAccounts[0]?.id)}
                  onClick={runAutoLettrage}
                >
                  <Sparkles size={13} /> Auto-lettrer
                </button>
              )}
            </div>
          </header>

          {props.canEdit && (
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "10px 16px", background: "var(--surface-2)", borderBottom: "1px solid var(--line-2)" }}>
              <span style={{ fontSize: 12.5 }}>
                <CheckSquare size={14} style={{ display: "inline", verticalAlign: -2, marginRight: 6 }} />
                <b>{lettrageSelection.count}</b> ligne(s) sélectionnée(s) · Débit{" "}
                <b className="num">{amount(Math.round(lettrageSelection.debit))}</b> · Crédit{" "}
                <b className="num">{amount(Math.round(lettrageSelection.credit))}</b> · Écart{" "}
                <b className="num" style={{ color: Math.abs(lettrageSelection.diff) <= 0.01 ? "var(--green)" : "var(--red)" }}>
                  {amount(Math.round(lettrageSelection.diff * 100) / 100)}
                </b>
              </span>
              {!lettrageSelection.sameAccount && (
                <span className="pill red"><i />Même compte requis</span>
              )}
              <button
                className="btn btn-primary btn-sm"
                style={{ marginLeft: "auto" }}
                disabled={pending || !lettrageSelection.balanced}
                onClick={applyManualLettrage}
              >
                <Link2 size={13} /> Lettrer la sélection
              </button>
            </div>
          )}

          <div className="table-wrap" style={{ maxHeight: 460, overflowY: "auto" }}>
            <table className="tbl">
              <thead>
                <tr>
                  {props.canEdit && <th style={{ width: 34 }} />}
                  <th>Compte</th>
                  <th>Date</th>
                  <th>Journal</th>
                  <th>Pièce</th>
                  <th>Libellé</th>
                  <th className="num">Débit</th>
                  <th className="num">Crédit</th>
                  <th>Lettrage</th>
                </tr>
              </thead>
              <tbody>
                {visibleLettrageLines.map((l) => {
                  const checked = selectedLineIds.includes(l.id);
                  return (
                    <tr key={l.id}>
                      {props.canEdit && (
                        <td>
                          {!l.lettrage && (
                            <input
                              type="checkbox"
                              aria-label={`Sélectionner ${l.label}`}
                              checked={checked}
                              onChange={() => toggleLineSelection(l.id)}
                            />
                          )}
                        </td>
                      )}
                      <td className="cell-strong num">{l.accountCode}</td>
                      <td className="cell-muted" style={{ whiteSpace: "nowrap" }}>{l.date}</td>
                      <td><span className="pill gray"><i />{l.journal}</span></td>
                      <td className="cell-muted num" style={{ fontSize: 11 }}>{l.reference ?? "—"}</td>
                      <td className="cell-strong" style={{ fontSize: 12 }}>{l.label}</td>
                      <td className="num">{l.debit ? amount(l.debit) : ""}</td>
                      <td className="num">{l.credit ? amount(l.credit) : ""}</td>
                      <td>
                        {l.lettrage ? (
                          <span className="pill green" style={{ gap: 6 }}>
                            <i />{l.lettrage}
                          </span>
                        ) : (
                          <span className="cell-muted" style={{ fontSize: 11 }}>Non lettrée</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visibleLettrageLines.length === 0 && (
                  <tr>
                    <td colSpan={props.canEdit ? 9 : 8} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>
                      {onlyUnlettered ? "Aucune ligne non lettrée sur ces comptes." : "Aucune ligne sur les comptes de tiers."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {props.canEdit && letteredGroups.length > 0 && (
            <div style={{ padding: "12px 16px", borderTop: "1px solid var(--line-2)", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>Groupes lettrés :</span>
              {letteredGroups.slice(0, 18).map((g) => (
                <button
                  key={g.key}
                  className="btn btn-secondary btn-sm"
                  disabled={pending}
                  title={`Délettrer ${g.accountCode} · ${g.code} (${g.count} lignes, ${amount(Math.round(g.total))} FCFA)`}
                  onClick={() => runUnletter(g.accountId, g.code)}
                >
                  <Unlink2 size={12} /> {g.accountCode} · {g.code} ({g.count})
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ═══ Bilan ═══ */}
      {tab === "bilan" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, alignItems: "start" }}>
          <section className="card">
            <header className="card-head">
              <div><h2>Actif</h2><p>Classes 1 à 5 — soldes débiteurs</p></div>
              <TrendingUp size={16} style={{ color: "var(--green)" }} />
            </header>
            <div className="card-body">
              <b className="num" style={{ fontSize: 24, display: "block", marginBottom: 12 }}>{fcfa(Math.round(aggregates.bilanActif))}</b>
              <div className="meter" style={{ marginBottom: 14 }}>
                <i style={{ width: `${Math.min(100, (aggregates.bilanActif / Math.max(1, aggregates.bilanActif + aggregates.bilanPassif)) * 100)}%`, background: "linear-gradient(90deg,#12b886,#4ade80)" }} />
              </div>
              {[1, 2, 3, 4, 5].map((c) => {
                const row = aggregates.byClass.get(c);
                if (!row?.actif) return null;
                return (
                  <div key={c} style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, padding: "6px 0", borderBottom: "1px solid var(--line-2)" }}>
                    <span>{c} — {CLASS_NAMES[c]}</span>
                    <b className="num">{amount(Math.round(row.actif))}</b>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card">
            <header className="card-head">
              <div><h2>Passif</h2><p>Classes 1 à 5 — soldes créditeurs + résultat</p></div>
              <Scale size={16} style={{ color: "var(--accent, #4f46e5)" }} />
            </header>
            <div className="card-body">
              <b className="num" style={{ fontSize: 24, display: "block", marginBottom: 12 }}>{fcfa(Math.round(aggregates.bilanPassif))}</b>
              <div className="meter violet" style={{ marginBottom: 14 }}>
                <i style={{ width: `${Math.min(100, (aggregates.bilanPassif / Math.max(1, aggregates.bilanActif + aggregates.bilanPassif)) * 100)}%` }} />
              </div>
              {[1, 2, 3, 4, 5].map((c) => {
                const row = aggregates.byClass.get(c);
                if (!row?.passif) return null;
                return (
                  <div key={c} style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, padding: "6px 0", borderBottom: "1px solid var(--line-2)" }}>
                    <span>{c} — {CLASS_NAMES[c]}</span>
                    <b className="num">{amount(Math.round(row.passif))}</b>
                  </div>
                );
              })}
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, padding: "8px 0 0", fontWeight: 600 }}>
                <span>Résultat {aggregates.resultat >= 0 ? "(bénéfice)" : "(perte)"}</span>
                <b className="num" style={{ color: aggregates.resultat >= 0 ? "var(--green)" : "var(--red, #e5484d)" }}>
                  {aggregates.resultat >= 0 ? "+" : ""}{amount(Math.round(aggregates.resultat))}
                </b>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ═══ Compte de résultat ═══ */}
      {tab === "cr" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 20, alignItems: "start" }}>
          <section className="card">
            <header className="card-head"><div><h2>Produits</h2><p>Classe 7 et produits HAO (classe 8)</p></div></header>
            <div className="card-body">
              <b className="num" style={{ fontSize: 24, color: "var(--green)", display: "block" }}>{fcfa(Math.round(aggregates.produits))}</b>
              {props.balance.filter((r) => (r.class === 7 || (r.class === 8 && r.balance < 0)) && r.balance !== 0).slice(0, 10).map((r) => (
                <div key={r.code} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "5px 0", borderBottom: "1px solid var(--line-2)" }}>
                  <span className="cell-muted">{r.code} — {r.label}</span>
                  <b className="num">{amount(Math.round(-r.balance))}</b>
                </div>
              ))}
            </div>
          </section>
          <section className="card">
            <header className="card-head"><div><h2>Charges</h2><p>Classe 6, charges HAO et impôt (classe 8)</p></div></header>
            <div className="card-body">
              <b className="num" style={{ fontSize: 24, color: "var(--red, #e5484d)", display: "block" }}>{fcfa(Math.round(aggregates.charges))}</b>
              {props.balance.filter((r) => (r.class === 6 || (r.class === 8 && r.balance > 0)) && r.balance !== 0).slice(0, 10).map((r) => (
                <div key={r.code} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "5px 0", borderBottom: "1px solid var(--line-2)" }}>
                  <span className="cell-muted">{r.code} — {r.label}</span>
                  <b className="num">{amount(Math.round(r.balance))}</b>
                </div>
              ))}
            </div>
          </section>
          <section className="card">
            <header className="card-head"><div><h2>Résultat</h2><p>Produits − charges</p></div></header>
            <div className="card-body" style={{ textAlign: "center", paddingTop: 30 }}>
              <b className="num" style={{ fontSize: 30, color: aggregates.resultat >= 0 ? "var(--green)" : "var(--red, #e5484d)" }}>
                {aggregates.resultat >= 0 ? "+" : ""}{fcfa(Math.round(aggregates.resultat))}
              </b>
              <p style={{ marginTop: 10, fontSize: 12.5, color: "var(--muted)" }}>
                {aggregates.resultat >= 0 ? "Bénéfice de l'exercice" : "Perte de l'exercice"} — provisoire
              </p>
            </div>
          </section>
        </div>
      )}

      {/* ═══ Flux de trésorerie ═══ */}
      {tab === "flux" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 20, alignItems: "start" }}>
          <section className="card">
            <header className="card-head">
              <div><h2>Flux de trésorerie</h2><p>Comptes de classe 5 — mouvements de la période</p></div>
              <Landmark size={16} style={{ color: "var(--faint)" }} />
            </header>
            <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[
                { label: "Encaissements", value: fluxTotals.encaissements, color: "var(--green)" },
                { label: "Décaissements", value: fluxTotals.decaissements, color: "var(--red, #e5484d)" },
                { label: "Variation nette", value: fluxTotals.net, color: fluxTotals.net >= 0 ? "var(--green)" : "var(--red, #e5484d)", strong: true },
              ].map((r) => (
                <div key={r.label} style={{ display: "flex", justifyContent: "space-between", padding: "10px 12px", borderRadius: 10, background: "var(--surface-3, #f4f6fb)", fontWeight: r.strong ? 700 : 500 }}>
                  <span style={{ fontSize: 13 }}>{r.label}</span>
                  <span className="num" style={{ fontSize: r.strong ? 17 : 14, color: r.color }}>{fcfa(Math.round(r.value))}</span>
                </div>
              ))}
            </div>
          </section>
          <section className="card">
            <header className="card-head"><div><h2>Détail par compte</h2><p>{props.flux.length} compte(s) de trésorerie mouvementé(s)</p></div></header>
            <div className="table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
              <table className="tbl">
                <thead><tr><th>Compte</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th><th className="num">Net</th></tr></thead>
                <tbody>
                  {props.flux.map((f) => {
                    const net = f.debit - f.credit;
                    return (
                      <tr key={f.code}>
                        <td className="cell-strong num">{f.code}</td>
                        <td className="cell-muted" style={{ fontSize: 12 }}>{f.label}</td>
                        <td className="num">{f.debit ? amount(Math.round(f.debit)) : "—"}</td>
                        <td className="num">{f.credit ? amount(Math.round(f.credit)) : "—"}</td>
                        <td className="num cell-strong" style={{ color: net >= 0 ? "var(--green)" : "var(--red, #e5484d)" }}>
                          {net >= 0 ? "+" : ""}{amount(Math.round(net))}
                        </td>
                      </tr>
                    );
                  })}
                  {props.flux.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun mouvement de trésorerie.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ─── Confirmation extourne ───────────────────────────── */}
      {reverseTarget && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgb(10 18 40 / 45%)", display: "grid", placeItems: "center" }}
          onClick={() => setReverseTarget(null)}
        >
          <div className="card" style={{ width: 440, maxWidth: "92vw" }} onClick={(e) => e.stopPropagation()}>
            <header className="card-head">
              <div><h2>Extourner l&apos;écriture</h2><p>{reverseTarget.journal} · {reverseTarget.date}</p></div>
            </header>
            <div className="card-body">
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                Une écriture de contre-passation (débit ↔ crédit) sera générée pour{" "}
                <b style={{ color: "var(--ink)" }}>{reverseTarget.label}</b> ({amount(reverseTarget.debit)} FCFA).
                L&apos;écriture d&apos;origine reste intacte dans le journal.
              </p>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
                <button className="btn btn-secondary" onClick={() => setReverseTarget(null)}>Annuler</button>
                <button className="btn btn-primary" disabled={pending} onClick={confirmReverse}>
                  <RotateCcw size={14} /> {pending ? <><Spinner size={13} /> Extourne…</> : "Confirmer l'extourne"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Confirmation clôture ────────────────────────────── */}
      {showClose && props.fiscalYear && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgb(10 18 40 / 45%)", display: "grid", placeItems: "center" }}
          onClick={() => setShowClose(false)}
        >
          <div className="card" style={{ width: 420, maxWidth: "92vw" }} onClick={(e) => e.stopPropagation()}>
            <header className="card-head">
              <div><h2>Clôturer l&apos;exercice</h2><p>Exercice {props.fiscalYear.label}</p></div>
            </header>
            <div className="card-body">
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                La clôture fige le statut de l&apos;exercice et journalise l&apos;opération. Les écritures
                comptables historiques sont conservées. Cette action est irréversible depuis l&apos;interface.
              </p>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
                <button className="btn btn-secondary" onClick={() => setShowClose(false)}>Annuler</button>
                <button className="btn btn-danger" disabled={pending} onClick={closeYear}>
                  <Lock size={14} /> {pending ? <><Spinner size={13} /> Clôture…</> : "Confirmer la clôture"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
