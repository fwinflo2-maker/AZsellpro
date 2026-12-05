/** Conversion des fichiers pris en charge vers le CSV interne à point-virgule. */
export function rowsToCsv(rows: string[][]): string {
  return rows.map(row => row.map(value => `"${value.replace(/"/g, '""')}"`).join(';')).join('\n');
}

/** Les exports Sage paramétrables sont délimités par tabulation ou point-virgule. */
export function sageTextToCsv(text: string): string {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
  if (!firstLine.includes('\t')) return text;
  let field = '', row: string[] = [], quoted = false;
  const rows: string[][] = [];
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"') {
      if (quoted && source[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && c === '\t') { row.push(field); field = ''; }
    else if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rowsToCsv(rows);
}

export async function excelToCsv(buffer: ArrayBuffer): Promise<string> {
  const ExcelJS = await import('exceljs');
  const workbook = new (ExcelJS.default ?? ExcelJS).Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('Le classeur ne contient aucune feuille.');
  if (sheet.rowCount > 10000 || sheet.columnCount > 100) throw new Error('Classeur trop volumineux (10 000 lignes et 100 colonnes maximum).');
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, row => {
    const values: string[] = [];
    for (let col = 1; col <= sheet.columnCount; col++) values.push(row.getCell(col).text);
    rows.push(values);
  });
  return rowsToCsv(rows);
}
