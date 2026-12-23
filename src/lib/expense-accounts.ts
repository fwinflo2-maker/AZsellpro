// Comptes SYSCOHADA usuels de la trésorerie. Le motif saisi remplit le compte
// (`suggestAccount`), que la liste permet de changer ; il renvoie aussi vers la
// bonne fenêtre (retour client, versement en banque…). Module pur.

export interface ExpenseAccount {
  code: string;
  label: string;
  /** Mots ou expressions reconnus, sans accents, en minuscules. */
  keywords: string[];
}

export const EXPENSE_ACCOUNTS: ExpenseAccount[] = [
  { code: "6051", label: "Eau", keywords: ["eau", "facture d eau", "lcde", "snde", "bonbonne"] },
  { code: "6052", label: "Électricité", keywords: ["electricite", "courant", "e2c", "snel", "facture d electricite"] },
  { code: "6053", label: "Carburant et autres énergies", keywords: ["carburant", "essence", "gasoil", "gazoil", "gas oil", "diesel", "petrole", "gaz", "lubrifiant", "huile moteur", "station service", "fuel", "mazout", "gpl"] },
  { code: "6054", label: "Fournitures d'entretien", keywords: ["produit d entretien", "produits d entretien", "produit menager", "savon", "detergent", "javel", "balai", "serpillere", "eponge", "nettoyant"] },
  { code: "6055", label: "Fournitures de bureau", keywords: ["fourniture de bureau", "fournitures de bureau", "fourniture", "papeterie", "papier", "rame", "stylo", "cartouche", "toner", "encre", "agrafe", "classeur", "registre", "photocopie"] },
  { code: "6056", label: "Petit matériel et outillage", keywords: ["petit materiel", "outillage", "outil", "ampoule", "pile", "cable", "multiprise", "cadenas", "serrure", "rallonge"] },
  { code: "608", label: "Achats d'emballages", keywords: ["emballage", "sachet", "carton d emballage", "sac plastique"] },
  { code: "611", label: "Transports sur achats", keywords: ["transport sur achat", "transport marchandise", "transport des marchandises", "dechargement", "manutention", "fret", "dedouanement", "transit"] },
  { code: "612", label: "Transports sur ventes", keywords: ["livraison", "transport sur vente", "expedition"] },
  { code: "614", label: "Transports du personnel", keywords: ["transport du personnel", "transport personnel", "transport employe"] },
  { code: "618", label: "Autres frais de transport", keywords: ["transport", "taxi", "bus", "moto taxi", "deplacement", "peage", "parking", "course"] },
  { code: "622", label: "Locations et charges locatives", keywords: ["loyer", "location", "bail", "charges locatives"] },
  { code: "624", label: "Entretien, réparations et maintenance", keywords: ["entretien", "reparation", "depannage", "maintenance", "vidange", "pneu", "garage", "mecanicien", "plombier", "plomberie", "electricien", "menuisier", "peinture", "nettoyage", "piece de rechange", "climatiseur", "groupe electrogene", "reparer", "soudure", "soudeur", "macon", "maconnerie", "vitre"] },
  { code: "625", label: "Primes d'assurance", keywords: ["assurance"] },
  { code: "626", label: "Études, recherches et documentation", keywords: ["documentation", "journal", "abonnement journal", "livre", "etude"] },
  { code: "627", label: "Publicité et relations publiques", keywords: ["publicite", "pub", "flyer", "affiche", "banderole", "enseigne", "sponsoring", "communication", "annonce"] },
  { code: "628", label: "Frais de télécommunications", keywords: ["telephone", "internet", "credit telephonique", "credit de communication", "forfait", "wifi", "airtel", "mtn", "connexion", "recharge telephonique", "unites", "airtime", "megas"] },
  { code: "631", label: "Frais bancaires", keywords: ["frais bancaire", "frais bancaires", "agios", "frais de retrait", "frais mobile money", "frais de transfert", "commission bancaire"] },
  { code: "632", label: "Honoraires et intermédiaires", keywords: ["honoraire", "avocat", "notaire", "huissier", "expert comptable", "consultant", "commission", "commissionnaire"] },
  { code: "633", label: "Formation du personnel", keywords: ["formation", "seminaire"] },
  { code: "634", label: "Redevances, licences et logiciels", keywords: ["licence", "logiciel", "redevance", "hebergement", "nom de domaine"] },
  { code: "635", label: "Cotisations", keywords: ["cotisation", "adhesion"] },
  { code: "637", label: "Personnel extérieur", keywords: ["journalier", "manoeuvre", "ouvrier", "docker", "interimaire", "main d oeuvre", "prestataire", "gardiennage", "gardien", "vigile", "securite"] },
  { code: "638", label: "Autres charges externes (missions, réceptions)", keywords: ["mission", "hotel", "restaurant", "repas", "restauration", "reception", "dejeuner", "per diem", "voyage", "billet", "nourriture", "manger", "boisson", "collation", "petit dejeuner"] },
  { code: "641", label: "Impôts et taxes directs", keywords: ["impot", "patente", "taxe", "taxe municipale", "mairie"] },
  { code: "646", label: "Droits d'enregistrement et timbres", keywords: ["timbre", "enregistrement", "legalisation"] },
  { code: "647", label: "Pénalités et amendes", keywords: ["amende", "penalite", "contravention"] },
  { code: "658", label: "Charges diverses", keywords: ["don", "cadeau", "aide sociale", "obseques", "deuil", "funerailles", "assistance", "divers"] },
  { code: "661", label: "Rémunérations du personnel", keywords: ["salaire", "paie", "remuneration", "solde de tout compte"] },
  { code: "663", label: "Primes et indemnités", keywords: ["prime", "indemnite", "gratification"] },
  { code: "664", label: "Charges sociales", keywords: ["cnss", "charges sociales", "frais medicaux", "pharmacie", "medicament", "soins", "maladie", "hopital", "ordonnance"] },
  { code: "421", label: "Avance au personnel (hors charges)", keywords: ["avance sur salaire", "avance salaire", "acompte sur salaire", "acompte salaire", "avance au personnel"] },
];

// Trésorerie et tiers ont leurs propres fenêtres : les choisir ici fausserait
// les soldes des banques, des caisses, des clients et des fournisseurs.
const OWN_WINDOW = ["401", "408", "409", "411", "418", "419", "52", "53", "55", "57", "58"];

/** Un compte du plan peut-il être la contrepartie d'une sortie (ou d'une entrée) d'espèces ? */
export function allowedCounterpart(code: string, out: boolean): boolean {
  if (code.length < 3 || OWN_WINDOW.some((p) => code.startsWith(p))) return false;
  return (out ? /^[1246]/ : /^[1247]/).test(code);
}

/** Opérations qui ont leur propre fenêtre : elles ne sont pas des charges. */
const ELSEWHERE: { keywords: string[]; message: string }[] = [
  { keywords: ["retour client", "retour marchandise", "retour de marchandise", "remboursement client", "remboursement retour", "retour comptoir"], message: "Un retour client se saisit dans Ventes → Retours (avoirs) ; son remboursement apparaît ensuite en haut du Décaissement." },
  { keywords: ["versement banque", "versement en banque", "depot banque", "depot en banque", "versement a la banque"], message: "Un dépôt en banque n'est pas une dépense : saisissez-le dans le bouton « Versement banque / caisse coffre / agence » du Décaissement." },
  { keywords: ["paiement fournisseur", "reglement fournisseur", "regler fournisseur", "paiement facture fournisseur"], message: "Un règlement fournisseur se saisit dans Achats → Règlements." },
  { keywords: ["achat de marchandise", "achat de marchandises", "achat marchandise", "achat marchandises"], message: "Un achat de marchandises se saisit dans Achats (facture fournisseur) pour mettre à jour le stock." },
];

/** Entrées d'espèces hors ventes et règlements clients (compte à créditer). */
export const RECEIPT_ACCOUNTS: ExpenseAccount[] = [
  { code: "101", label: "Capital social (apport)", keywords: ["capital", "capital social", "apport en capital", "apport au capital"] },
  { code: "462", label: "Apport d'associé (compte courant)", keywords: ["apport", "apport associe", "apport du patron", "apport du gerant", "compte courant"] },
  { code: "162", label: "Emprunt reçu", keywords: ["emprunt", "pret", "credit bancaire"] },
  { code: "421", label: "Remboursement d'avance par le personnel", keywords: ["remboursement avance", "remboursement d avance", "remboursement salaire", "retour avance"] },
  { code: "706", label: "Prestation de service", keywords: ["service", "prestation", "main d oeuvre", "installation", "reparation", "depannage"] },
  { code: "707", label: "Produit accessoire (loyer, commission)", keywords: ["loyer", "location", "commission", "sous location"] },
  { code: "771", label: "Intérêts reçus", keywords: ["interet"] },
  { code: "758", label: "Produit divers", keywords: ["divers", "produit divers", "recette diverse", "don"] },
];

const RECEIPT_ELSEWHERE: { keywords: string[]; message: string }[] = [
  { keywords: ["retour client", "retour marchandise", "retour de marchandise", "retour comptoir"], message: "Un retour client n'est pas un encaissement : saisissez-le dans Ventes → Retours (avoirs)." },
  { keywords: ["retrait banque", "retrait bancaire", "retrait a la banque", "retrait en banque"], message: "Un retrait bancaire se saisit dans Paiement banque → Retrait d'espèces vers la caisse." },
  { keywords: ["reglement client", "paiement client", "paiement facture"], message: "Un règlement client se saisit dans Ventes → Règlements." },
  { keywords: ["vente"], message: "Une vente se saisit en facture ou au point de vente pour mettre à jour le stock." },
];

const normalize = (s: string) => ` ${s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const has = (text: string, keyword: string) => text.includes(` ${keyword} `) || text.includes(` ${keyword}s `);

export function expenseAccount(code: string): ExpenseAccount | null {
  return EXPENSE_ACCOUNTS.find((a) => a.code === code) ?? null;
}

export function receiptAccount(code: string): ExpenseAccount | null {
  return RECEIPT_ACCOUNTS.find((a) => a.code === code) ?? null;
}

function detect(reason: string, accounts: ExpenseAccount[], elsewhere: typeof ELSEWHERE): { account: ExpenseAccount | null; elsewhere: string | null } {
  const text = normalize(reason);
  let account: ExpenseAccount | null = null;
  let best = 0;
  for (const a of accounts) {
    for (const k of a.keywords) {
      if (k.length > best && has(text, k)) {
        account = a;
        best = k.length;
      }
    }
  }
  // Une autre fenêtre ne l'emporte que si son expression est plus précise.
  const other = elsewhere.find((e) => e.keywords.some((k) => k.length > best && has(text, k)));
  return other ? { account: null, elsewhere: other.message } : { account, elsewhere: null };
}

/** Compte de charge reconnu dans le motif d'un décaissement. */
export const detectExpense = (reason: string) => detect(reason, EXPENSE_ACCOUNTS, ELSEWHERE);
/** Compte à créditer reconnu dans le motif d'un encaissement. */
export const detectReceipt = (reason: string) => detect(reason, RECEIPT_ACCOUNTS, RECEIPT_ELSEWHERE);

/** Mots trop généraux pour désigner un compte à eux seuls. */
const VAGUE = new Set(["achat", "achats", "autre", "autres", "charge", "charges", "compte", "frais", "paiement", "facture", "pour", "avec", "divers", "produit", "produits", "personnel"]);
const words = (s: string) => normalize(s).trim().split(" ").filter((w) => w.length >= 4 && !VAGUE.has(w)).map((w) => w.replace(/[sx]$/, ""));

/** Une faute de frappe (lettre ajoutée, oubliée, changée ou deux lettres inversées). */
function near(a: string, b: string): boolean {
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * Compte proposé d'après le motif : mot reconnu, sinon mot en commun avec un
 * intitulé du plan de l'entreprise, sinon mot reconnu à une faute près.
 * Chaîne vide : rien de sûr, le compte reste à choisir.
 */
export function suggestAccount(reason: string, out: boolean, choices: { code: string; label: string }[]): string {
  const found = (out ? detectExpense : detectReceipt)(reason);
  if (found.elsewhere) return "";
  const has = (code: string) => choices.some((c) => c.code === code);
  if (found.account && has(found.account.code)) return found.account.code;
  const typed = words(reason);
  if (!typed.length) return "";
  let code = "";
  let best = 0;
  for (const c of choices) {
    const score = words(c.label).filter((w) => typed.includes(w)).reduce((t, w) => t + w.length, 0);
    if (score > best) {
      code = c.code;
      best = score;
    }
  }
  if (code) return code;
  const usual = out ? EXPENSE_ACCOUNTS : RECEIPT_ACCOUNTS;
  return usual.find((a) => has(a.code) && a.keywords.some((k) => !k.includes(" ") && typed.some((w) => near(w, k))))?.code ?? "";
}
