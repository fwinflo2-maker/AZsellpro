import assert from "node:assert/strict";
import { Workbook } from "exceljs";
import { excelToCsv, sageTextToCsv } from "../src/lib/import-file";

async function main() {
  assert.equal(sageTextToCsv('code\tnom\r\nC01\t"Nom; ""test"""\r\n'), '"code";"nom"\n"C01";"Nom; ""test"""');
  assert.equal(sageTextToCsv('code;nom\nC01;Test'), 'code;nom\nC01;Test');
  const book = new Workbook();
  const sheet = book.addWorksheet("Clients");
  sheet.addRow(["code", "nom", "telephone"]);
  sheet.addRow(["001", 'Nom; "test"', "0123"]);
  book.addWorksheet("Autre").addRow(["ignoré"]);
  const data = await book.xlsx.writeBuffer();
  const csv = await excelToCsv(data as ArrayBuffer);
  assert.equal(csv, '"code";"nom";"telephone"\n"001";"Nom; ""test""";"0123"');
  console.log("Conversion Excel et Sage : OK");
}
main().catch(err => { console.error(err); process.exitCode = 1; });
