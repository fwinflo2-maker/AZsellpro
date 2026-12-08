// Mises à niveau de schéma au démarrage (production sans `prisma db push`).
// 1. Crée les tables de la messagerie si elles sont absentes (idempotent).
// 2. Sonde chaque modèle Prisma et journalise tout écart base ↔ code
//    (table ou colonne manquante) avec le préfixe [SCHEMA].

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const CHAT_DDL = [
  `CREATE TABLE IF NOT EXISTS \`chat_rooms\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`name\` VARCHAR(191) NULL,
    \`is_group\` BOOLEAN NOT NULL DEFAULT false,
    \`created_by_id\` VARCHAR(191) NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`updated_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`chat_rooms_company_id_updated_at_idx\`(\`company_id\`, \`updated_at\`),
    PRIMARY KEY (\`id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`chat_members\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`room_id\` VARCHAR(191) NOT NULL,
    \`user_id\` VARCHAR(191) NOT NULL,
    \`status\` VARCHAR(191) NOT NULL DEFAULT 'INVITED',
    \`role\` VARCHAR(191) NOT NULL DEFAULT 'MEMBER',
    \`invited_by_id\` VARCHAR(191) NULL,
    \`last_read_at\` DATETIME(3) NULL,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`chat_members_user_id_status_idx\`(\`user_id\`, \`status\`),
    UNIQUE INDEX \`chat_members_room_id_user_id_key\`(\`room_id\`, \`user_id\`),
    PRIMARY KEY (\`id\`),
    CONSTRAINT \`chat_members_room_id_fkey\` FOREIGN KEY (\`room_id\`) REFERENCES \`chat_rooms\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`chat_messages\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`room_id\` VARCHAR(191) NOT NULL,
    \`user_id\` VARCHAR(191) NOT NULL,
    \`body\` TEXT NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`chat_messages_room_id_created_at_idx\`(\`room_id\`, \`created_at\`),
    PRIMARY KEY (\`id\`),
    CONSTRAINT \`chat_messages_room_id_fkey\` FOREIGN KEY (\`room_id\`) REFERENCES \`chat_rooms\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
];

export async function ensureChatTables(): Promise<void> {
  for (const sql of CHAT_DDL) await prisma.$executeRawUnsafe(sql);
}

/** Lit une ligne de chaque modèle : une erreur révèle une table/colonne absente en base. */
export async function probeSchema(): Promise<string[]> {
  const problems: string[] = [];
  for (const model of Object.values(Prisma.ModelName)) {
    const key = model.charAt(0).toLowerCase() + model.slice(1);
    const delegate = (prisma as unknown as Record<string, { findFirst?: () => Promise<unknown> }>)[key];
    if (!delegate?.findFirst) continue;
    try {
      await delegate.findFirst();
    } catch (e) {
      const msg = e instanceof Error ? e.message.split("\n").filter(Boolean).slice(-1)[0] : String(e);
      problems.push(`${model} : ${msg}`);
    }
  }
  return problems;
}
