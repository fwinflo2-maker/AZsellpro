"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { recordDef, type RecordForm, type RecordKind, type RecordValues } from "@/lib/record-edit";

const message = (e: unknown) => (e instanceof Error ? e.message : "Opération impossible.");

export async function loadRecordAction(kind: RecordKind, id: string): Promise<{ ok: true; form: RecordForm } | { ok: false; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, message: "Session expirée." };
  try {
    return { ok: true, form: await recordDef(kind).load(ctx, id) };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}

async function run(kind: RecordKind, id: string, values: RecordValues | null): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, message: "Session expirée." };
  try {
    const def = recordDef(kind);
    const done = values ? await def.save(ctx, id, values) : await def.remove(ctx, id);
    revalidatePath("/", "layout");
    return { ok: true, message: done };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}

export async function saveRecordAction(kind: RecordKind, id: string, values: RecordValues) {
  return run(kind, id, values ?? {});
}

export async function deleteRecordAction(kind: RecordKind, id: string) {
  return run(kind, id, null);
}
