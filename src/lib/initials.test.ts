import { describe, expect, it } from "vitest";
import { initials } from "./initials";

describe("initials", () => {
  it.each([
    ["Sara Ahmed", "SA"],
    ["sara al ahmed", "SA"],
    ["Sara", "S"],
    ["  Sara   Ahmed  ", "SA"],
    ["سارة الأحمد", "س"],
    ["منى", "م"],
    ["", "?"],
    ["   ", "?"],
  ])("%j → %j", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});
