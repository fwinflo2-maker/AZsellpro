import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import type { Prisma as PrismaTypes } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Tx = PrismaTypes.TransactionClient;

/** MySQL : une chaîne vide est indexée (les NULL ne le sont pas dans un UNIQUE). */
const CENTRAL = "";

interface SeqRow {
  id: string;
  prefix: string;
  pattern: string;
  padding: number;
  nextNumber: number;
  lastResetYear: number | null;
}

function format(seq: { prefix: string; pattern: string; padding: number }, number: number): string {
  return seq.pattern
    .replace("{prefix}", seq.prefix)
    .replace("{year}", String(new Date().getFullYear()))
    .replace(/\{number(?::(\d+))?\}/, (_, pad: string | undefined) =>
      String(number).padStart(Number(pad ?? seq.padding), "0"),
    );
}

function isRetryable(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError &&
    (e.code === "P2002" || e.code === "P2034") // violation d'unicité / deadlock
  );
}

/**
 * Génère la prochaine référence d'un document via `document_sequences`
 * (numérotation automatique — PROMPT MAÎTRE §4 module 1, PROMPT E §5).
 *
 * L'incrément est fait par `INSERT ... ON DUPLICATE KEY UPDATE` : atomique
 * au niveau ligne InnoDB, sans trou ni doublon même si deux transactions
 * concurrentes visent la même séquence (le upsert SELECT+INSERT de Prisma
 * échouait en P2002 sous REPEATABLE READ). La séquence centrale utilise ""
 * (les NULL échapperaient à l'index unique MySQL).
 * Le numéro utilisé = nextNumber retourné − 1 (création : 2→1, incrément : N+1→N).
 */
export async function nextReference(
  tx: Tx,
  companyId: string,
  docType: string,
  agencyId?: string | null,
  pattern = "{prefix}-{year}-{number}",
): Promise<string> {
  const agency = agencyId ?? CENTRAL;
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await tx.$executeRaw`
        INSERT INTO document_sequences
          (id, company_id, agency_id, doc_type, prefix, next_number, padding, pattern, last_reset_year)
        VALUES
          (${randomUUID()}, ${companyId}, ${agency}, ${docType}, ${docType}, 2, 5, ${pattern}, ${year})
        ON DUPLICATE KEY UPDATE next_number = next_number + 1
      `;
      // SELECT ... FOR UPDATE = lecture courante : voit la dernière valeur
      // commitée même si la transaction appelante a déjà lu d'autres tables
      // (REPEATABLE READ figerait sinon le compteur sur un ancien instantané).
      const rows = await tx.$queryRaw<SeqRow[]>`
        SELECT id, prefix, pattern, padding,
               next_number AS nextNumber, last_reset_year AS lastResetYear
        FROM document_sequences
        WHERE company_id = ${companyId} AND doc_type = ${docType} AND agency_id = ${agency}
        FOR UPDATE
      `;
      const seq = rows[0];
      if (!seq) throw new Error(`Séquence ${docType} introuvable après incrément.`);

      // Remise à zéro annuelle : si le motif contient {year} et que le compteur
      // date d'une année antérieure, on repart à 1 pour l'année courante.
      if (pattern.includes("{year}") && seq.lastResetYear !== year) {
        if (seq.lastResetYear == null) {
          // Séquence préexistante sans marqueur : on adopte l'année courante
          // sans remise à zéro (le compteur a déjà servi cette année).
          await tx.documentSequence.update({
            where: { id: seq.id },
            data: { lastResetYear: year },
          });
          return format(seq, seq.nextNumber - 1);
        }
        // reset atomique : un seul thread gagne le passage à nextNumber = 2.
        const reset = await tx.documentSequence.updateMany({
          where: { id: seq.id, lastResetYear: seq.lastResetYear },
          data: { nextNumber: 2, lastResetYear: year },
        });
        if (reset.count === 1) return format(seq, 1);
        // Un autre thread a déjà remis à zéro : on relit (FOR UPDATE) et on prend le sien.
        const freshRows = await tx.$queryRaw<SeqRow[]>`
          SELECT id, prefix, pattern, padding,
                 next_number AS nextNumber, last_reset_year AS lastResetYear
          FROM document_sequences WHERE id = ${seq.id} FOR UPDATE
        `;
        const fresh = freshRows[0];
        if (!fresh) throw new Error(`Séquence ${docType} perdue après reset.`);
        return format(fresh, fresh.nextNumber - 1);
      }
      return format(seq, seq.nextNumber - 1);
    } catch (e) {
      if (attempt === 2 || !isRetryable(e)) throw e;
    }
  }
  throw new Error(`nextReference: échec de numérotation pour ${docType}`);
}

/** Référence prévisionnelle hors transaction (affichage des formulaires). */
export async function peekReference(companyId: string, docType: string, agencyId?: string | null): Promise<string> {
  const seq = await prisma.documentSequence.findFirst({
    where: { companyId, docType, agencyId: agencyId ?? CENTRAL },
  });
  if (!seq) return `${docType}-${new Date().getFullYear()}-00001`;
  return format(seq, seq.nextNumber);
}
