import { renderComptaWindow } from "../render";

export const instant = false;

export default async function LettragePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderComptaWindow("lettrage", await searchParams);
}
