"use client";

import { ComboSelect } from "@/components/combo-select";
import { fieldInput } from "@/components/window";
import type { AccountChoice } from "@/lib/cash-accounts";

/** Liste déroulante des comptes SYSCOHADA, avec recherche par code ou intitulé. */
export function AccountSelect(props: { accounts: AccountChoice[]; value: string; onChange: (code: string) => void }) {
  return (
    <ComboSelect style={fieldInput} value={props.value} onChange={(e) => props.onChange(e.target.value)} aria-label="Compte SYSCOHADA">
      <option value="">— Choisir le compte —</option>
      {props.accounts.map((a) => <option key={a.code} value={a.code} data-search={a.keywords}>{a.code} — {a.label}</option>)}
    </ComboSelect>
  );
}
