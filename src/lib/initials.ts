// The avatar letters. Latin names get two (first and last word, "SA"); Arabic names get one,
// because joined Arabic initials read as a word and the family name often starts with «ال».
// Array.from keeps surrogate pairs whole.
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = Array.from(words[0]!)[0] ?? "";
  if (/\p{Script=Arabic}/u.test(name) || words.length === 1) return first;
  return (first + (Array.from(words.at(-1)!)[0] ?? "")).toUpperCase();
}
