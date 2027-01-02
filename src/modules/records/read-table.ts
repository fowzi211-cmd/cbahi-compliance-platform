import ExcelJS from "exceljs";
import { CsvSyntaxError, parseCsv } from "@/modules/standards/service";
import { recordLimits, type Cell, type Table } from "./domain/measure";

// Turns an uploaded export into the neutral table the rules work on. The first sheet of a
// workbook is read (exports have one); the first non-empty row is the header. Date cells
// become ISO strings, formulas their last computed result.

export const recordFileKinds = ["xlsx", "csv"] as const;
export type RecordFileKind = (typeof recordFileKinds)[number];

export const recordContentTypes: Record<RecordFileKind, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};

export type ReadProblem =
  | "emptyFile"
  | "fileTooLarge"
  | "unsupportedFileType"
  | "invalidEncoding"
  | "unreadableFile"
  | "noHeader"
  | "tooManyRows";

export const maxRecordFileBytes = 10 * 1024 * 1024;

const zipSignature = [0x50, 0x4b, 0x03, 0x04];

/** xlsx from its bytes (a zip holding a workbook), csv from its name; anything else null. */
export function recordFileKind(fileName: string, bytes: Uint8Array): RecordFileKind | null {
  if (zipSignature.every((b, i) => bytes[i] === b)) {
    const text = Buffer.from(bytes).toString("latin1");
    return text.includes("xl/workbook.xml") ? "xlsx" : null;
  }
  if (!fileName.toLowerCase().endsWith(".csv")) return null;
  // A CSV is text: a NUL byte means a binary file renamed to .csv.
  return bytes.subarray(0, 8192).includes(0) ? null : "csv";
}

function cellValue(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((part) => part.text).join("");
    if ("result" in value) return cellValue(value.result as ExcelJS.CellValue);
    if ("text" in value) return String(value.text);
    if ("error" in value) return null;
  }
  return String(value);
}

function toTable(rows: { line: number; cells: Cell[] }[]): Table | ReadProblem {
  const blank = (cells: Cell[]) => cells.every((c) => c === null || String(c).trim() === "");
  const body = rows.filter((r) => !blank(r.cells));
  const [header, ...data] = body;
  if (!header) return "noHeader";
  if (data.length > recordLimits.rows) return "tooManyRows";
  const headers = header.cells
    .slice(0, recordLimits.columns)
    .map((c) => (c === null ? "" : String(c).trim()));
  return {
    headers,
    rows: data.map((r) => ({ line: r.line, cells: r.cells.slice(0, headers.length) })),
  };
}

export async function readRecordTable(file: {
  name: string;
  bytes: Uint8Array;
}): Promise<
  { ok: true; kind: RecordFileKind; table: Table } | { ok: false; problem: ReadProblem }
> {
  const fail = (problem: ReadProblem) => ({ ok: false as const, problem });
  if (file.bytes.length === 0) return fail("emptyFile");
  if (file.bytes.length > maxRecordFileBytes) return fail("fileTooLarge");
  const kind = recordFileKind(file.name, file.bytes);
  if (!kind) return fail("unsupportedFileType");

  let rows: { line: number; cells: Cell[] }[];
  if (kind === "csv") {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes);
    } catch {
      // Usually an older Excel's "CSV" in Windows-1256; the message asks for "CSV UTF-8".
      return fail("invalidEncoding");
    }
    try {
      rows = parseCsv(text).map((r) => ({ line: r.line, cells: r.fields }));
    } catch (error) {
      if (error instanceof CsvSyntaxError) return fail("unreadableFile");
      throw error;
    }
  } else {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(file.bytes as unknown as ArrayBuffer);
    } catch {
      return fail("unreadableFile");
    }
    const sheet = workbook.worksheets[0];
    if (!sheet) return fail("noHeader");
    rows = [];
    sheet.eachRow({ includeEmpty: false }, (row, line) => {
      const values = row.values as ExcelJS.CellValue[];
      // ExcelJS rows are 1-based: index 0 is always empty.
      rows.push({ line, cells: Array.from(values.slice(1), cellValue) });
    });
  }
  const table = toTable(rows);
  return typeof table === "string" ? fail(table) : { ok: true, kind, table };
}

/** All of the table's text, for the patient-data scan. Never stored or logged. */
export function tableText(table: Table): string {
  return [table.headers.join("\t"), ...table.rows.map((r) => r.cells.join("\t"))].join("\n");
}
