import { renderComptaWindow } from "../render";

export const instant = false;

export default async function ResultatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return renderComptaWindow("cr", await searchParams);
}
