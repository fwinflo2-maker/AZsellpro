"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import type { RemovalKind } from "@/lib/removal";
import { removeRecordAction } from "./remove-actions";

export function DeleteButton({ kind, id, name }: { kind: RemovalKind; id: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="icon-btn"
      title={`Supprimer ${name}`}
      aria-label={`Supprimer ${name}`}
      disabled={pending}
      style={{ color: "var(--red)" }}
      onClick={(e) => {
        e.stopPropagation();
        if (!window.confirm(`Supprimer « ${name} » ?`)) return;
        startTransition(async () => {
          const res = await removeRecordAction(kind, id);
          window.alert(res.message);
          if (res.ok) router.refresh();
        });
      }}
    >
      <Trash2 size={14} />
    </button>
  );
}
