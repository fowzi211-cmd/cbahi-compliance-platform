"use client";

import { useTranslations } from "next-intl";

/** The message for a form error; file and patient-data errors keep the documents wording. */
export function useErrorText() {
  const t = useTranslations("records.errors");
  const documents = useTranslations("documents.errors");
  return (code: string) => {
    const key = code as "invalid";
    if (t.has(key)) return t(key);
    return documents.has(key) ? documents(key) : t("invalid");
  };
}
