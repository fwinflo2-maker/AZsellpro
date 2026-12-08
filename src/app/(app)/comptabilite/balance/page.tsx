import { renderComptaWindow } from "../render";

export const instant = false;

export default async function BalancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderComptaWindow("balance", await searchParams);
}
