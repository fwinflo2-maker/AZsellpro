import { renderComptaWindow } from "../render";

export const instant = false;

export default async function GrandLivrePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderComptaWindow("livre", await searchParams);
}
