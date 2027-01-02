import ExcelJS from "exceljs";
import type { RecordMapping, RecordMethod } from "./domain/measure";
import { templateHeaders } from "./domain/paper";

// The workbook a department fills in place of (or copied from) its paper log. Its first
// sheet carries exactly the source's mapped columns, so the upload reads it without any
// mapping step; a drop-down and date checks keep entries readable. The instructions sheet
// comes second because uploads read the first sheet only.

// Rows prepared with the checks. A month of a daily log in several units fits easily.
const preparedRows = 1000;

export type TemplateText = {
  sheet: string;
  instructionsSheet: string;
  instructions: string[];
};

export async function buildRecordTemplate(input: {
  method: RecordMethod;
  mapping: RecordMapping;
  valueOptions: string[];
  text: TemplateText;
}): Promise<Uint8Array> {
  const { method, mapping, valueOptions, text } = input;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Mustamir";
  const sheet = workbook.addWorksheet(text.sheet, {
    views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }],
  });
  const instructions = workbook.addWorksheet(text.instructionsSheet, {
    views: [{ rightToLeft: true }],
  });

  const columns = [
    ...(mapping.dateColumn ? [mapping.dateColumn] : []),
    mapping.valueColumn,
    templateHeaders.note,
  ];
  sheet.columns = columns.map((header) => ({ header, width: Math.max(18, header.length + 4) }));
  sheet.getRow(1).font = { bold: true };

  // ExcelJS joins the per-cell rules into one range when it writes the file.
  const check = (column: number, rule: ExcelJS.DataValidation) => {
    for (let row = 2; row <= preparedRows + 1; row++)
      sheet.getCell(row, column).dataValidation = rule;
  };
  if (mapping.dateColumn) {
    sheet.getColumn(1).numFmt = "yyyy-mm-dd";
    check(1, {
      type: "date",
      operator: "greaterThan",
      allowBlank: true,
      formulae: [new Date(Date.UTC(2000, 0, 1))],
      showErrorMessage: true,
    });
  }
  const valueAt = mapping.dateColumn ? 2 : 1;
  if (method === "average") {
    check(valueAt, {
      type: "decimal",
      operator: "greaterThanOrEqual",
      allowBlank: true,
      formulae: [0],
      showErrorMessage: true,
    });
  } else if (valueOptions.length > 0) {
    // The entries live on a hidden sheet: a list typed into the rule is capped at 255
    // characters, which Arabic entries reach quickly.
    const lists = workbook.addWorksheet("lists", { state: "veryHidden" });
    valueOptions.forEach((option, i) => (lists.getCell(i + 1, 1).value = option));
    check(valueAt, {
      type: "list",
      allowBlank: true,
      formulae: [`lists!$A$1:$A$${valueOptions.length}`],
      showErrorMessage: true,
    });
  }

  instructions.getColumn(1).width = 100;
  text.instructions.forEach((line, i) => {
    const cell = instructions.getCell(i + 1, 1);
    cell.value = line;
    cell.alignment = { wrapText: true, vertical: "top" };
    if (i === 0) cell.font = { bold: true, size: 14 };
  });

  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
