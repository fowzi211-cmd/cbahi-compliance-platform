import { describe, expect, it } from "vitest";
import { maxAverage, maxPaperRows, paperFigure, templateHeaders, templateMapping } from "./paper";

describe("paperFigure", () => {
  it.each([
    ["share", { numerator: 48, denominator: 50, value: null }, 0.96, 48],
    ["share", { numerator: 0, denominator: 7, value: null }, 0, 0],
    ["share", { numerator: 2, denominator: 3, value: null }, 0.6667, 2],
    ["count", { numerator: 1, denominator: 30, value: null }, 1, 1],
    ["count", { numerator: 0, denominator: 30, value: null }, 0, 0],
    ["average", { numerator: null, denominator: 60, value: 27.56789 }, 27.5679, null],
    ["average", { numerator: 5, denominator: 60, value: 0 }, 0, null],
  ] as const)("%s %j → %s", (method, input, value, numerator) => {
    const result = paperFigure(method, input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.measurement).toMatchObject({
      value,
      numerator,
      denominator: input.denominator,
      rowsTotal: input.denominator,
      skipped: { noDate: 0, outsidePeriod: 0, notNumber: 0 },
    });
  });

  it.each([
    ["no rows checked", "share", { numerator: 0, denominator: 0, value: null }],
    ["more counted than checked", "share", { numerator: 51, denominator: 50, value: null }],
    ["a fraction of a row", "count", { numerator: 1.5, denominator: 30, value: null }],
    ["a negative count", "count", { numerator: -1, denominator: 30, value: null }],
    ["a share without its count", "share", { numerator: null, denominator: 30, value: null }],
    ["an average without its value", "average", { numerator: null, denominator: 3, value: null }],
    ["a negative average", "average", { numerator: null, denominator: 3, value: -2 }],
    [
      "an average past the limit",
      "average",
      { numerator: null, denominator: 3, value: maxAverage + 1 },
    ],
    ["too many rows", "share", { numerator: 1, denominator: maxPaperRows + 1, value: null }],
    ["not a number", "average", { numerator: null, denominator: 3, value: Number.NaN }],
  ] as const)("refuses %s", (_, method, input) => {
    expect(paperFigure(method, input)).toEqual({ ok: false, problem: "invalidFigures" });
  });
});

describe("templateMapping", () => {
  it("maps a share to the template's result and date columns", () => {
    expect(
      templateMapping("share", { options: [" منجز ", "غير  منجز", "منجز"], matchValues: ["منجز"] }),
    ).toEqual({
      ok: true,
      mapping: {
        valueColumn: templateHeaders.result,
        dateColumn: templateHeaders.date,
        matchValues: ["منجز"],
      },
      valueOptions: ["منجز", "غير منجز"],
    });
  });

  it("maps an average to the value column, with no entries", () => {
    expect(templateMapping("average", { options: ["x"], matchValues: ["x"] })).toEqual({
      ok: true,
      mapping: {
        valueColumn: templateHeaders.value,
        dateColumn: templateHeaders.date,
        matchValues: [],
      },
      valueOptions: [],
    });
  });

  it("lets a count tick every entry", () => {
    const result = templateMapping("count", { options: ["Expired"], matchValues: ["expired"] });
    expect(result.ok && result.mapping.matchValues).toEqual(["Expired"]);
  });

  it.each([
    ["no entries", "share", [], [], "optionsRequired"],
    ["only blank entries", "count", [" ", ""], [], "optionsRequired"],
    ["a share where everything counts", "share", ["Done"], ["Done"], "optionsRequired"],
    ["nothing ticked", "share", ["Done", "Not done"], [], "matchValuesRequired"],
    ["a ticked entry not listed", "count", ["OK"], ["Expired"], "unknownMatchValue"],
    [
      "more than 30 entries",
      "count",
      Array.from({ length: 31 }, (_, i) => `v${i}`),
      ["v1"],
      "optionsRequired",
    ],
  ] as const)("refuses %s", (_, method, options, matchValues, problem) => {
    expect(
      templateMapping(method, { options: [...options], matchValues: [...matchValues] }),
    ).toEqual({
      ok: false,
      problem,
    });
  });
});
