// Record sources (ARCHITECTURE §3.5): a log the facility already keeps in its own system or
// spreadsheet, uploaded once a period and reduced to one figure that scorers can cite. Staff
// keep recording where they always have; the platform reads the export. These rules are
// pure: they take a table already read from the file and never see the file itself.

export const recordMethods = ["share", "count", "average"] as const;
export type RecordMethod = (typeof recordMethods)[number];

export const recordFrequencies = ["monthly", "quarterly"] as const;
export type RecordFrequency = (typeof recordFrequencies)[number];

export const targetDirections = ["atLeast", "atMost"] as const;
export type TargetDirection = (typeof targetDirections)[number];

export type Cell = string | number | boolean | null;
export type Table = { headers: string[]; rows: { line: number; cells: Cell[] }[] };

/**
 * Which columns the figure is read from. Columns are named by their header as the export
 * writes it, so the same mapping works month after month without anyone touching it.
 * `matchValues` are the entries of the value column that count (for example "Done"); for
 * an average they are unused.
 */
export type RecordMapping = {
  valueColumn: string;
  dateColumn: string | null;
  matchValues: string[];
};

export const recordLimits = {
  name: 120,
  matchValues: 30,
  matchValue: 120,
  // A monthly log of a small or medium facility; larger files are almost always a whole
  // system export that should be filtered before upload.
  rows: 20000,
  columns: 100,
  distinctValues: 30,
} as const;

// --- Headers and cells ----------------------------------------------------------------------

/** Headers and match values compare loosely: case, spacing and Arabic-Indic digits aside. */
export function normalizeKey(value: string): string {
  return latinDigits(value).trim().replace(/\s+/g, " ").toLowerCase();
}

function latinDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".");
}

export function cellText(cell: Cell): string | null {
  if (cell === null) return null;
  const value = String(cell).trim();
  return value === "" ? null : value;
}

/** The position of a column in the table, by its header, or -1. */
export function columnIndex(table: Pick<Table, "headers">, header: string): number {
  const key = normalizeKey(header);
  return table.headers.findIndex((h) => normalizeKey(h) === key);
}

/**
 * The mapped columns the file lacks. An export whose columns were renamed is caught here,
 * before a wrong figure is stored, and only the missing columns need mapping again.
 */
export function missingColumns(table: Pick<Table, "headers">, mapping: RecordMapping): string[] {
  const wanted = [mapping.valueColumn, ...(mapping.dateColumn ? [mapping.dateColumn] : [])];
  return wanted.filter((column) => columnIndex(table, column) < 0);
}

// Column headers that announce patient data. A record source is about how the facility
// works (maintenance done, licences valid, training attended), never about a patient, so a
// file with such a column is refused outright: no confirmation can make it acceptable.
const patientHeaders = [
  /\bpatient/i,
  /\bm\.?r\.?n\b/i,
  /medical\s*record/i,
  /\bd\.?o\.?b\b/i,
  /date\s*of\s*birth/i,
  /المريض/,
  /المرضى/,
  /الملف\s*الطبي/,
  /رقم\s*الملف/,
  /السجل\s*الطبي/,
  /تاريخ\s*(?:الميلاد|الولادة)/,
];

/** The headers that name patient data, as written in the file. */
export function patientColumns(headers: readonly string[]): string[] {
  return headers.filter((h) => patientHeaders.some((pattern) => pattern.test(h)));
}

/** The different entries of one column, most frequent first, for choosing what counts. */
export function distinctValues(table: Table, column: string, limit: number): string[] {
  const index = columnIndex(table, column);
  if (index < 0) return [];
  const counts = new Map<string, { text: string; count: number }>();
  for (const row of table.rows) {
    const text = cellText(row.cells[index] ?? null);
    if (text === null) continue;
    const key = normalizeKey(text);
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { text, count: 1 });
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, limit)
    .map((e) => e.text);
}

// --- Dates and periods ----------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function validDay(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d > last ? null : isoDay(y, m, d);
}

/**
 * The calendar day a date cell names, or null. Accepted: ISO (`2026-11-05`, with or
 * without a time, which spreadsheet readers produce for date cells), and day-first
 * `05/11/2026` as written in Saudi Arabia. Month-first is never guessed: `11/05/2026` is
 * the 11th of May. Excel serial numbers are read too, for date cells saved as numbers.
 */
export function parseDay(cell: Cell): string | null {
  if (typeof cell === "number") {
    // Excel's serial day 25569 is 1970-01-01; the range keeps plain numbers out.
    if (!Number.isInteger(cell) || cell < 20000 || cell > 80000) return null;
    return new Date((cell - 25569) * 86_400_000).toISOString().slice(0, 10);
  }
  const text = cellText(cell);
  if (text === null) return null;
  const value = latinDigits(text);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(value);
  if (iso) return validDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  if (dayFirst) return validDay(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]));
  return null;
}

export type Period = { start: string; end: string };

/**
 * The period that starts on `start`: a calendar month, or a calendar quarter (January,
 * April, July or October). Null when `start` is not the first day of such a period.
 */
export function periodAt(frequency: RecordFrequency, start: string): Period | null {
  const match = /^(\d{4})-(\d{2})-01$/.exec(start);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  if (frequency === "quarterly" && (month - 1) % 3 !== 0) return null;
  const endMonth = month + (frequency === "quarterly" ? 2 : 0);
  const last = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
  return { start, end: isoDay(year, endMonth, last) };
}

/** The period that contains `day`. */
export function periodContaining(frequency: RecordFrequency, day: string): Period {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const first = frequency === "quarterly" ? month - ((month - 1) % 3) : month;
  return periodAt(frequency, isoDay(year, first, 1))!;
}

/** The period just before the one that starts on `start`. */
export function previousPeriod(frequency: RecordFrequency, start: string): Period {
  const year = Number(start.slice(0, 4));
  const month = Number(start.slice(5, 7)) - (frequency === "quarterly" ? 3 : 1);
  const date = new Date(Date.UTC(year, month - 1, 1));
  return periodAt(frequency, isoDay(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))!;
}

/** The `count` latest periods that have ended by `today`, newest first, for uploading. */
export function endedPeriods(frequency: RecordFrequency, today: string, count: number): Period[] {
  const periods: Period[] = [];
  let period = previousPeriod(frequency, periodContaining(frequency, today).start);
  while (periods.length < count) {
    periods.push(period);
    period = previousPeriod(frequency, period.start);
  }
  return periods;
}

/** A period ends before it can be reported: no upload for one that has not ended yet. */
export function periodProblem(
  frequency: RecordFrequency,
  start: string,
  today: string,
): "invalidPeriod" | "periodNotEnded" | null {
  const period = periodAt(frequency, start);
  if (!period) return "invalidPeriod";
  return period.end >= today ? "periodNotEnded" : null;
}

// How long after a period ends the log may still arrive before its owner is reminded.
// Most systems close a month's records within the first working week.
export const uploadGraceDays = 5;

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The period whose log is overdue on `today`, or null. Only the last ended period is
 * chased, and only if it ended after the source was set up: nobody is asked for months
 * before the platform knew about the log. Reminded once per period (dedupe on its start).
 */
export function overduePeriod(
  source: { frequency: RecordFrequency; createdOn: string; uploadedStarts: readonly string[] },
  today: string,
): Period | null {
  const last = previousPeriod(source.frequency, periodContaining(source.frequency, today).start);
  if (last.end < source.createdOn) return null;
  if (today <= addDays(last.end, uploadGraceDays)) return null;
  return source.uploadedStarts.includes(last.start) ? null : last;
}

// --- The figure -----------------------------------------------------------------------------

export type SkipReason = "noDate" | "outsidePeriod" | "notNumber";

export type Measurement = {
  // share: 0..1; count: whole rows; average: the mean of the value column.
  value: number;
  numerator: number | null;
  denominator: number;
  rowsTotal: number;
  rowsUsed: number;
  skipped: Record<SkipReason, number>;
  // The first rows skipped for a reason a person should look at (not `outsidePeriod`).
  skippedLines: number[];
};

export type MeasureProblem = "missingColumns" | "noRows";

function numberOf(cell: Cell): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  const text = cellText(cell);
  if (text === null) return null;
  const value = latinDigits(text).replace(/[,\s%]/g, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  return Number(value);
}

/**
 * Reduces the period's rows to one figure. With a date column, rows outside the period are
 * left out (exports often hold more than one month) and rows without a readable date are
 * counted as skipped; without one, every row belongs to the period.
 *
 * - `share`: the fraction of rows whose value is one of `matchValues` (maintenance done on
 *   time out of all due).
 * - `count`: the rows whose value is one of `matchValues`, or every row when none are set
 *   (licences expired, incidents reported).
 * - `average`: the mean of a numeric column (hand-hygiene observations per audit).
 */
export function measure(
  table: Table,
  mapping: RecordMapping,
  method: RecordMethod,
  period: Period,
): { ok: true; measurement: Measurement } | { ok: false; problem: MeasureProblem } {
  if (missingColumns(table, mapping).length > 0) return { ok: false, problem: "missingColumns" };
  const valueAt = columnIndex(table, mapping.valueColumn);
  const dateAt = mapping.dateColumn ? columnIndex(table, mapping.dateColumn) : -1;
  const matches = new Set(mapping.matchValues.map(normalizeKey));
  const skipped: Record<SkipReason, number> = { noDate: 0, outsidePeriod: 0, notNumber: 0 };
  const skippedLines: number[] = [];
  const skip = (reason: SkipReason, line: number) => {
    skipped[reason] += 1;
    if (reason !== "outsidePeriod" && skippedLines.length < 20) skippedLines.push(line);
  };

  let used = 0;
  let matched = 0;
  let sum = 0;
  for (const row of table.rows) {
    if (dateAt >= 0) {
      const day = parseDay(row.cells[dateAt] ?? null);
      if (day === null) {
        skip("noDate", row.line);
        continue;
      }
      if (day < period.start || day > period.end) {
        skip("outsidePeriod", row.line);
        continue;
      }
    }
    const cell = row.cells[valueAt] ?? null;
    if (method === "average") {
      const n = numberOf(cell);
      if (n === null) {
        skip("notNumber", row.line);
        continue;
      }
      sum += n;
    } else {
      const text = cellText(cell);
      if (matches.size === 0 || (text !== null && matches.has(normalizeKey(text)))) matched += 1;
    }
    used += 1;
  }
  if (used === 0) return { ok: false, problem: "noRows" };

  const value = method === "share" ? matched / used : method === "count" ? matched : sum / used;
  return {
    ok: true,
    measurement: {
      value: Math.round(value * 10_000) / 10_000,
      numerator: method === "average" ? null : matched,
      denominator: used,
      rowsTotal: table.rows.length,
      rowsUsed: used,
      skipped,
      skippedLines,
    },
  };
}

export type Target = { value: number; direction: TargetDirection };

/** Whether a figure meets its target (inclusive), or null when the source sets none. */
export function meetsTarget(value: number, target: Target | null): boolean | null {
  if (!target) return null;
  return target.direction === "atLeast" ? value >= target.value : value <= target.value;
}

/**
 * A share needs at least one value that counts, or every month would read 0%. A count
 * without values counts every row; an average reads numbers and ignores them.
 */
export function mappingProblem(
  method: RecordMethod,
  mapping: RecordMapping,
): "matchValuesRequired" | null {
  return method === "share" && mapping.matchValues.length === 0 ? "matchValuesRequired" : null;
}

/**
 * A figure as people read it, in Latin digits (ARCHITECTURE §7): a share as a percentage
 * with at most one decimal, a count as a whole number, an average with at most two.
 */
export function figureText(method: RecordMethod, value: number): string {
  if (method === "share") return `${Math.round(value * 1000) / 10}%`;
  if (method === "count") return String(Math.round(value));
  return String(Math.round(value * 100) / 100);
}

/** A target as typed (a percentage for a share) in the figure's own unit, or null. */
export function targetFromInput(method: RecordMethod, typed: number): number | null {
  if (!Number.isFinite(typed) || typed < 0) return null;
  if (method === "share") return typed > 100 ? null : Math.round(typed * 100) / 10_000;
  return typed;
}
