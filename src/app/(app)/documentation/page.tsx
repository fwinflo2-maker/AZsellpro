import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import {
  ArrowRight, BookOpenCheck, Bot, Boxes, Calculator, ChartColumnBig, Crown, Landmark, Lightbulb, MessagesSquare,
  HelpCircle, Percent, Receipt, ShoppingCart, Trophy, UserCog, Wallet, WifiOff, type LucideIcon,
} from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { APP_NAME, APP_RELEASE, APP_VERSION, DESKTOP_VERSION } from "@/lib/app-info";
import { helpForProfile } from "@/lib/help-access";
import { RobotFace } from "@/components/assistant-robot";
import { AziAskButton } from "@/components/azi-ask-button";
import { DocSearch } from "./doc-search";

export const instant = false;

const ICONS: Record<string, LucideIcon> = {
  start: BookOpenCheck, sales: Receipt, cash: Wallet, stock: Boxes, purchases: ShoppingCart, bank: Landmark,
  accounting: Calculator, tax: Percent, stats: ChartColumnBig, direction: Crown, trophy: Trophy, users: UserCog,
  chat: MessagesSquare, bot: Bot, offline: WifiOff,
};

/** **gras** → <b>, après échappement HTML (texte de la base d'aide, jamais saisi par un utilisateur). */
function bold(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
}

export default async function DocumentationPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  // Seuls les chapitres et questions des fonctions accessibles au profil sont affichés.
  const { sections, faq, okLinks } = helpForProfile(ctx);

  return (
    <div className="doc-page">
      <header className="doc-hero">
        <div className="doc-hero-copy">
          <span className="doc-hero-eyebrow">Aide · Documentation</span>
          <h1>Guide d&apos;utilisation {APP_NAME}</h1>
          <p>Le guide des fonctions disponibles pour votre profil <b>{ctx.profile.roleLabel}</b> : {sections.length} chapitres et {faq.length} réponses pas à pas.</p>
          <div className="doc-badges">
            <span><small>Version</small><b>{APP_VERSION}</b></span>
            <span><small>Application Windows</small><b>{DESKTOP_VERSION}</b></span>
            <span><small>Mise à jour</small><b>{APP_RELEASE}</b></span>
            <span><small>Référentiel</small><b>SYSCOHADA révisé</b></span>
            <span><small>Devise</small><b>FCFA</b></span>
          </div>
        </div>
        <div className="doc-hero-bot">
          <span className="doc-hero-robot"><RobotFace /></span>
          <p>Une question précise ? Azi vous répond en direct.</p>
          <AziAskButton className="doc-hero-ask"><Bot size={15} /> Demander à Azi</AziAskButton>
        </div>
      </header>

      <DocSearch />

      <nav className="doc-cards" aria-label="Thèmes">
        {sections.map((s) => {
          const Icon = ICONS[s.icon] ?? BookOpenCheck;
          return (
            <a key={s.id} href={`#${s.id}`} className="doc-card" data-doc-item={`${s.title} ${s.intro} ${s.keywords.join(" ")}`} style={{ ["--c" as string]: s.color }}>
              <span className="doc-card-icon"><Icon size={18} /></span>
              <b>{s.title}</b>
            </a>
          );
        })}
      </nav>

      <div className="doc-body">
        {sections.map((s, idx) => {
          const Icon = ICONS[s.icon] ?? BookOpenCheck;
          return (
            <section key={s.id} id={s.id} className="doc-section" style={{ ["--c" as string]: s.color }}
              data-doc-item={`${s.title} ${s.intro} ${s.keywords.join(" ")} ${(s.steps ?? []).flatMap((st) => st.items).join(" ")}`}>
              <header className="doc-section-head">
                <span className="doc-section-icon"><Icon size={22} /></span>
                <div>
                  <small>Chapitre {idx + 1}</small>
                  <h2>{s.title}</h2>
                </div>
              </header>
              <p className="doc-intro">{s.intro}</p>
              {s.steps?.map((st) => (
                <div key={st.title} className="doc-steps">
                  <h3>{st.title}</h3>
                  <ol>{st.items.map((it) => <li key={it}>{it}</li>)}</ol>
                </div>
              ))}
              {s.tip && <p className="doc-tip"><Lightbulb size={16} /> <span>{s.tip}</span></p>}
              {okLinks(s.links).length > 0 && (
                <div className="doc-links">
                  {okLinks(s.links).map((l) => <Link key={l.href} href={l.href} className="doc-link">{l.label} <ArrowRight size={14} /></Link>)}
                </div>
              )}
            </section>
          );
        })}
        {faq.length > 0 && (
          <section id="faq" className="doc-section doc-faq" style={{ ["--c" as string]: "#0b6fd6" }}
            data-doc-item={faq.map((f) => `${f.title} ${f.keywords.join(" ")} ${f.steps.join(" ")}`).join(" ")}>
            <header className="doc-section-head">
              <span className="doc-section-icon"><HelpCircle size={22} /></span>
              <div><small>Pas à pas</small><h2>Questions fréquentes</h2></div>
            </header>
            <div className="doc-faq-list">
              {faq.map((f) => (
                <details key={f.id} className="doc-faq-item" data-doc-item={`${f.title} ${f.keywords.join(" ")} ${f.steps.join(" ")}`}>
                  <summary>{f.title}</summary>
                  <ol>{f.steps.map((st) => <li key={st} dangerouslySetInnerHTML={{ __html: bold(st) }} />)}</ol>
                  {okLinks(f.links).length > 0 && (
                    <div className="doc-links">{okLinks(f.links).map((l) => <Link key={l.href} href={l.href} className="doc-link">{l.label} <ArrowRight size={14} /></Link>)}</div>
                  )}
                </details>
              ))}
            </div>
          </section>
        )}
        <p className="doc-empty" hidden>Aucun chapitre ne correspond à votre recherche. Essayez un autre mot ou demandez à Azi.</p>
      </div>
    </div>
  );
}
