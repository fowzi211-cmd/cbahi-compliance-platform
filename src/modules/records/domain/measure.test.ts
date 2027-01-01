import { describe, expect, it } from "vitest";
import {
  distinctValues,
  endedPeriods,
  figureText,
  targetFromInput,
  mappingProblem,
  measure,
  meetsTarget,
  missingColumns,
  overduePeriod,
  parseDay,
  patientColumns,
  periodAt,
  periodContaining,
  periodProblem,
  previousPeriod,
  type Cell,
  type RecordFrequency,
  type RecordMapping,
  type Table,
} from "./measure";

const table = (headers: string[], rows: Cell[][]): Table => ({
  headers,
  rows: rows.map((cells, i) => ({ line: i + 2, cells })),
});

// A fictional preventive-maintenance log as a local system might export it.
const maintenance = table(
  ["Device", "Due date", "PM status"],
  [
    ["DEMO-PUMP-01", "2026-11-03", "Done"],
    ["DEMO-PUMP-02", "05/11/2026", "done "],
    ["DEMO-MON-01", "2026-11-20T00:00:00.000Z", "Pending"],
    ["DEMO-MON-02", "2026-11-28", "DONE"],
    ["DEMO-DEF-01", "2026-10-30", "Done"],
    ["DEMO-DEF-02", "not recorded", "Done"],
  ],
);
const november = periodAt("monthly", "2026-11-01")!;
const pmMapping: RecordMapping = {
  valueColumn: "pm status",
  dateColumn: "Due Date",
  matchValues: ["Done"],
};

describe("parseDay", () => {
  it.each<[Cell, string | null]>([
    ["2026-11-05", "2026-11-05"],
    ["2026-11-05T21:00:00.000Z", "2026-11-05"],
    ["05/11/2026", "2026-11-05"],
    ["5.11.2026", "2026-11-05"],
    ["٠٥/١١/٢٠٢٦", "2026-11-05"],
    ["11/31/2026", null],
    ["31/02/2026", null],
    ["2026-13-01", null],
    [46331, "2026-11-05"],
    [12, null],
    [46331.5, null],
    ["", null],
    [null, null],
    [true, null],
    ["yesterday", null],
  ])("%s → %s", (cell, expected) => {
    expect(parseDay(cell)).toBe(expected);
  });
});

describe("periods", () => {
  it.each<[RecordFrequency, string, { start: string; end: string } | null]>([
    ["monthly", "2026-11-01", { start: "2026-11-01", end: "2026-11-30" }],
    ["monthly", "2028-02-01", { start: "2028-02-01", end: "2028-02-29" }],
    ["monthly", "2026-11-02", null],
    ["monthly", "2026-13-01", null],
    ["quarterly", "2026-10-01", { start: "2026-10-01", end: "2026-12-31" }],
    ["quarterly", "2026-11-01", null],
  ])("%s starting %s", (frequency, start, expected) => {
    expect(periodAt(frequency, start)).toEqual(expected);
  });

  it.each<[RecordFrequency, string, string, string]>([
    ["monthly", "2026-11-17", "2026-11-01", "2026-10-01"],
    ["monthly", "2027-01-01", "2027-01-01", "2026-12-01"],
    ["quarterly", "2026-11-17", "2026-10-01", "2026-07-01"],
    ["quarterly", "2027-02-28", "2027-01-01", "2026-10-01"],
  ])("%s: %s is in the period from %s, after %s", (frequency, day, start, previous) => {
    expect(periodContaining(frequency, day).start).toBe(start);
    expect(previousPeriod(frequency, start).start).toBe(previous);
  });

  it.each([
    ["2026-11-01", "2026-12-01", null],
    ["2026-11-01", "2026-11-30", "periodNotEnded"],
    ["2026-11-15", "2027-01-01", "invalidPeriod"],
  ] as const)("uploading %s on %s: %s", (start, today, expected) => {
    expect(periodProblem("monthly", start, today)).toBe(expected);
  });
});

describe("endedPeriods", () => {
  it("offers ended periods, newest first", () => {
    expect(endedPeriods("monthly", "2027-01-01", 3).map((p) => p.start)).toEqual([
      "2026-12-01",
      "2026-11-01",
      "2026-10-01",
    ]);
    expect(endedPeriods("quarterly", "2027-02-15", 2).map((p) => p.start)).toEqual([
      "2026-10-01",
      "2026-07-01",
    ]);
  });
});

describe("overduePeriod", () => {
  const source = {
    frequency: "monthly" as const,
    createdOn: "2026-09-10",
    uploadedStarts: [] as string[],
  };
  it.each([
    // October ended on the 31st; five days' grace runs to 5 November.
    ["2026-11-05", null],
    ["2026-11-06", "2026-10-01"],
    ["2026-11-30", "2026-10-01"],
    ["2026-12-06", "2026-11-01"],
  ])("on %s the overdue period starts %s", (today, expected) => {
    expect(overduePeriod(source, today)?.start ?? null).toBe(expected);
  });

  it("is quiet once the period is uploaded", () => {
    expect(overduePeriod({ ...source, uploadedStarts: ["2026-10-01"] }, "2026-11-10")).toBeNull();
  });

  it("does not chase a period that ended before the source existed", () => {
    expect(overduePeriod({ ...source, createdOn: "2026-11-01" }, "2026-11-10")).toBeNull();
    expect(overduePeriod({ ...source, createdOn: "2026-10-31" }, "2026-11-10")?.start).toBe(
      "2026-10-01",
    );
  });

  it("follows quarters", () => {
    const quarterly = { ...source, frequency: "quarterly" as const };
    expect(overduePeriod(quarterly, "2027-01-05")).toBeNull();
    expect(overduePeriod(quarterly, "2027-01-06")?.start).toBe("2026-10-01");
  });
});

describe("columns", () => {
  it("finds columns whatever their case and spacing", () => {
    expect(missingColumns(maintenance, pmMapping)).toEqual([]);
    expect(
      missingColumns({ headers: ["Device", "Status"] }, { ...pmMapping, dateColumn: null }),
    ).toEqual(["pm status"]);
    expect(missingColumns({ headers: ["Device"] }, pmMapping)).toEqual(["pm status", "Due Date"]);
  });

  it.each([
    [["Device", "Status"], []],
    [["Patient name", "Status"], ["Patient name"]],
    [
      ["MRN", "D.O.B", "Ward"],
      ["MRN", "D.O.B"],
    ],
    [
      ["اسم المريض", "رقم الملف", "القسم"],
      ["اسم المريض", "رقم الملف"],
    ],
    [["تاريخ الميلاد", "الحالة"], ["تاريخ الميلاد"]],
    [["Staff ID", "Licence expiry"], []],
  ])("patient columns of %j: %j", (headers, expected) => {
    expect(patientColumns(headers)).toEqual(expected);
  });

  it("lists a column's entries, most frequent first, as first written", () => {
    expect(distinctValues(maintenance, "PM Status", 5)).toEqual(["Done", "Pending"]);
    expect(distinctValues(maintenance, "PM Status", 1)).toEqual(["Done"]);
    expect(distinctValues(maintenance, "missing", 5)).toEqual([]);
  });

  it("needs a value that counts for a share only", () => {
    const none = { ...pmMapping, matchValues: [] };
    expect(mappingProblem("share", none)).toBe("matchValuesRequired");
    expect(mappingProblem("count", none)).toBeNull();
    expect(mappingProblem("average", none)).toBeNull();
    expect(mappingProblem("share", pmMapping)).toBeNull();
  });
});

describe("measure", () => {
  it("takes the share of the period's rows that match", () => {
    const result = measure(maintenance, pmMapping, "share", november);
    expect(result).toEqual({
      ok: true,
      measurement: {
        value: 0.75,
        numerator: 3,
        denominator: 4,
        rowsTotal: 6,
        rowsUsed: 4,
        skipped: { noDate: 1, outsidePeriod: 1, notNumber: 0 },
        skippedLines: [7],
      },
    });
  });

  it("counts matching rows, or every row with no values chosen", () => {
    const pending = measure(
      maintenance,
      { ...pmMapping, matchValues: ["pending"] },
      "count",
      november,
    );
    expect(pending.ok && pending.measurement.value).toBe(1);
    const all = measure(maintenance, { ...pmMapping, matchValues: [] }, "count", november);
    expect(all.ok && all.measurement.value).toBe(4);
  });

  it("averages a numeric column, skipping what is not a number", () => {
    const audits = table(
      ["Audit day", "Compliance %"],
      [
        ["2026-11-02", "90%"],
        ["2026-11-09", 80],
        ["2026-11-16", "٨٥"],
        ["2026-11-23", "n/a"],
      ],
    );
    const result = measure(
      audits,
      { valueColumn: "Compliance %", dateColumn: "Audit day", matchValues: [] },
      "average",
      november,
    );
    expect(result.ok && result.measurement).toMatchObject({
      value: 85,
      numerator: null,
      denominator: 3,
      skipped: { notNumber: 1 },
      skippedLines: [5],
    });
  });

  it("uses every row when there is no date column", () => {
    const result = measure(maintenance, { ...pmMapping, dateColumn: null }, "share", november);
    expect(result.ok && result.measurement).toMatchObject({ numerator: 5, denominator: 6 });
  });

  it("refuses a file without the mapped columns or without rows in the period", () => {
    expect(measure({ headers: ["Device"], rows: [] }, pmMapping, "share", november)).toEqual({
      ok: false,
      problem: "missingColumns",
    });
    expect(measure(maintenance, pmMapping, "share", periodAt("monthly", "2026-06-01")!)).toEqual({
      ok: false,
      problem: "noRows",
    });
  });

  it("rounds to four decimals", () => {
    const thirds = table(["s"], [["y"], ["n"], ["n"]]);
    const result = measure(
      thirds,
      { valueColumn: "s", dateColumn: null, matchValues: ["y"] },
      "share",
      november,
    );
    expect(result.ok && result.measurement.value).toBe(0.3333);
  });
});

describe("meetsTarget", () => {
  it.each([
    [0.95, { value: 0.95, direction: "atLeast" as const }, true],
    [0.94, { value: 0.95, direction: "atLeast" as const }, false],
    [0, { value: 0, direction: "atMost" as const }, true],
    [2, { value: 0, direction: "atMost" as const }, false],
    [0.5, null, null],
  ])("%s against %j: %s", (value, target, expected) => {
    expect(meetsTarget(value, target)).toBe(expected);
  });
});

describe("figureText and targetFromInput", () => {
  it.each([
    ["share", 0.9583, "95.8%"],
    ["share", 1, "100%"],
    ["count", 3, "3"],
    ["average", 85.456, "85.46"],
  ] as const)("%s %s reads %s", (method, value, expected) => {
    expect(figureText(method, value)).toBe(expected);
  });

  it.each([
    ["share", 95, 0.95],
    ["share", 95.5, 0.955],
    ["share", 101, null],
    ["count", 0, 0],
    ["average", -1, null],
  ] as const)("%s target typed %s is %s", (method, typed, expected) => {
    expect(targetFromInput(method, typed)).toBe(expected);
  });
});
