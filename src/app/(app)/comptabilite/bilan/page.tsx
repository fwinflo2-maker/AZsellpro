import { renderComptaWindow } from "../render";

export const instant = false;

export default async function BilanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderComptaWindow("bilan", await searchParams);
}
