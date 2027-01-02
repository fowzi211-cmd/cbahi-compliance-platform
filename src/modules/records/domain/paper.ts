// Record sources for departments without a system (ARCHITECTURE §4, record sources). A
// paper log stays on paper: once a period the department head sums the page up in two
// figures, optionally with a photo of the signed page. A department that prefers a
// spreadsheet fills the platform's own template, whose columns are fixed, so it needs no
// column mapping. Pure rules: no I/O.

import { normalizeKey, recordLimits, type Measurement, type RecordMapping } from "./measure";
import type { RecordMethod } from "./measure";

export const recordInputs = ["file", "paper"] as const;
export type RecordInput = (typeof recordInputs)[number];

export const recordEntries = ["file", "photo", "manual"] as const;
export type RecordEntry = (typeof recordEntries)[number];

// The most rows a paper log summarises in one period: a daily check in every unit of a
// medium facility stays far below it, and a typo of several extra digits does not.
export const maxPaperRows = 100_000;
// numeric(14,4) holds up to 10^10; an average typed above this is a typo.
export const maxAverage = 1_000_000;

export type PaperFigures = {
  /** share and count: the rows that count (done, compliant, expired…). */
  numerator: number | null;
  /** The rows the period's figure is over: checks made, readings taken. */
  denominator: number;
  /** average only: the mean reading. */
  value: number | null;
};

export type PaperProblem = "invalidFigures";

/**
 * The figure two numbers give, with the same meaning as a figure read from a file: a share
 * is counted ÷ checked, a count is the rows that count (out of those checked), an average
 * is the mean reading over a number of readings. Nothing is rounded but the value.
 */
export function paperFigure(
  method: RecordMethod,
  input: PaperFigures,
): { ok: true; measurement: Measurement } | { ok: false; problem: PaperProblem } {
  const fail = { ok: false as const, problem: "invalidFigures" as const };
  const whole = (n: number | null): n is number =>
    n !== null && Number.isInteger(n) && n >= 0 && n <= maxPaperRows;
  if (!whole(input.denominator) || input.denominator < 1) return fail;
  let value: number;
  let numerator: number | null;
  if (method === "average") {
    if (input.value === null || !Number.isFinite(input.value)) return fail;
    if (input.value < 0 || input.value > maxAverage) return fail;
    value = input.value;
    numerator = null;
  } else {
    if (!whole(input.numerator) || input.numerator > input.denominator) return fail;
    numerator = input.numerator;
    value = method === "share" ? numerator / input.denominator : numerator;
  }
  return {
    ok: true,
    measurement: {
      value: Math.round(value * 10_000) / 10_000,
      numerator,
      denominator: input.denominator,
      rowsTotal: input.denominator,
      rowsUsed: input.denominator,
      skipped: { noDate: 0, outsidePeriod: 0, notNumber: 0 },
      skippedLines: [],
    },
  };
}

/**
 * The template's fixed headers, in both languages in one cell so a file filled in either
 * language reads the same. A note column is offered for the department's own remarks; the
 * figure ignores it.
 */
export const templateHeaders = {
  date: "التاريخ / Date",
  result: "النتيجة / Result",
  value: "القيمة / Value",
  note: "ملاحظة / Note",
} as const;

export type TemplateProblem = "optionsRequired" | "matchValuesRequired" | "unknownMatchValue";

/**
 * The mapping the template implies. For a share or a count the quality team lists every
 * entry the result may take (the drop-down) and ticks those that count: a share needs at
 * least one that counts and one that does not, or it could only ever read 0% or 100%.
 * An average reads numbers, so it takes no entries.
 */
export function templateMapping(
  method: RecordMethod,
  input: { options: string[]; matchValues: string[] },
):
  | { ok: true; mapping: RecordMapping; valueOptions: string[] }
  | { ok: false; problem: TemplateProblem } {
  if (method === "average") {
    return {
      ok: true,
      mapping: {
        valueColumn: templateHeaders.value,
        dateColumn: templateHeaders.date,
        matchValues: [],
      },
      valueOptions: [],
    };
  }
  const options: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.options) {
    const option = raw.trim().replace(/\s+/g, " ");
    if (option === "" || option.length > recordLimits.matchValue) continue;
    if (seen.has(normalizeKey(option))) continue;
    seen.add(normalizeKey(option));
    options.push(option);
  }
  if (options.length === 0 || options.length > recordLimits.distinctValues) {
    return { ok: false, problem: "optionsRequired" };
  }
  const counted = [...new Set(input.matchValues.map(normalizeKey))];
  if (counted.some((c) => !seen.has(c))) return { ok: false, problem: "unknownMatchValue" };
  if (counted.length === 0) return { ok: false, problem: "matchValuesRequired" };
  if (method === "share" && counted.length === options.length) {
    return { ok: false, problem: "optionsRequired" };
  }
  return {
    ok: true,
    mapping: {
      valueColumn: templateHeaders.result,
      dateColumn: templateHeaders.date,
      matchValues: options.filter((o) => counted.includes(normalizeKey(o))),
    },
    valueOptions: options,
  };
}
