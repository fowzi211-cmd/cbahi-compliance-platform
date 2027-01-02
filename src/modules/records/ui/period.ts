import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { formatMonth } from "@/lib/dates";

/** A period as people name it: "November 2026", or "October – December 2026" for a quarter. */
export async function periodLabel(locale: Locale, start: string, end: string) {
  const first = formatMonth(new Date(`${start}T12:00:00Z`), locale);
  if (start.slice(0, 7) === end.slice(0, 7)) return first;
  const t = await getTranslations({ locale, namespace: "records" });
  return t("periodRange", { start: first, end: formatMonth(new Date(`${end}T12:00:00Z`), locale) });
}
