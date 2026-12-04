import Link from "next/link";
import { Building2, FileText, ImageIcon, Mail, MapPin, Pencil, Phone } from "lucide-react";

export interface CompanyOverviewProps {
  company: {
    name: string;
    legalForm: string | null;
    taxId: string | null;
    rccm: string | null;
    shareCapital: number | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    logoUrl: string | null;
    currency: string;
    country: string;
  };
  documentHeader: string | null;
  canEditCompany: boolean;
  agenciesCount?: number;
}

export function CompanyOverviewCard({ company, documentHeader, canEditCompany, agenciesCount }: CompanyOverviewProps) {
  const initials = company.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    <section
      className="card"
      style={{
        padding: "18px 20px",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 18,
        background: "linear-gradient(135deg, var(--surface) 0%, #f8faff 100%)",
        borderLeft: "4px solid var(--accent-strong, #4338ca)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16, minWidth: 260, flex: "1 1 360px" }}>
        {company.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={company.logoUrl}
            alt={company.name}
            style={{
              width: 68,
              height: 68,
              borderRadius: 14,
              objectFit: "contain",
              background: "#fff",
              border: "1px solid var(--line)",
              padding: 6,
              flexShrink: 0,
            }}
          />
        ) : (
          <div
            style={{
              width: 68,
              height: 68,
              borderRadius: 14,
              display: "grid",
              placeItems: "center",
              background: "linear-gradient(135deg, #4338ca, #1e1b4b)",
              color: "#fff",
              fontWeight: 800,
              fontSize: 20,
              flexShrink: 0,
            }}
          >
            {initials || <Building2 size={26} />}
          </div>
        )}

        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="eyebrow" style={{ margin: 0 }}>Entreprise administrée</span>
            {company.legalForm && <span className="pill blue"><i />{company.legalForm}</span>}
            <span className="pill gray"><i />{company.currency} · {company.country}</span>
            {typeof agenciesCount === "number" && (
              <span className="pill teal"><i />{agenciesCount} site(s)</span>
            )}
          </div>
          <h2 style={{ margin: "4px 0 4px", fontSize: 19, fontWeight: 800, color: "var(--ink)" }}>
            {company.name}
          </h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 12, color: "var(--muted)" }}>
            {company.taxId && <span>NIU / NCC : <b style={{ color: "var(--ink-2)" }}>{company.taxId}</b></span>}
            {company.rccm && <span>RCCM : <b style={{ color: "var(--ink-2)" }}>{company.rccm}</b></span>}
            {company.shareCapital != null && (
              <span>Capital : <b style={{ color: "var(--ink-2)" }}>{company.shareCapital.toLocaleString("fr-FR")} {company.currency}</b></span>
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
            {company.address && <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><MapPin size={12} /> {company.address}</span>}
            {company.phone && <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Phone size={12} /> {company.phone}</span>}
            {company.email && <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Mail size={12} /> {company.email}</span>}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-end", flex: "0 1 auto" }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <span className={`pill ${company.logoUrl ? "green" : "amber"}`}>
            <ImageIcon size={11} /> {company.logoUrl ? "Logo configuré" : "Logo par défaut"}
          </span>
          <span className={`pill ${documentHeader ? "green" : "amber"}`}>
            <FileText size={11} /> {documentHeader ? "En-tête documents défini" : "En-tête à personnaliser"}
          </span>
        </div>
        {documentHeader && (
          <div
            style={{
              maxWidth: 340,
              fontSize: 11.5,
              color: "var(--ink-2)",
              background: "var(--surface)",
              border: "1px dashed var(--line)",
              borderRadius: 8,
              padding: "6px 10px",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
            title={documentHeader}
          >
            En-tête : {documentHeader}
          </div>
        )}
        {canEditCompany && (
          <Link className="btn btn-primary btn-sm" href="/administration/parametrage?tab=societe">
            <Pencil size={13} /> Logo, en-tête &amp; fiche société
          </Link>
        )}
      </div>
    </section>
  );
}
