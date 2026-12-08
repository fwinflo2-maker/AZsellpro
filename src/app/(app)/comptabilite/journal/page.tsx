import { renderComptaWindow } from "../render";

export const instant = false;

export default async function JournalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderComptaWindow("journaux", await searchParams);
}
