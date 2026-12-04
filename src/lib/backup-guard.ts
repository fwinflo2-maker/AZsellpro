import path from "node:path";

export function resolveBackupPath(backupDir: string, relPath: string, rootDir = process.cwd()): string {
  const abs = path.resolve(rootDir, relPath);
  const rel = path.relative(path.resolve(backupDir), abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Chemin de sauvegarde non autorisé.");
  }
  return abs;
}

export function assertBackupCompanyMatch(metaCompanyId: unknown, expectedCompanyId: string): void {
  if (typeof metaCompanyId === "string" && metaCompanyId !== expectedCompanyId) {
    throw new Error("Sauvegarde appartenant à une autre société.");
  }
}
