import {
  ZipReader,
  ZipWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
} from "npm:@zip.js/zip.js";
import {
  DOMParser,
  XMLSerializer,
  type Document,
  type Element,
} from "npm:@xmldom/xmldom";

export class XlsmCellError extends Error {
  readonly code:
    | "invalid_file"
    | "sheet_not_found"
    | "cell_not_found"
    | "formula_cell"
    | "unexpected_cell_type"
    | "invalid_amount"
    | "zip_error";

  constructor(code: XlsmCellError["code"], message: string) {
    super(message);
    this.name = "XlsmCellError";
    this.code = code;
  }
}

const VALID_AMOUNT_PATTERN = /^-?\d{1,14}(?:\.\d{1,4})?$/;

function validateAmount(value: number): void {
  if (!Number.isFinite(value) || Number.isNaN(value)) {
    throw new XlsmCellError("invalid_amount", "Beloppet måste vara ett ändligt tal.");
  }

  const formatted = value.toString();
  if (!VALID_AMOUNT_PATTERN.test(formatted)) {
    throw new XlsmCellError(
      "invalid_amount",
      "Beloppet har ogiltigt format eller är för stort.",
    );
  }
}

function parseZipText(data: Uint8Array): string {
  return new TextDecoder().decode(data);
}

function encodeZipText(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

async function readAllEntries(
  zip: ZipReader<unknown>,
): Promise<Array<{ filename: string; data: Uint8Array }>> {
  const entries = await zip.getEntries();
  const result: Array<{ filename: string; data: Uint8Array }> = [];

  for (const entry of entries) {
    if (entry.directory) continue;
    const data = await entry.getData(new Uint8ArrayWriter());
    result.push({ filename: entry.filename, data });
  }

  return result;
}

async function findEntryData(
  entries: Array<{ filename: string; data: Uint8Array }>,
  filename: string,
): Promise<string | null> {
  const entry = entries.find((e) => e.filename === filename);
  if (!entry) return null;
  return parseZipText(entry.data);
}

function parseSheetRelationships(relsXml: string): Map<string, string> {
  const doc = new DOMParser().parseFromString(relsXml, "application/xml");
  const map = new Map<string, string>();
  const relationships = doc.getElementsByTagName("Relationship");
  for (let i = 0; i < relationships.length; i += 1) {
    const rel = relationships[i];
    const id = rel.getAttribute("Id");
    const target = rel.getAttribute("Target");
    if (id && target) {
      map.set(id, target);
    }
  }
  return map;
}

function findSheetTarget(
  workbookXml: string,
  sheetName: string,
  relationships: Map<string, string>,
): string | null {
  const doc = new DOMParser().parseFromString(workbookXml, "application/xml");
  const sheets = doc.getElementsByTagName("sheet");
  for (let i = 0; i < sheets.length; i += 1) {
    const sheet = sheets[i];
    if (sheet.getAttribute("name") === sheetName) {
      const rId = sheet.getAttribute("r:id") ?? sheet.getAttribute("id");
      if (rId && relationships.has(rId)) {
        return relationships.get(rId) ?? null;
      }
    }
  }
  return null;
}

function resolveSheetTarget(target: string): string {
  if (target.startsWith("/")) {
    return target.slice(1);
  }

  if (target.startsWith("xl/")) {
    return target;
  }

  return `xl/${target}`;
}

function findCellElement(doc: Document, cellRef: string): Element | null {
  const all = doc.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (el.getAttribute("r") === cellRef) {
      return el;
    }
  }
  return null;
}

function readCellValue(doc: Document, cellRef: string): number {
  const cell = findCellElement(doc, cellRef);
  if (!cell) {
    throw new XlsmCellError("cell_not_found", `Cell ${cellRef} hittades inte i arbetsbladet.`);
  }

  const cellType = cell.getAttribute("t");

  if (cell.getElementsByTagName("f").length > 0) {
    throw new XlsmCellError("formula_cell", `Cell ${cellRef} innehåller en formel och kan inte skrivas som ett fast värde.`);
  }

  if (cellType === "f") {
    throw new XlsmCellError("formula_cell", `Cell ${cellRef} innehåller en formel och kan inte skrivas som ett fast värde.`);
  }

  if (cellType !== null && cellType !== undefined && cellType !== "n") {
    throw new XlsmCellError(
      "unexpected_cell_type",
      `Cell ${cellRef} har oväntad celltyp "${cellType}". Endast numeriska celler stöds.`,
    );
  }

  const valueEl = cell.getElementsByTagName("v");
  if (valueEl.length === 0) {
    throw new XlsmCellError("cell_not_found", `Cell ${cellRef} har inget värdelement.`);
  }

  const rawValue = valueEl[0].textContent?.trim();
  if (!rawValue) {
    throw new XlsmCellError("cell_not_found", `Cell ${cellRef} är tom.`);
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    throw new XlsmCellError("invalid_amount", `Cell ${cellRef} innehåller inte ett giltigt numeriskt värde.`);
  }

  return parsed;
}

function writeCellValue(doc: Document, cellRef: string, value: string): void {
  const cell = findCellElement(doc, cellRef);
  if (!cell) {
    throw new XlsmCellError("cell_not_found", `Cell ${cellRef} hittades inte i arbetsbladet.`);
  }

  const cellType = cell.getAttribute("t");

  if (cell.getElementsByTagName("f").length > 0) {
    throw new XlsmCellError("formula_cell", `Cell ${cellRef} innehåller en formel och kan inte skrivas som ett fast värde.`);
  }

  if (cellType === "f") {
    throw new XlsmCellError("formula_cell", `Cell ${cellRef} innehåller en formel och kan inte skrivas som ett fast värde.`);
  }

  if (cellType !== null && cellType !== undefined && cellType !== "n") {
    throw new XlsmCellError(
      "unexpected_cell_type",
      `Cell ${cellRef} har oväntad celltyp "${cellType}". Endast numeriska celler stöds.`,
    );
  }

  let valueEl = cell.getElementsByTagName("v")[0];
  if (!valueEl) {
    valueEl = doc.createElement("v") as Element;
    cell.appendChild(valueEl);
  }

  valueEl.textContent = value;
}

async function rebuildZip(
  entries: Array<{ filename: string; data: Uint8Array }>,
  modified: Map<string, Uint8Array>,
): Promise<Uint8Array> {
  const writer = new Uint8ArrayWriter();
  const zipWriter = new ZipWriter(writer);

  for (const entry of entries) {
    const data = modified.get(entry.filename) ?? entry.data;
    await zipWriter.add(entry.filename, new Uint8ArrayReader(data));
  }

  return (await zipWriter.close()) as Uint8Array;
}

export interface ReadXlsmCellOptions {
  data: Uint8Array;
  sheetName: string;
  cellRef: string;
}

export interface WriteXlsmCellOptions {
  data: Uint8Array;
  sheetName: string;
  cellRef: string;
  value: number;
}

export async function readXlsmCell(
  options: ReadXlsmCellOptions,
): Promise<number> {
  const { data, sheetName, cellRef } = options;

  try {
    const zip = new ZipReader(new Uint8ArrayReader(data));
    const entries = await readAllEntries(zip);
    await zip.close();

    const workbookXml = await findEntryData(entries, "xl/workbook.xml");
    if (!workbookXml) {
      throw new XlsmCellError("invalid_file", "xl/workbook.xml saknas i XLSM-filen.");
    }

    const relsXml = await findEntryData(entries, "xl/_rels/workbook.xml.rels");
    if (!relsXml) {
      throw new XlsmCellError("invalid_file", "xl/_rels/workbook.xml.rels saknas i XLSM-filen.");
    }

    const relationships = parseSheetRelationships(relsXml);
    const sheetTarget = findSheetTarget(workbookXml, sheetName, relationships);
    if (!sheetTarget) {
      throw new XlsmCellError("sheet_not_found", `Arkivet "${sheetName}" hittades inte i arbetsboken.`);
    }

    const sheetPath = resolveSheetTarget(sheetTarget);
    const sheetXml = await findEntryData(entries, sheetPath);
    if (!sheetXml) {
      throw new XlsmCellError("sheet_not_found", `Arkivfilen "${sheetTarget}" hittades inte.`);
    }

    const doc = new DOMParser().parseFromString(sheetXml, "application/xml");
    return readCellValue(doc, cellRef);
  } catch (error) {
    if (error instanceof XlsmCellError) throw error;
    throw new XlsmCellError("zip_error", `Kunde inte läsa XLSM-filen: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function writeXlsmCell(
  options: WriteXlsmCellOptions,
): Promise<Uint8Array> {
  const { data, sheetName, cellRef, value } = options;
  validateAmount(value);

  try {
    const zip = new ZipReader(new Uint8ArrayReader(data));
    const entries = await readAllEntries(zip);
    await zip.close();

    const workbookXml = await findEntryData(entries, "xl/workbook.xml");
    if (!workbookXml) {
      throw new XlsmCellError("invalid_file", "xl/workbook.xml saknas i XLSM-filen.");
    }

    const relsXml = await findEntryData(entries, "xl/_rels/workbook.xml.rels");
    if (!relsXml) {
      throw new XlsmCellError("invalid_file", "xl/_rels/workbook.xml.rels saknas i XLSM-filen.");
    }

    const relationships = parseSheetRelationships(relsXml);
    const sheetTarget = findSheetTarget(workbookXml, sheetName, relationships);
    if (!sheetTarget) {
      throw new XlsmCellError("sheet_not_found", `Arkivet "${sheetName}" hittades inte i arbetsboken.`);
    }

    const sheetPath = resolveSheetTarget(sheetTarget);
    const sheetXml = await findEntryData(entries, sheetPath);
    if (!sheetXml) {
      throw new XlsmCellError("sheet_not_found", `Arkivfilen "${sheetTarget}" hittades inte.`);
    }

    const doc = new DOMParser().parseFromString(sheetXml, "application/xml");
    writeCellValue(doc, cellRef, value.toString());

    const serializer = new XMLSerializer();
    const modifiedSheetXml = serializer.serializeToString(doc);

    const modified = new Map<string, Uint8Array>();
    modified.set(sheetPath, encodeZipText(modifiedSheetXml));

    return await rebuildZip(entries, modified);
  } catch (error) {
    if (error instanceof XlsmCellError) throw error;
    throw new XlsmCellError("zip_error", `Kunde inte skriva till XLSM-filen: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export interface ZipPartComparison {
  identical: boolean;
  differingEntries: string[];
}

export async function compareZipParts(
  before: Uint8Array,
  after: Uint8Array,
): Promise<ZipPartComparison> {
  const beforeZip = new ZipReader(new Uint8ArrayReader(before));
  const afterZip = new ZipReader(new Uint8ArrayReader(after));

  const beforeEntries = await readAllEntries(beforeZip);
  const afterEntries = await readAllEntries(afterZip);

  await beforeZip.close();
  await afterZip.close();

  const beforeMap = new Map(beforeEntries.map((e) => [e.filename, e.data]));
  const afterMap = new Map(afterEntries.map((e) => [e.filename, e.data]));

  const differing: string[] = [];
  const allFilenames = new Set([...beforeMap.keys(), ...afterMap.keys()]);

  for (const filename of allFilenames) {
    const a = beforeMap.get(filename);
    const b = afterMap.get(filename);

    if (!a || !b) {
      differing.push(filename);
      continue;
    }

    if (a.length !== b.length) {
      differing.push(filename);
      continue;
    }

    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        differing.push(filename);
        break;
      }
    }
  }

  return {
    identical: differing.length === 0,
    differingEntries: differing,
  };
}
