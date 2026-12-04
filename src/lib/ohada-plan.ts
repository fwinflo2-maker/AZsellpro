// Plan comptable OHADA (révisé) — nomenclature standard, module PUR
// (aucune dépendance Prisma) pour être réutilisé par les contrôles de
// révision comptable et les tests unitaires.
// Format : [code, libellé, classe].

export const OHADA_STANDARD: [string, string, number][] = [
  // Classe 1 — Comptes de ressources durables
  ["101", "Capital social", 1], ["102", "Primes liées au capital social", 1],
  ["103", "Écarts d'évaluation réévaluation", 1], ["104", "Compte de l'exploitant", 1],
  ["106", "Écarts de réévaluation", 1], ["108", "Compte de liaison (établissements)", 1],
  ["11", "Réserves", 1], ["111", "Réserve légale", 1], ["112", "Réserves statutaires ou contractuelles", 1],
  ["113", "Réserves réglementées", 1], ["118", "Autres réserves", 1],
  ["12", "Report à nouveau", 1], ["121", "Report à nouveau créditeur", 1], ["129", "Report à nouveau débiteur", 1],
  ["13", "Résultat net de l'exercice", 1], ["131", "Résultat net : bénéfice", 1], ["139", "Résultat net : perte", 1],
  ["14", "Subventions d'investissement", 1], ["15", "Provisions réglementées", 1],
  ["16", "Emprunts et dettes assimilées", 1], ["161", "Emprunts obligataires", 1], ["162", "Emprunts et dettes auprès des établissements de crédit", 1], ["165", "Dépôts et cautionnements reçus", 1], ["166", "Avances reçues sur commandes", 1],
  ["17", "Dettes de location-acquisition", 1],
  ["18", "Comptes de liaison des établissements et succursales", 1],
  ["19", "Provisions pour risques et charges (capitaux propres)", 1],
  // Classe 2 — Immobilisations
  ["20", "Immobilisations incorporelles", 2], ["201", "Frais de développement", 2], ["203", "Concessions et droits similaires", 2], ["205", "Logiciels et sites internet", 2],
  ["21", "Immobilisations corporelles", 2], ["211", "Terrains", 2], ["212", "Aménagements des terrains", 2], ["213", "Constructions", 2], ["215", "Installations techniques", 2], ["218", "Autres immobilisations corporelles", 2],
  ["22", "Immobilisations mises en concession", 2],
  ["23", "Immobilisations en cours", 2], ["231", "Immobilisations incorporelles en cours", 2], ["232", "Immobilisations corporelles en cours", 2],
  ["24", "Avances et acomptes versés sur immobilisations", 2], ["241", "Avances sur immobilisations incorporelles", 2], ["242", "Avances sur immobilisations corporelles", 2],
  ["245", "Matériel de transport", 2], ["246", "Matériel de bureau et matériel informatique", 2],
  ["27", "Écarts de conversion actif", 2],
  ["28", "Amortissements des immobilisations", 2],
  ["29", "Dépréciations des immobilisations", 2],
  // Classe 3 — Stocks
  ["31", "Marchandises", 3], ["311", "Marchandises", 3], ["312", "Marchandises en dépôt", 3],
  ["32", "Matières premières et fournitures", 3], ["33", "Autres approvisionnements", 3],
  ["34", "Produits en cours", 3], ["35", "Produits", 3], ["37", "Stocks de marchandises en transit", 3],
  ["38", "Stocks en voie d'acheminement", 3], ["39", "Stocks en consignation", 3],
  // Classe 4 — Tiers
  ["40", "Fournisseurs et comptes rattachés", 4],
  ["401", "Fournisseurs", 4], ["402", "Fournisseurs, factures non parvenues", 4], ["408", "Fournisseurs, factures à établir", 4],
  ["409", "Fournisseurs débiteurs", 4], ["41", "Clients et comptes rattachés", 4],
  ["411", "Clients", 4], ["412", "Clients, effets à recevoir", 4], ["413", "Clients, chèques impayés", 4],
  ["414", "Clients, effets à recevoir impayés", 4], ["416", "Clients douteux", 4], ["418", "Clients, produits à recevoir", 4], ["419", "Clients créditeurs", 4],
  ["42", "Personnel", 4], ["421", "Personnel, avances et acomptes", 4], ["422", "Personnel, rémunérations dues", 4],
  ["43", "Organismes sociaux", 4], ["44", "État et collectivités publiques", 4],
  ["441", "État, impôts sur les bénéfices", 4],
  ["443", "État, TVA facturée", 4], ["4431", "TVA facturée sur ventes", 4], ["4432", "TVA facturée sur prestations de services", 4], ["4433", "TVA facturée sur travaux", 4], ["4434", "TVA facturée sur production livrée à soi-même", 4],
  ["444", "État, TVA due ou crédit de TVA", 4], ["4441", "État, TVA due", 4], ["4449", "État, crédit de TVA à reporter", 4],
  ["445", "État, TVA récupérable", 4], ["4451", "TVA récupérable sur immobilisations", 4], ["4452", "TVA récupérable sur achats", 4], ["4453", "TVA récupérable sur transport", 4], ["4454", "TVA récupérable sur services extérieurs", 4],
  ["447", "État, impôts et taxes", 4], ["4471", "Impôts fonciers", 4], ["4472", "Patentes et taxes professionnelles", 4], ["4473", "Retenues à la source sur salaires", 4], ["4474", "Autres retenues à la source", 4],
  ["45", "Groupe et associés", 4],
  ["46", "Débiteurs et créditeurs divers", 4], ["47", "Comptes transitoires ou d'attente", 4], ["48", "Créances et dettes hors exploitation", 4], ["485", "Créances et dettes sur cessions d'immobilisations", 4], ["49", "Dépréciations et risques provisionnés — tiers", 4],
  // Classe 5 — Comptes financiers
  ["50", "Titres de placement", 5], ["51", "Valeurs à encaisser", 5], ["511", "Effets à encaisser", 5], ["513", "Chèques à encaisser", 5], ["514", "Chèques à l'encaissement", 5],
  ["52", "Banques", 5], ["521", "Banques locales", 5], ["522", "Banques à l'étranger", 5],
  ["53", "Établissements financiers", 5], ["54", "Régies d'avance", 5], ["55", "Virements internes", 5],
  ["56", "Mobiliers et valeurs à encaisser", 5], ["57", "Caisse", 5], ["571", "Caisse siège et agences", 5], ["572", "Caisse auxiliaire", 5], ["573", "Caisse de dépôt", 5],
  ["58", "Régies d'avances, accréditifs", 5], ["59", "Dépréciations des comptes financiers", 5],
  // Classe 6 — Charges
  ["60", "Achats et variations de stocks", 6],
  ["601", "Achats de marchandises", 6], ["602", "Achats stockés de matières premières", 6], ["608", "Autres achats et charges externes", 6], ["609", "Rabais, remises et ristournes obtenus", 6],
  ["61", "Transports", 6], ["611", "Transports sur achats", 6], ["612", "Transports sur ventes", 6], ["613", "Transports pour le compte de tiers", 6], ["618", "Autres frais de transport", 6],
  ["62", "Services extérieurs A", 6], ["621", "Locations et charges locatives", 6], ["622", "Locations et charges locatives (mobilier)", 6], ["623", "Locations et charges locatives (matériel)", 6], ["625", "Primes d'assurance", 6], ["626", "Études et recherches", 6], ["627", "Publicité et relations publiques", 6], ["628", "Fournitures non stockables", 6], ["629", "Rabais, remises et ristournes obtenus", 6],
  ["63", "Services extérieurs B", 6], ["631", "Frais bancaires", 6], ["632", "Rémunérations d'intermédiaires et honoraires", 6], ["633", "Frais de formation du personnel", 6], ["634", "Publicité et relations publiques", 6], ["635", "Charges de documentation", 6], ["636", "Services extérieurs divers", 6], ["638", "Autres charges externes", 6],
  ["64", "Impôts et taxes", 6], ["641", "Impôts et taxes directs", 6], ["645", "TVA non récupérable", 6], ["646", "Droits d'enregistrement", 6], ["647", "Pénalités et amendes fiscales", 6],
  ["65", "Autres charges", 6], ["651", "Pertes sur créances irrécouvrables", 6], ["654", "Pertes sur créances de l'exploitation", 6], ["656", "Pertes d'exploitation diverses", 6], ["658", "Charges diverses", 6],
  ["66", "Charges de personnel", 6], ["661", "Rémunérations du personnel", 6], ["664", "Charges sociales", 6], ["665", "Autres charges sociales", 6], ["666", "Charges sociales diverses", 6],
  ["67", "Charges financières", 6], ["671", "Intérêts des emprunts", 6], ["672", "Escomptes accordés", 6], ["674", "Autres charges financières", 6], ["675", "Escomptes obtenus", 6], ["678", "Charges financières diverses", 6],
  ["68", "Dotations aux amortissements et provisions", 6], ["681", "Dotations aux amortissements d'exploitation", 6], ["682", "Dotations aux provisions d'exploitation", 6], ["685", "Dotations aux provisions financières", 6],
  ["69", "Participation des travailleurs", 6], ["691", "Participation des travailleurs", 6],
  // Classe 7 — Produits
  ["70", "Ventes", 7],
  ["701", "Ventes de marchandises", 7], ["702", "Ventes de produits finis", 7], ["703", "Ventes de produits intermédiaires", 7], ["704", "Travaux", 7], ["705", "Études", 7], ["706", "Services vendus", 7], ["707", "Produits accessoires", 7], ["708", "Produits des activités annexes", 7],
  ["71", "Production stockée (ou déstockage)", 7], ["72", "Production immobilisée", 7],
  ["73", "Variation des stocks de biens et de services produits", 7],
  ["75", "Autres produits", 7], ["751", "Revenus des cessions d'immobilisations", 7], ["754", "Produits divers", 7], ["758", "Produits divers", 7],
  ["77", "Revenus financiers", 7], ["771", "Intérêts des emprunts", 7], ["772", "Revenus des valeurs mobilières", 7], ["773", "Escomptes obtenus", 7], ["774", "Gains de change", 7], ["775", "Écarts de conversion-passif", 7],
  ["78", "Transferts de charges", 7], ["79", "Reprises de provisions", 7], ["791", "Reprises de provisions d'exploitation", 7], ["797", "Reprises de provisions financières", 7],
  // Classe 8 — Comptes spéciaux
  ["81", "Valeurs comptables des cessions d'immobilisations", 8], ["83", "Produits des cessions d'immobilisations", 8], ["84", "Participations", 8], ["85", "Amortissements dérogatoires", 8],
  // Classe 9 — Comptes analytiques
  ["90", "Engagements hors bilan", 9],
];

/** Préfixes de comptes de clients (nature débiteur — solde créditeur anormal). */
export const CLIENT_ACCOUNT_PREFIXES = ["411", "412", "413", "414", "416", "418"];
/** Préfixes de comptes de fournisseurs (nature créditeur — solde débiteur anormal). */
export const SUPPLIER_ACCOUNT_PREFIXES = ["401", "402", "408"];
/** Comptes d'attente / transitoires à surveiller (classe 47). */
export const WAITING_ACCOUNT_PREFIX = "47";
