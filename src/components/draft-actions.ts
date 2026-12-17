"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { loadDraft, saveDraft, type DraftForm, type DraftInput, type DraftKind } from "@/lib/draft-edit";
import { cancelSalesDocument } from "@/lib/god-cancel";

const message = (e: unknown) => (e instanceof Error ? e.message : "Opération impossible.");

export async function loadDraftAction(kind: DraftKind, id: string): Promise<{ ok: true; form: DraftForm } | { ok: false; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, message: "Session expirée." };
  try {
    return { ok: true, form: await loadDraft(ctx, kind, id) };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}

export async function saveDraftAction(kind: DraftKind, id: string, input: DraftInput): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, message: "Session expirée." };
  try {
    const done = await saveDraft(ctx, kind, id, input);
    revalidatePath("/", "layout");
    return { ok: true, message: done };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}

export async function cancelDocumentAction(id: string): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, message: "Session expirée." };
  try {
    const done = await cancelSalesDocument(ctx, id);
    revalidatePath("/", "layout");
    return { ok: true, message: done };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}