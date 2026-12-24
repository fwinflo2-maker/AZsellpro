"use client";

import { useState } from "react";
import { Building2, CalendarRange, Database, FileText, Hash, Landmark, Scale, Upload, Wallet } from "lucide-react";
import { SocieteSection } from "./sections/societe";
import { ExercicesSection } from "./sections/exercices";
import { ReferentielsSection } from "./sections/referentiels";
import { NumerotationSection } from "./sections/numerotation";
import { ModelesSection } from "./sections/modeles";
import { ComptableSection } from "./sections/comptable";
import { SauvegardesSection } from "./sections/sauvegardes";
import { ImportsSection } from "./sections/imports";
import { TresorerieSection } from "./sections/tresorerie";
import type { ImportKind } from "@/lib/imports";
import type { PlanVersionStatusView } from "./sections/comptable";

interface Props {
  initialTab?: string;
  registers: { id: string; code: string; name: string; agency: string; isActive: boolean }[];
  banks: { id: string; name: string; bankName: string }[];
  canCreateRegister: boolean; canCreateBank: boolean;
  coffreAgency: string | null;
  planStatus: PlanVersionStatusView | null;
  canEdit: boolean; canDelete: boolean; canClose: boolean; canReopen: boolean; canExport: boolean;
  company: {
    name: string; legalForm: string; taxId: string; rccm: string;
    shareCapital: number | null; address: string; phone: string; email: string;
    country: string; currency: string; logoUrl: string;
    documentHeader: string; documentFooter: string; quoteLabel: string;
  } | null;
  fiscalYears: { id: string; label: string; status: string; startDate: string; endDate: string }[];
  currencies: { id: string; code: string; name: string; symbol: string; rate: number; effectiveFrom: string; isActive: boolean }[];
  taxRates: { id: string; code: string; label: string; rate: number; type: string; effectiveFrom: string; effectiveTo: string; isActive: boolean }[];
  sequences: { id: string; docType: string; agencyId: string; agencyLabel: string; prefix: string; nextNumber: number; padding: number; pattern: string }[];
  agencies: { id: string; code: string; name: string }[];
  templates: { id: string; docType: string; name: string; headerText: string; footerText: string; legalMentions: string; showLogo: boolean; showPrices: boolean; isDefault: boolean }[];
  accounts: { id: string; code: string; label: string; class: number; parentId: string | null }[];
  defaultAccounts: Record<string, string>;
  defaultAccountKeys: { key: string; label: string; example: string; prefix: string }[];
  backups: { id: string; kind: string; status: string; filePath: string; sizeBytes: number; startedAt: string; finishedAt: string; error: string }[];
  imports: { id: string; kind: string; fileName: string; totalRows: number; okRows: number; createdAt: string; issues: { row: number; field: string; message: string }[] }[];
  importSpecs: Record<ImportKind, { label: string; columns: string; required: string[] }>;
}

const TABS = [
  { key: "societe", label: "Société", icon: Building2 },
  { key: "exercices", label: "Exercices", icon: CalendarRange },
  { key: "referentiels", label: "Devises & taxes", icon: Scale },
  { key: "numerotation", label: "Numérotation", icon: Hash },
  { key: "modeles", label: "Modèles", icon: FileText },
  { key: "comptable", label: "Plan comptable", icon: Landmark },
  { key: "tresorerie", label: "Banques & caisses", icon: Wallet },
  { key: "sauvegardes", label: "Sauvegardes", icon: Database },
  { key: "imports", label: "Imports", icon: Upload },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export function ParametrageClient(props: Props) {
  const validTabs = new Set<string>(TABS.map((t) => t.key));
  const [tab, setTab] = useState<TabKey>(
    props.initialTab && validTabs.has(props.initialTab) ? (props.initialTab as TabKey) : "societe",
  );
  const { canEdit, canDelete, canClose, canReopen, canExport } = props;

  const companyForm = props.company
    ? { ...props.company, shareCapital: props.company.shareCapital != null ? String(props.company.shareCapital) : "" }
    : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <nav className="admin-tabs" aria-label="Sections du paramétrage">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.key} className={`admin-tab ${tab === t.key ? "is-active" : ""}`} onClick={() => setTab(t.key)} type="button">
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </nav>

      {tab === "societe" && <SocieteSection company={companyForm} canEdit={canEdit} />}
      {tab === "exercices" && <ExercicesSection years={props.fiscalYears} canEdit={canEdit} canClose={canClose} canReopen={canReopen} />}
      {tab === "referentiels" && <ReferentielsSection currencies={props.currencies} taxRates={props.taxRates} canEdit={canEdit} />}
      {tab === "numerotation" && <NumerotationSection sequences={props.sequences} agencies={props.agencies} canEdit={canEdit} />}
      {tab === "modeles" && <ModelesSection templates={props.templates} companyName={props.company?.name ?? ""} canEdit={canEdit} canDelete={canDelete} />}
      {tab === "comptable" && <ComptableSection planStatus={props.planStatus} accounts={props.accounts} defaultAccounts={props.defaultAccounts} defaultAccountKeys={props.defaultAccountKeys} canEdit={canEdit} />}
      {tab === "tresorerie" && <TresorerieSection coffreAgency={props.coffreAgency} registers={props.registers} banks={props.banks} agencies={props.agencies} canCreateRegister={props.canCreateRegister} canCreateBank={props.canCreateBank} />}
      {tab === "sauvegardes" && <SauvegardesSection backups={props.backups} canEdit={canEdit} canView={canEdit || canExport} />}
      {tab === "imports" && <ImportsSection specs={props.importSpecs} imports={props.imports} canEdit={canEdit} />}
    </div>
  );
}
