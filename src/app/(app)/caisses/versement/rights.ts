import type { SessionContext } from "@/lib/session";

/** La vérification revient à la comptabilité / trésorerie, pas à la caisse seule. */
export const canVerifyTransfers = (ctx: SessionContext) =>
  ctx.can("accounting", "create") || ctx.can("accounting", "validate") || ctx.can("bank", "create");
