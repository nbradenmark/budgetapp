import {
  assertEquals,
} from "https://deno.land/std@0.223.0/assert/mod.ts";
import {
  readXlsmCell,
  writeXlsmCell,
  compareZipParts,
  XlsmCellError,
} from "./xlsm-cell.ts";
import {
  ZipReader,
  ZipWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
} from "npm:@zip.js/zip.js";

async function zipEntriesToMap(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  const zip = new ZipReader(new Uint8ArrayReader(data));
  const entries = await zip.getEntries();
  const map = new Map<string, Uint8Array>();
  for (const entry of entries) {
    if (entry.directory) continue;
    map.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
  }
  await zip.close();
  return map;
}

async function buildTestXlsm(options: {
  cellValue?: string;
  formulaValue?: string;
  missingVCell?: boolean;
  cellType?: string;
  vbaProjectContent?: Uint8Array;
}): Promise<Uint8Array> {
  const writer = new ZipWriter(new Uint8ArrayWriter(64 * 1024));

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Utgifter" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/>
</Relationships>`;

  const cellValue = options.cellValue ?? "100.00";
  const formulaValue = options.formulaValue ?? null;
  const missingVCell = options.missingVCell ?? false;
  const cellType = options.cellType ?? null;

  let cellXml = `<c r="C2"`;
  if (cellType) {
    cellXml += ` t="${cellType}"`;
  }
  cellXml += `>`;

  if (formulaValue) {
    cellXml += `<f>${formulaValue}</f><v>0</v>`;
  } else if (missingVCell) {
    // no content
  } else {
    cellXml += `<v>${cellValue}</v>`;
  }
  cellXml += `</c>`;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="n"><v>10</v></c>
    </row>
    <row r="2">
      ${cellXml}
    </row>
  </sheetData>
</worksheet>`;

  const vbaContent = options.vbaProjectContent ?? new TextEncoder().encode("dummy-vba-project-binary-content");

  await writer.add(
    "[Content_Types].xml",
    new Uint8ArrayReader(new TextEncoder().encode(contentTypes)),
  );
  await writer.add(
    "xl/workbook.xml",
    new Uint8ArrayReader(new TextEncoder().encode(workbookXml)),
  );
  await writer.add(
    "xl/_rels/workbook.xml.rels",
    new Uint8ArrayReader(new TextEncoder().encode(relsXml)),
  );
  await writer.add(
    "xl/worksheets/sheet1.xml",
    new Uint8ArrayReader(new TextEncoder().encode(sheetXml)),
  );
  await writer.add("xl/vbaProject.bin", new Uint8ArrayReader(vbaContent));

  return (await writer.close()) as Uint8Array;
}

Deno.test("readXlsmCell returnerar numeriskt värde från Utgifter!C2", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "1234.56" });
  const value = await readXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2" });
  assertEquals(value, 1234.56);
});

Deno.test("readXlsmCell returnerar heltal utan decimaler", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "42" });
  const value = await readXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2" });
  assertEquals(value, 42);
});

Deno.test("writeXlsmCell ändrar endast C2 och bevarar övriga ZIP-delar", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "100.00" });
  const beforeMap = await zipEntriesToMap(xlsm);

  const modified = await writeXlsmCell({
    data: xlsm,
    sheetName: "Utgifter",
    cellRef: "C2",
    value: 999.99,
  });

  const afterMap = await zipEntriesToMap(modified);

  assertEquals(beforeMap.has("xl/vbaProject.bin"), true);
  assertEquals(afterMap.has("xl/vbaProject.bin"), true);

  const vbaBefore = beforeMap.get("xl/vbaProject.bin");
  const vbaAfter = afterMap.get("xl/vbaProject.bin");
  assertEquals(vbaBefore, vbaAfter);

  const workbookBefore = beforeMap.get("xl/workbook.xml");
  const workbookAfter = afterMap.get("xl/workbook.xml");
  assertEquals(workbookBefore, workbookAfter);

  const relsBefore = beforeMap.get("xl/_rels/workbook.xml.rels");
  const relsAfter = afterMap.get("xl/_rels/workbook.xml.rels");
  assertEquals(relsBefore, relsAfter);

  const sheetBefore = beforeMap.get("xl/worksheets/sheet1.xml");
  const sheetAfter = afterMap.get("xl/worksheets/sheet1.xml");
  assertEquals(sheetBefore !== sheetAfter, true);
});

Deno.test("writeXlsmCell kan läsas tillbaka med det nya värdet", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "100.00" });
  const modified = await writeXlsmCell({
    data: xlsm,
    sheetName: "Utgifter",
    cellRef: "C2",
    value: 777.77,
  });
  const value = await readXlsmCell({ data: modified, sheetName: "Utgifter", cellRef: "C2" });
  assertEquals(value, 777.77);
});

Deno.test("compareZipParts rapporterar alla delar utom C2 som identiska", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "100.00" });
  const modified = await writeXlsmCell({
    data: xlsm,
    sheetName: "Utgifter",
    cellRef: "C2",
    value: 555.55,
  });

  const comparison = await compareZipParts(xlsm, modified);
  assertEquals(comparison.identical, false);
  assertEquals(comparison.differingEntries, ["xl/worksheets/sheet1.xml"]);
});

Deno.test("readXlsmCell avvisar cell med formel", async () => {
  const xlsm = await buildTestXlsm({ formulaValue: "SUM(A1:B1)" });
  let error: XlsmCellError | null = null;
  try {
    await readXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2" });
  } catch (e) {
    error = e as XlsmCellError;
  }
  assertEquals(error instanceof XlsmCellError, true);
  assertEquals(error?.code, "formula_cell");
});

Deno.test("writeXlsmCell avvisar cell med formel", async () => {
  const xlsm = await buildTestXlsm({ formulaValue: "SUM(A1:B1)" });
  let error: XlsmCellError | null = null;
  try {
    await writeXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2", value: 10 });
  } catch (e) {
    error = e as XlsmCellError;
  }
  assertEquals(error instanceof XlsmCellError, true);
  assertEquals(error?.code, "formula_cell");
});

Deno.test("readXlsmCell avvisar cell med delad sträng (t='s')", async () => {
  const xlsm = await buildTestXlsm({ cellType: "s" });
  let error: XlsmCellError | null = null;
  try {
    await readXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2" });
  } catch (e) {
    error = e as XlsmCellError;
  }
  assertEquals(error instanceof XlsmCellError, true);
  assertEquals(error?.code, "unexpected_cell_type");
});

Deno.test("readXlsmCell avvisar saknad cell", async () => {
  const xlsm = await buildTestXlsm({ missingVCell: true });
  let error: XlsmCellError | null = null;
  try {
    await readXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2" });
  } catch (e) {
    error = e as XlsmCellError;
  }
  assertEquals(error instanceof XlsmCellError, true);
  assertEquals(error?.code, "cell_not_found");
});

Deno.test("readXlsmCell avvisar felaktigt ark namn", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "100.00" });
  let error: XlsmCellError | null = null;
  try {
    await readXlsmCell({ data: xlsm, sheetName: "Felaktigt Ark", cellRef: "C2" });
  } catch (e) {
    error = e as XlsmCellError;
  }
  assertEquals(error instanceof XlsmCellError, true);
  assertEquals(error?.code, "sheet_not_found");
});

Deno.test("writeXlsmCell avvisar ogiltigt belopp (NaN)", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "100.00" });
  let error: XlsmCellError | null = null;
  try {
    await writeXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2", value: NaN });
  } catch (e) {
    error = e as XlsmCellError;
  }
  assertEquals(error instanceof XlsmCellError, true);
  assertEquals(error?.code, "invalid_amount");
});

Deno.test("writeXlsmCell avvisar ogiltigt belopp (Infinity)", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "100.00" });
  let error: XlsmCellError | null = null;
  try {
    await writeXlsmCell({ data: xlsm, sheetName: "Utgifter", cellRef: "C2", value: Infinity });
  } catch (e) {
    error = e as XlsmCellError;
  }
  assertEquals(error instanceof XlsmCellError, true);
  assertEquals(error?.code, "invalid_amount");
});

Deno.test("writeXlsmCell kan skriva noll och negativa belopp", async () => {
  const xlsm = await buildTestXlsm({ cellValue: "100.00" });

  const zeroModified = await writeXlsmCell({
    data: xlsm,
    sheetName: "Utgifter",
    cellRef: "C2",
    value: 0,
  });
  assertEquals(await readXlsmCell({ data: zeroModified, sheetName: "Utgifter", cellRef: "C2" }), 0);

  const negativeModified = await writeXlsmCell({
    data: xlsm,
    sheetName: "Utgifter",
    cellRef: "C2",
    value: -250.50,
  });
  assertEquals(await readXlsmCell({ data: negativeModified, sheetName: "Utgifter", cellRef: "C2" }), -250.50);
});
