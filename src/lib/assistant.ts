// Assistant AZsellpro+ (« Azi ») — moteur 100 % algorithmique, sans modèle d'IA.
//
// 1. Normalisation de la question (minuscules, sans accents, mots utiles).
// 2. Intentions reconnues par règles : salutation, remerciement, version,
//    notifications / messages, « que puis-je faire », chiffres de gestion
//    (direction / administration), aide sur la page courante.
// 3. Base de questions-réponses (lib/help-content.ts) notée par mots-clés.
// 4. Repli : sections de documentation, puis libellés des menus autorisés.
// 5. Recherche internet : encyclopédie Wikipédia (API publique, sans clé).
// Les liens proposés sont toujours filtrés sur les fenêtres autorisées au profil.

import type { SessionContext } from "@/lib/session";
import { scopeAgencyIds } from "@/lib/session";
import { classicMenus } from "@/lib/classic-home";
import { helpForProfile, isAllowed } from "@/lib/help-access";
import { canAccessDirection, canViewPerformance, directionSynthesis } from "@/lib/direction";
import { teamPerformance } from "@/lib/team-performance";
import { unreadCount } from "@/lib/notifications";
import { chatUnread } from "@/lib/chat";
import { pendingCountForUser } from "@/lib/approvals";
import { amount, fcfa } from "@/lib/format";
import { APP_NAME, APP_RELEASE, APP_VERSION, DESKTOP_VERSION } from "@/lib/app-info";
import { HELP_FAQ, HELP_SECTIONS, type HelpLink } from "@/lib/help-content";
import { prisma } from "@/lib/prisma";
import { tiersLedger } from "@/lib/tiers-ledger";
import { canSeeTiersBalance } from "@/lib/tiers-balance";
import { listDunning, levelLabel } from "@/lib/dunning";

export interface AssistantMessage { role: "user" | "assistant"; content: string }

// ─── Texte ──────────────────────────────────────────────────────────────────

const STOP = new Set([
  "le", "la", "les", "un", "une", "des", "de", "du", "d", "l", "au", "aux", "a", "et", "ou", "en", "sur", "pour", "par", "dans",
  "je", "j", "tu", "il", "elle", "on", "nous", "vous", "ils", "me", "m", "te", "se", "s", "mon", "ma", "mes", "ton", "ta", "tes",
  "son", "sa", "ses", "notre", "nos", "votre", "vos", "leur", "leurs", "ce", "cet", "cette", "ces", "ca", "c", "qui", "que", "qu",
  "quoi", "est", "sont", "suis", "etre", "ai", "as", "peux", "peut", "puis", "pouvez", "veux", "voudrais", "faut",
  "comment", "svp", "stp", "bien", "plus", "tres", "y", "ne", "pas", "si", "avec", "sans", "quel", "quelle", "quels", "quelles",
  "moi", "toi", "lui", "aide", "aider", "besoin", "dois", "doit",
]);

export function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, " ").replace(/[^a-z0-9%\s]/g, " ").replace(/\s+/g, " ").trim();
}

// Vocabulaire courant (abréviations, synonymes, langage parlé) ramené aux mots que
// comprend le moteur. Appliqué sur le texte normalisé, avant l'analyse.
/** Expression à frontières de mots (texte déjà normalisé : minuscules, sans accents). */
const W = (alts: string) => new RegExp("(?<![a-z0-9])(?:" + alts + ")(?![a-z0-9])", "g");
const SYNONYMS: [RegExp, string][] = [
  [W("fact|factu|facturette"), "facture"],
  [W("bordereau( de livraison)?|bon de livraison|bon de sortie"), "livraison"],
  [W("pro ?forma|proforma|offre de prix|cotation"), "devis"],
  [W("bon de commande|bc"), "commande"],
  [W("cheques?|mobile money|momo|airtel money"), "reglement"],
  [W("acompte|avance"), "reglement avance"],
  [W("benefice|gain"), "marge"],
  [W("tva|taxe sur la valeur ajoutee"), "tva"],
  [W("reduction|rabais|ristourne|remise"), "remise"],
  [W("magasin|entrepot"), "stocks"],
  [W("emettre|etablir|preparer|dresser|rediger"), "creer"],
  [W("clt|clts"), "client"],
  [W("fourn|frs|fss"), "fournisseur"],
  [W("compta"), "comptabilite"],
  [W("cmd|cde"), "commande"],
  [W("bl"), "livraison"],
  [W("regl|reglt"), "reglement"],
  [W("me doivent|nous doivent|qui doit|qui n a pas paye|n ont pas paye|non payes?|non regles?|pas payes?|traine(nt)? a payer|mauvais payeurs?"), "impaye retard"],
  [W("combien (me |nous )?doit|ce qu (il|elle|ils) (me |nous )?doi(t|vent)|je lui dois|nous lui devons"), "solde"],
  [W("argent|cash|liquidites?"), "tresorerie"],
  [W("chiffre d affaires?|ventes? du mois|combien (on|j ai|nous avons) vendu"), "ca resume"],
  [W("combien (il )?reste|en rayon|disponibles?"), "stocks"],
  [W("enlever|retirer|effacer"), "supprimer"],
  [W("corriger|changer|mettre a jour"), "modifier"],
];

function expand(n: string): string {
  let out = n;
  for (const [re, to] of SYNONYMS) out = out.replace(re, to);
  return out;
}

function tokens(n: string): string[] {
  return n.split(" ").filter((t) => t && !STOP.has(t));
}

/** Distance d'édition bornée (≤ max) — pour les fautes de frappe. */
function near(a: string, b: string, max = 1): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const c = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(c);
      if (c < best) best = c;
    }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** Correspondance tolérante : égalité, pluriel, radical commun (≥ 5 lettres). */
function matches(token: string, keyword: string): boolean {
  if (token === keyword) return true;
  const strip = (w: string) => w.replace(/(s|x)$/, "");
  if (strip(token) === strip(keyword)) return true;
  const min = Math.min(token.length, keyword.length);
  if (min >= 5 && (token.startsWith(keyword.slice(0, min)) || keyword.startsWith(token.slice(0, min)))) return true;
  // Faute de frappe : 1 lettre d'écart sur les mots d'au moins 7 lettres (2 au-delà de 10).
  if (min >= 7) return near(token, keyword, min >= 11 ? 2 : 1);
  return false;
}

const has = (toks: string[], words: string[]) => words.some((w) => toks.some((t) => matches(t, w)));

// ─── Droits : fenêtres autorisées (lib/help-access.ts) ─────────────────────

const linkList = (links: HelpLink[]) => links.map((l) => `[${l.label}](${l.href})`).join(" · ");

// ─── Chiffres de gestion (direction / administration) ───────────────────────

export const canSeeFigures = (ctx: SessionContext) => !!ctx.companyId && (canAccessDirection(ctx) || canViewPerformance(ctx));

async function figuresAnswer(ctx: SessionContext, toks: string[], firstName: string): Promise<string> {
  const agencyIds = scopeAgencyIds(ctx);
  const period = has(toks, ["annee", "annuel", "exercice"]) ? "year" : has(toks, ["trimestre", "trimestriel"]) ? "quarter" : "month";
  const [s, p] = await Promise.all([
    directionSynthesis(ctx.companyId!, agencyIds, period, null).catch(() => null),
    teamPerformance(ctx.companyId!, agencyIds, period, null).catch(() => null),
  ]);
  if (!s) return "Je n'arrive pas à calculer les chiffres pour le moment. Réessayez dans un instant ou ouvrez la [Synthèse consolidée](/direction/synthese).";
  const k = s.kpis;
  const trend = (v: number | null) => (v == null ? "" : ` (${v >= 0 ? "en hausse de " : "en baisse de "}${Math.abs(v)} % par rapport à la période précédente)`);
  const out: string[] = [];

  if (has(toks, ["agence", "agences", "succursale"])) {
    if (!s.byAgency.length) return `Aucune facture n'a été émise sur la période (${s.period}).`;
    const best = s.byAgency[0];
    out.push(`**Ventes par agence — ${s.period}**`);
    out.push(s.byAgency.map((a, i) => `${i + 1}. ${a.code} — ${a.name} : ${fcfa(a.ca)} HT, ${a.invoices} facture(s)${k.ca > 0 ? `, ${Math.round((a.ca / k.ca) * 1000) / 10} % du total` : ""}${a.ca > 0 ? `, marge ${Math.round((a.marge / a.ca) * 1000) / 10} %` : ""}`).join("\n"));
    out.push(`L'agence qui vend le plus est **${best.code} — ${best.name}**.`);
    out.push("Détail : [Synthèse consolidée](/direction/synthese) · [Journal de gestion](/statistiques#repartitions)");
    return out.join("\n\n");
  }

  if (p && has(toks, ["vendeur", "vendeurs", "meilleur", "classement", "equipe", "collaborateur", "commercial", "commerciaux", "caissier", "caissiers"])) {
    const sellers = p.members.filter((m) => m.revenue > 0);
    out.push(`**Classement des vendeurs — ${s.period}**`);
    if (!sellers.length) out.push("Aucune vente attribuée sur la période.");
    else out.push(sellers.slice(0, 10).map((m, i) => `${i + 1}. ${m.name} (${m.role}) : ${fcfa(m.revenue)} HT, ${m.invoices} facture(s), panier moyen ${fcfa(m.avgBasket)}${m.conversionRate != null ? `, ${m.conversionRate} % de devis transformés` : ""}`).join("\n"));
    const gaps = p.members.filter((m) => m.cashVariance > 0);
    if (gaps.length) out.push(`Écarts de caisse : ${gaps.map((m) => `${m.name} ${fcfa(m.cashVariance)}`).join(" ; ")}.`);
    out.push("Détail : [Performance des équipes](/direction/performance)");
    return out.join("\n\n");
  }

  out.push(`Voici le résumé commercial, ${firstName} — **${s.period}** :`);
  out.push([
    `- Chiffre d'affaires HT : **${fcfa(k.ca)}** sur ${k.caCount} facture(s)${trend(s.variations.ca)}.`,
    `- Marge commerciale : **${fcfa(k.marge)}**${k.margeRate != null ? `, soit un taux de marque de ${k.margeRate} %` : ""}${trend(s.variations.marge)}.`,
    k.caCount ? `- Panier moyen : ${fcfa(Math.round(k.ca / k.caCount))} HT par facture.` : "",
    p ? `- Encaissements clients : ${fcfa(p.totals.collected)} ; ${p.activeSellers} vendeur(s) actif(s).` : "",
    `- Créances clients à recouvrer : ${fcfa(k.receivable)} ; dettes fournisseurs : ${fcfa(k.payable)}.`,
    `- Trésorerie bancaire : ${fcfa(k.treasury)} ; stock valorisé : ${fcfa(k.stockValue)}.`,
    k.pendingApprovals ? `- ${k.pendingApprovals} validation(s) en attente.` : "",
    k.alerts ? `- ${k.alerts} alerte(s) active(s).` : "",
  ].filter(Boolean).join("\n"));

  // Lecture commentée (règles simples d'analyse).
  const notes: string[] = [];
  if (s.variations.ca != null) notes.push(s.variations.ca >= 0 ? "Les ventes progressent : bonne dynamique commerciale." : "Les ventes reculent : vérifiez les relances de devis et l'activité des vendeurs.");
  if (k.margeRate != null && k.margeRate < 15) notes.push("Le taux de marque est faible (moins de 15 %) : surveillez les remises et les prix d'achat.");
  if (k.ca > 0 && k.receivable > k.ca) notes.push("Les créances dépassent le CA de la période : priorisez le recouvrement ([Balance âgée](/balance-agee) et [Relances clients](/relances)).");
  if (s.byAgency.length > 1) notes.push(`Agence en tête : ${s.byAgency[0].code} (${fcfa(s.byAgency[0].ca)}).`);
  const top = p?.members.find((m) => m.revenue > 0);
  if (top) notes.push(`Meilleur vendeur : ${top.name} (${fcfa(top.revenue)}).`);
  if (notes.length) out.push(`**Lecture :** ${notes.join(" ")}`);
  out.push("Pour aller plus loin : [Synthèse consolidée](/direction/synthese) · [Journal de gestion](/statistiques) · [Performance](/direction/performance)");
  return out.join("\n\n");
}

// ─── Recherche internet (Wikipédia, sans clé d'API) ─────────────────────────

const WEB_PREFIX = /^(recherche(r)?( sur internet)?|cherche(r)?( sur internet)?|google|internet|c est quoi|c est qui|qu est ce que|qu est ce qu|definition( de| du| des)?|definis|explique moi|que signifie|que veut dire)\s+/;

async function salesRepsAnswer(ctx: SessionContext, firstName: string): Promise<string> {
  const { listSalesReps, loadSaleLines, dayTargets, summarizeReps } = await import("@/lib/sales-reps");
  const today = new Date().toISOString().slice(0, 10);
  const from = `${today.slice(0, 8)}01`;
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const agencyIds = scopeAgencyIds(ctx);
  const reps = (await listSalesReps(ctx.companyId!, { activeOnly: true, agencyIds })).filter(Boolean);
  if (!reps.length) return `Aucune vendeuse n'est encore déclarée, ${firstName}. Ajoutez-les dans [Vendeuses (commerciales)](/vendeuses) avec leur objectif journalier : elles seront attribuées aux ventes au client comptoir.`;
  const lines = await loadSaleLines(ctx.companyId!, agencyIds, { gte: new Date(`${from}T00:00:00Z`), lt: end });
  const sums = summarizeReps(reps, lines, await dayTargets(reps.map((r) => r.id), from, today), from, today, today)
    .sort((a, b) => b.today.ca - a.today.ca);
  const out = [`**Vendeuses (commerciales) — ventes comptoir aujourd'hui et depuis le début du mois**`];
  out.push(sums.map((x, i) => `${i + 1}. ${x.rep.name} : aujourd'hui ${fcfa(x.today.ca)} HT / objectif ${fcfa(x.today.target)} (écart ${x.today.gap >= 0 ? "+" : ""}${fcfa(x.today.gap)}) · mois ${fcfa(x.ca)}${x.pct != null ? ` (${x.pct} % de l'objectif)` : ""}`).join("\n"));
  const behind = sums.filter((x) => x.today.target > 0 && x.today.ca < x.today.target).map((x) => x.rep.name);
  if (behind.length) out.push(`Sous l'objectif du jour : ${behind.join(", ")}.`);
  out.push("Détail : [Vendeuses (commerciales)](/vendeuses) · [Ventes par vendeuse](/rapports/etats?etat=ventes-vendeuse)");
  return out.join("\n\n");
}

async function webSearch(question: string): Promise<string> {
  const term = normalize(question).replace(WEB_PREFIX, "").replace(/^(un|une|le|la|les|l|d|de|du|des)\s+/, "").trim() || question;
  const headers = { "User-Agent": "AZsellproAssistant/1.0", "Api-User-Agent": "AZsellproAssistant/1.0" };
  const google = `https://www.google.com/search?q=${encodeURIComponent(question)}`;
  try {
    const res = await fetch(`https://fr.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(term)}&limit=4`, { headers, signal: AbortSignal.timeout(8000) });
    const data = (await res.json()) as { pages?: { key: string; title: string; description?: string | null }[] };
    const pages = data.pages ?? [];
    if (!pages.length) return `Je n'ai rien trouvé dans l'encyclopédie pour « ${term} ». Vous pouvez [lancer la recherche sur Google](${google}).`;
    const sum = await fetch(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pages[0].key)}`, { headers, signal: AbortSignal.timeout(8000) });
    const s = (await sum.json()) as { title?: string; extract?: string; content_urls?: { desktop?: { page?: string } } };
    const url = s.content_urls?.desktop?.page ?? `https://fr.wikipedia.org/wiki/${encodeURIComponent(pages[0].key)}`;
    const others = pages.slice(1).map((p) => `[${p.title}](https://fr.wikipedia.org/wiki/${encodeURIComponent(p.key)})`).join(" · ");
    return [
      `🌐 **${s.title ?? pages[0].title}**`,
      s.extract ?? pages[0].description ?? "",
      `Source : [Wikipédia](${url})`,
      others ? `Voir aussi : ${others}` : "",
      `Pour plus de résultats : [rechercher sur Google](${google}).`,
    ].filter(Boolean).join("\n\n");
  } catch {
    return `La recherche internet ne répond pas pour le moment. Vous pouvez [lancer la recherche sur Google](${google}).`;
  }
}

// ─── Moteur ─────────────────────────────────────────────────────────────────

const GREET = ["bonjour", "bonsoir", "salut", "hello", "coucou", "hey", "bjr", "slt", "yo"];
const THANKS = ["merci", "super", "parfait", "genial", "top", "ok", "daccord", "cool", "excellent"];
const FIGURE_WORDS = ["resume", "synthese", "chiffre", "chiffres", "ca", "marge", "taux", "realise", "realises", "realisee", "tresorerie", "creances", "dettes", "classement", "meilleur", "bilan", "point", "performance", "vendu", "vendus", "combien"];
const HOWTO_WORDS = ["creer", "ajouter", "modifier", "supprimer", "enregistrer", "saisir", "ouvrir", "cloturer", "imprimer", "transformer", "payer", "faire", "nouveau", "nouvelle", "sortir", "consulter"];

// Fréquence de chaque mot-clé ancre : un mot rare (« brouillard ») pèse plus
// qu'un mot partagé par plusieurs fiches (« caisse »).
const ANCHOR_FREQ = new Map<string, number>();
for (const f of HELP_FAQ) for (const k of f.keywords) if (k.startsWith("+")) ANCHOR_FREQ.set(k.slice(1), (ANCHOR_FREQ.get(k.slice(1)) ?? 0) + 1);

function scoreFaq(toks: string[]) {
  return HELP_FAQ.map((f) => {
    const anchors = f.keywords.filter((k) => k.startsWith("+")).map((k) => k.slice(1));
    const others = f.keywords.filter((k) => !k.startsWith("+"));
    const hit = anchors.filter((k) => toks.some((t) => matches(t, k)));
    const o = others.filter((k) => toks.some((t) => matches(t, k))).length;
    const a = hit.reduce((sum, k) => sum + 3 + 2 / (ANCHOR_FREQ.get(k) ?? 1), 0);
    return { f, score: hit.length ? a + o : 0 };
  }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
}

function scoreSections(toks: string[]) {
  return HELP_SECTIONS.map((s) => ({ s, score: s.keywords.filter((k) => toks.some((t) => matches(t, k))).length }))
    .filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
}


// ─── Soldes des tiers (balance auxiliaire) ──────────────────────────────────

/** Tiers dont le nom (ou le code) figure dans la question. */
async function findTiersInQuestion(ctx: SessionContext, n: string, opts: { force?: boolean } = {}) {
  const companyId = ctx.companyId!;
  const [customers, suppliers] = await Promise.all([
    canSeeTiersBalance(ctx, "customer") || opts.force ? prisma.customer.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }) : [],
    canSeeTiersBalance(ctx, "supplier") && !opts.force ? prisma.supplier.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }) : [],
  ]);
  const hits: { kind: "customer" | "supplier"; id: string; code: string; name: string; score: number }[] = [];
  const padded = ` ${n} `;
  for (const [kind, list] of [["customer", customers], ["supplier", suppliers]] as const) {
    for (const t of list) {
      const nameN = normalize(t.name);
      const words = nameN.split(" ").filter((w) => w.length >= 3);
      let score = 0;
      if (nameN && padded.includes(` ${nameN} `)) score = 100 + nameN.length;
      else if (padded.includes(` ${normalize(t.code)} `)) score = 90;
      else if (words.length && words.every((w) => padded.includes(` ${w} `))) score = 50 + words.length;
      if (score) hits.push({ kind, id: t.id, code: t.code, name: t.name, score });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 3);
}

async function tiersBalanceAnswer(ctx: SessionContext, n: string): Promise<string | null> {
  const hits = await findTiersInQuestion(ctx, n);
  if (!hits.length) return null;
  const lines: string[] = [];
  for (const h of hits) {
    const ledger = await tiersLedger(ctx.companyId!, h.kind, { agencyIds: ctx.agency ? [ctx.agency.id] : null });
    const t = ledger.byParty.get(h.id) ?? { debit: 0, credit: 0 };
    const bal = t.debit - t.credit;
    const isC = h.kind === "customer";
    const nature = Math.abs(bal) < 0.005 ? "compte soldé"
      : isC ? (bal > 0 ? `**débiteur** de ${amount(bal)} F — le client nous doit` : `**créditeur** de ${amount(-bal)} F — avance reçue (présentée en 419)`)
        : (bal < 0 ? `**créditeur** de ${amount(-bal)} F — nous devons au fournisseur` : `**débiteur** de ${amount(bal)} F — avance versée (présentée en 409)`);
    lines.push(`**${h.name}** (${isC ? "client" : "fournisseur"} ${h.code}) : débit ${amount(t.debit)} F · crédit ${amount(t.credit)} F · solde ${nature}.\n[Relevé de compte](/releve-tiers?type=${isC ? "clients" : "fournisseurs"}&id=${h.id})`);
  }
  return `${lines.join("\n\n")}\n\nVue d'ensemble : [Créances / Dettes](/creances-dettes).`;
}

async function overdueAnswer(ctx: SessionContext): Promise<string> {
  const rows = await listDunning(ctx);
  if (!rows.length) return "Aucune facture client échue : rien à relancer. 🎉";
  const total = rows.reduce((s, r) => s + r.overdue, 0);
  const top = rows.slice(0, 5).map((r) => `- **${r.name}** : ${amount(Math.round(r.overdue))} F échus, retard max ${r.maxLate} j → ${levelLabel(r.suggested).toLowerCase()} proposé(e)`);
  return `${rows.length} client(s) ont des factures échues pour **${amount(Math.round(total))} F** :

${top.join("\n")}

[Relances clients](/relances) · [Balance âgée](/balance-agee)`;
}

/** Identifiant de la fiche d'aide la mieux notée (sans droits ni données) — sert aux tests de compréhension. */
export function bestFaqId(question: string): string | null {
  const best = scoreFaq(tokens(expand(normalize(question))))[0];
  return best && best.score >= 3 ? best.f.id : null;
}

/** Vrai si la réponse est un repli (question non comprise) : sert au journal des questions. */
export const isUnknownReply = (reply: string) => reply.startsWith("Je n'ai pas bien compris") || reply.startsWith("Je ne suis pas sûr d'avoir bien compris");

export async function askAssistant(ctx: SessionContext, history: AssistantMessage[], opts: { path: string; web: boolean }): Promise<string> {
  const question = history[history.length - 1]?.content.trim() ?? "";
  let n = expand(normalize(question));
  // Question de suite (« et pour Dupont ? », « et le mois dernier ? ») : on la
  // rattache à la question précédente de l'utilisateur.
  if (/^(et|ensuite|aussi|pareil|meme chose)( |$)/.test(n) || (n.split(" ").length <= 3 && /^(pour|avec|chez|de) /.test(n))) {
    const prevUser = history.slice(0, -1).reverse().find((m) => m.role === "user");
    if (prevUser) n = `${expand(normalize(prevUser.content))} ${n.replace(/^(et|ensuite|aussi|pareil|meme chose) +/, "")}`;
  }
  const toks = tokens(n);
  const all = n.split(" ");
  const firstName = ctx.profile.name.split(/\s+/)[0] || ctx.profile.name;
  const help = helpForProfile(ctx);
  const { allowed, okLinks } = help;
  const outOfProfile = (title: string) =>
    `« ${title} » ne fait pas partie de votre profil (**${ctx.profile.roleLabel}**) : je ne peux donc pas vous guider sur cette fonction. Si vous en avez besoin, demandez à votre administrateur.\n\nDemandez-moi « que puis-je faire ? » pour voir vos fonctions.`;

  if (!n) return "Posez-moi votre question : je vous guide dans le logiciel.";

  // Recherche internet explicite.
  if (opts.web || /^(recherche|cherche|google|internet)\b/.test(n)) return webSearch(question);

  // Salutations / remerciements.
  if (all.length <= 4 && all.some((w) => GREET.includes(w))) {
    const counts = await statusCounts(ctx);
    return `Bonjour ${firstName} 👋 ${counts}\n\nQue souhaitez-vous faire ? Par exemple : « créer une facture », « clôturer ma caisse »${canSeeFigures(ctx) ? ", « résumé du mois »" : ""}.`;
  }
  if (all.length <= 4 && all.some((w) => THANKS.includes(w))) return `Avec plaisir, ${firstName} ! Je reste là si besoin.`;

  // Version du logiciel.
  if (has(toks, ["version", "release"]) && !has(toks, HOWTO_WORDS)) {
    return `${APP_NAME} version **${APP_VERSION}** (${APP_RELEASE}) — application Windows ${DESKTOP_VERSION}. Les nouveautés sont décrites dans la [Documentation](/documentation).`;
  }

  // Notifications / messages / validations.
  if (has(toks, ["notification", "message", "invitation", "validation"]) && !has(toks, HOWTO_WORDS)
    && !has(toks, ["groupe", "ecrire", "envoyer", "circuit", "configurer", "parametrer"])
    && (toks.length <= 2 || all.some((w) => ["ai", "j", "combien", "nouveaux", "nouvelles", "non", "lus", "mes", "attente", "recu", "recus"].includes(w)))) {
    return `${await statusCounts(ctx)}\n\n[Notifications](/notifications) · [Messagerie](/messagerie)${isAllowed("/validation", allowed) ? " · [Validations](/validation)" : ""}`;
  }

  // Ce que l'utilisateur peut faire.
  if ((has(toks, ["fonction", "fonctionnalite", "menu", "droits"]) || /que (puis|peux) je faire|quoi faire/.test(n)) && !has(toks, HOWTO_WORDS.filter((w) => w !== "faire"))) {
    const menus = classicMenus(ctx).map((m) => `- **${m.label}** : ${m.items.filter((i): i is Exclude<typeof i, "sep"> => i !== "sep").slice(0, 6).map((i) => `[${i.label}](${i.href})`).join(", ")}`);
    return `Avec votre profil **${ctx.profile.roleLabel}**, vous avez accès à :\n\n${menus.join("\n")}\n\nDemandez-moi « comment … » pour le pas à pas d'une fonction.`;
  }

  // Action directe : « faire une facture pour Dupont » ouvre la fenêtre avec le client choisi.
  if (ctx.companyId && ctx.can("sales", "create") && has(toks, HOWTO_WORDS) && has(toks, ["facture", "devis", "commande", "livraison"])) {
    const hit = (await findTiersInQuestion(ctx, n, { force: true })).find((h) => h.kind === "customer");
    if (hit) {
      const doc = has(toks, ["devis"]) ? { label: "devis", href: "/ventes/devis/nouveau" }
        : has(toks, ["livraison"]) ? { label: "livraison", href: "/ventes/livraisons/nouvelle" }
        : has(toks, ["commande"]) ? { label: "commande", href: "/ventes/commandes/nouvelle" }
        : { label: "facture", href: "/ventes/factures/nouvelle" };
      return `C'est prêt, ${firstName} : [Ouvrir un(e) ${doc.label} pour ${hit.name}](${doc.href}?client=${hit.id}) — le client est déjà sélectionné, il ne reste qu'à ajouter les articles.`;
    }
  }

  // Solde d'un client / fournisseur nommé, impayés à relancer.
  if (!has(toks, HOWTO_WORDS) && (canSeeTiersBalance(ctx, "customer") || canSeeTiersBalance(ctx, "supplier"))) {
    if (has(toks, ["solde", "doit", "dois", "devons", "debit", "credit", "debiteur", "crediteur", "releve", "compte", "encours", "situation"])) {
      const ans = await tiersBalanceAnswer(ctx, n);
      if (ans) return ans;
    }
    if (canSeeTiersBalance(ctx, "customer") && (has(toks, ["impaye", "impayes", "relancer", "retard", "retards", "echu", "echues", "echus"]) || /qui (me|nous) doi/.test(n))) {
      return overdueAnswer(ctx);
    }
  }

  // Vendeuses : ventes du jour / du mois face aux objectifs.
  if (has(toks, ["vendeuse", "vendeuses", "objectif", "objectifs", "commerciale", "commerciales", "commerciaux"]) && !has(toks, HOWTO_WORDS) && canViewPerformance(ctx)) {
    return salesRepsAnswer(ctx, firstName);
  }

  // Chiffres de gestion.
  if (has(toks, FIGURE_WORDS) && !has(toks, HOWTO_WORDS)) {
    if (canSeeFigures(ctx)) return figuresAnswer(ctx, toks, firstName);
    if (isAllowed("/statistiques", allowed)) return "Vos chiffres détaillés (ventes, achats, dépenses, caisse, crédits) sont dans le [Journal de gestion](/statistiques).";
    return "Les chiffres consolidés de l'entreprise sont réservés à la direction et à l'administration. Je peux en revanche vous guider sur vos fonctions : demandez « que puis-je faire ? ».";
  }

  // Aide sur la fenêtre courante.
  if (/\b(ici|cette page|cette fenetre|cet ecran|page actuelle)\b/.test(n) && opts.path) {
    const base = opts.path.split(/[?#]/)[0];
    const faq = help.faq.find((f) => f.links?.some((l) => l.href.split(/[?#]/)[0] === base));
    if (faq) return formatFaq(faq, okLinks);
    const sec = help.sections.find((s) => s.links?.some((l) => base.startsWith(l.href.split(/[?#]/)[0])));
    if (sec) return formatSection(sec, okLinks);
  }

  // Base de questions-réponses.
  const faqs = scoreFaq(toks);
  if (faqs.length && faqs[0].score >= 3) {
    const best = faqs[0].f;
    if (best.id === "presentation") return presentation(ctx);
    // Meilleure correspondance hors profil : on le dit, sauf si une fiche autorisée répond presque aussi bien.
    const visibleBest = faqs.find((x) => help.isVisibleFaq(x.f) && x.score >= faqs[0].score - 1);
    if (!visibleBest) return outOfProfile(best.title);
    const also = faqs.filter((x) => x.f !== visibleBest.f && help.isVisibleFaq(x.f) && x.score >= Math.max(3, visibleBest.score - 1)).slice(0, 2).map((x) => x.f.title);
    return formatFaq(visibleBest.f, okLinks) + (also.length ? `\n\nVoir aussi : ${also.map((t) => `« ${t} »`).join(", ")} — demandez-le moi.` : "");
  }

  // Sections de documentation (uniquement celles du profil).
  const secs = scoreSections(toks);
  if (secs.length) {
    const ok = secs.find((x) => help.sections.includes(x.s) && x.score >= secs[0].score);
    if (!ok) return outOfProfile(secs[0].s.title);
    return formatSection(ok.s, okLinks);
  }

  // Menus autorisés dont le libellé correspond.
  const menuHits: HelpLink[] = [];
  for (const m of classicMenus(ctx)) for (const it of m.items) {
    if (it === "sep") continue;
    const lt = tokens(normalize(it.label));
    if (toks.some((t) => lt.some((w) => matches(t, w)))) menuHits.push({ label: it.label, href: it.href });
  }
  if (menuHits.length) return `Voici les fenêtres qui correspondent à votre demande :\n\n${menuHits.slice(0, 6).map((l) => `- [${l.label}](${l.href})`).join("\n")}`;

  // Questions de culture générale → encyclopédie.
  if (/^(c est quoi|c est qui|qu est ce|definition|que signifie|que veut dire|explique)/.test(n)) return webSearch(question);

  // Suggestions : fiches visibles dont le titre ressemble le plus à la question.
  const near3 = help.faq.filter((f) => help.isVisibleFaq(f))
    .map((f) => ({ f, sc: tokens(normalize(f.title)).filter((w) => toks.some((t) => matches(t, w))).length }))
    .filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc).slice(0, 3);
  if (near3.length) return `Je ne suis pas sûr d'avoir bien compris, ${firstName}. Vouliez-vous dire :

${near3.map((x) => `- « ${x.f.title} »`).join("\n")}

Recopiez la question qui vous convient, ou reformulez avec d'autres mots.`;

  return [
    `Je n'ai pas bien compris, ${firstName}. Essayez avec des mots simples, par exemple :`,
    "- « comment créer une facture »\n- « ouvrir la caisse »\n- « faire un inventaire »\n- « payer un fournisseur »" + (canSeeFigures(ctx) ? "\n- « résumé du mois » ou « meilleur vendeur »" : ""),
    "Pour une question générale, activez le 🌐 (recherche internet). Le guide complet est dans la [Documentation](/documentation).",
  ].join("\n\n");
}

function presentation(ctx: SessionContext): string {
  const menus = classicMenus(ctx).map((m) => `- **${m.label}** : ${m.items.filter((i): i is Exclude<typeof i, "sep"> => i !== "sep").map((i) => i.label).slice(0, 8).join(", ")}`);
  return [
    `**${APP_NAME}** (version ${APP_VERSION}) est un ERP de gestion commerciale, de stock, de trésorerie et de comptabilité SYSCOHADA révisé, pensé pour les entreprises multi-agences, avec messagerie interne et application Windows utilisable hors ligne.`,
    `Avec votre profil **${ctx.profile.roleLabel}**, voici ce que vous pouvez utiliser :`,
    menus.join("\n"),
    "Demandez-moi « comment … » pour le pas à pas d'une fonction, ou ouvrez la [Documentation](/documentation).",
  ].join("\n\n");
}

function formatFaq(f: (typeof HELP_FAQ)[number], okLinks: (l?: HelpLink[]) => HelpLink[]): string {
  const links = okLinks(f.links);
  const missing = (f.links?.length ?? 0) > 0 && links.length === 0;
  return [
    `**${f.title}**`,
    f.steps.map((s, i) => `${i + 1}. ${s}`).join("\n"),
    links.length ? `👉 ${linkList(links)}` : "",
    missing ? "Cette fonction ne fait pas partie de votre profil : demandez à votre administrateur si vous en avez besoin." : "",
  ].filter(Boolean).join("\n\n");
}

function formatSection(s: (typeof HELP_SECTIONS)[number], okLinks: (l?: HelpLink[]) => HelpLink[]): string {
  const links = okLinks(s.links);
  return [
    `**${s.title}**`,
    s.intro,
    ...(s.steps ?? []).map((st) => `${st.title} :\n${st.items.map((it, i) => `${i + 1}. ${it}`).join("\n")}`),
    s.tip ? `💡 ${s.tip}` : "",
    links.length ? `👉 ${linkList(links)}` : "",
    `Guide complet : [Documentation](/documentation#${s.id})`,
  ].filter(Boolean).join("\n\n");
}

async function statusCounts(ctx: SessionContext): Promise<string> {
  if (!ctx.dbUser || !ctx.companyId) return "Aucune notification à afficher.";
  const [notif, chat, approvals] = await Promise.all([
    unreadCount(ctx.companyId, ctx.dbUser.id, ctx.dbUser.roleId, ctx.agencyIds).catch(() => 0),
    chatUnread(ctx.companyId, ctx.dbUser.id),
    pendingCountForUser(ctx).catch(() => 0),
  ]);
  const parts: string[] = [];
  if (notif) parts.push(`${notif} notification(s) non lue(s)`);
  if (chat.messages) parts.push(`${chat.messages} message(s) non lu(s)`);
  if (chat.invites) parts.push(`${chat.invites} invitation(s) de groupe`);
  if (approvals) parts.push(`${approvals} validation(s) en attente`);
  return parts.length ? `Vous avez ${parts.join(", ")}.` : "Vous n'avez aucune notification, aucun message ni aucune validation en attente : tout est à jour.";
}
