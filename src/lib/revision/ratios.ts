// ─── Révision comptable — ratios financiers (pur, testable) ─────────────────
// Calculés depuis la balance d'un exercice : liquidité, solvabilité,
// endettement, fonds de roulement, BFR, trésorerie nette, seuil de rentabilité.

import { computeBalance6, type AccountRow, type EntryLineRow } from "@/lib/dsf/engine";

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface RatioSet {
  actifCirculant: number;
  actifTotal: number;
  passifCirculant: number;
  /** Ressources durables : capitaux propres + dettes financières long terme (classe 1). */
  capitauxPermanents: number;
  /** Dettes financières : emprunts long terme (16x/17x) + concours bancaires (52/53). */
  dettesFinancieres: number;
  /** Trésorerie nette = soldes débiteurs classe 5 − soldes créditeurs classe 5. */
  tresorerieNette: number;
  chiffreAffaires: number;
  chargesTotales: number;
  resultatNet: number;

  /** Actif circulant / passif circulant (hors trésorerie). */
  liquidite: number | null;
  /** Ressources durables / actif total. */
  solvabilite: number | null;
  /** Dettes financières / ressources durables. */
  endettement: number | null;
  /** Ressources durables − actif immobilisé. */
  fondsRoulement: number | null;
  /** Actif circulant hors trésorerie − passif circulant. */
  bfr: number | null;
  /** Charges fixes / taux de marge sur coûts variables. */
  seuilRentabilite: number | null;
}

/**
 * Calcule les agrégats et ratios d'un exercice.
 * Convention de signe : `net` = débit − crédit (solde débiteur positif).
 */
export function computeRatios(
  accounts: AccountRow[],
  lines: EntryLineRow[],
  period: { startDate: Date; endDate: Date },
): RatioSet {
  const balance = computeBalance6(accounts, lines, period);

  let actifCirculant = 0;
  let actifImmobilise = 0;
  let passifCirculant = 0;
  let capitauxPermanents = 0; // = -Σ net classe 1 (créditeur)
  let dettesFinancieres = 0;
  let tresorerieNette = 0;
  let tresoActif = 0;
  let tresoPassif = 0;
  let chiffreAffaires = 0;
  let chargesTotales = 0;
  let chargesVariables = 0;
  let resultatNet = 0;

  for (const row of balance) {
    const net = row.net;
    if (Math.abs(net) < 0.005) continue;

    if (row.class === 6) {
      chargesTotales += net;
      resultatNet -= net;
      // Approximations pour le seuil de rentabilité :
      // achats/consommations (60-62) = variables ; le reste = fixes.
      if (row.code.startsWith("60") || row.code.startsWith("61") || row.code.startsWith("62")) {
        chargesVariables += net;
      }
      continue;
    }
    if (row.class === 7) {
      chiffreAffaires += -net;
      resultatNet += -net;
      continue;
    }
    if (row.class === 8) {
      // HAO : soldes nets vers le résultat.
      resultatNet += -net;
      continue;
    }

    // Classes 1 à 5.
    if (row.class === 5) {
      tresorerieNette += net;
      if (net > 0) { actifCirculant += net; tresoActif += net; }
      else { passifCirculant += -net; tresoPassif += -net; }
      if ((row.code.startsWith("52") || row.code.startsWith("53")) && net < 0) {
        dettesFinancieres += -net;
      }
      continue;
    }
    if (row.class === 1) {
      capitauxPermanents += -net; // créditeur → positif
      if ((row.code.startsWith("16") || row.code.startsWith("17")) && net < 0) {
        dettesFinancieres += -net;
      }
      continue;
    }
    // Classes 2, 3, 4 : débit → actif, crédit → passif.
    if (net > 0) {
      if (row.class === 2) actifImmobilise += net;
      else actifCirculant += net;
    } else {
      passifCirculant += -net;
    }
  }

  const actifTotal = r2(actifImmobilise + actifCirculant);
  const liquidite = passifCirculant > 0 ? r2(actifCirculant / passifCirculant) : null;
  const solvabilite = actifTotal > 0 ? r2(capitauxPermanents / actifTotal) : null;
  const endettement = capitauxPermanents > 0 ? r2(dettesFinancieres / capitauxPermanents) : null;
  const fondsRoulement = r2(capitauxPermanents - actifImmobilise);
  // BFR hors trésorerie : (actif circulant − trésorerie-actif) − (passif circulant − trésorerie-passif).
  const bfr = r2(actifCirculant - tresoActif - (passifCirculant - tresoPassif));

  // Seuil de rentabilité : charges fixes / taux de marge sur coûts variables.
  const tauxMarge = chiffreAffaires > 0 ? 1 - chargesVariables / chiffreAffaires : 0;
  const chargesFixes = chargesTotales - chargesVariables;
  const seuilRentabilite =
    chiffreAffaires > 0 && tauxMarge > 0 && chargesFixes > 0
      ? r2(chargesFixes / tauxMarge)
      : null;

  return {
    actifCirculant: r2(actifCirculant),
    actifTotal,
    passifCirculant: r2(passifCirculant),
    capitauxPermanents: r2(capitauxPermanents),
    dettesFinancieres: r2(dettesFinancieres),
    tresorerieNette: r2(tresorerieNette),
    chiffreAffaires: r2(chiffreAffaires),
    chargesTotales: r2(chargesTotales),
    resultatNet: r2(resultatNet),
    liquidite,
    solvabilite,
    endettement,
    fondsRoulement,
    bfr,
    seuilRentabilite,
  };
}
