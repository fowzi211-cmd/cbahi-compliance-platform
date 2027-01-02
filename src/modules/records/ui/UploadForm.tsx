"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState, useId, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldHint, Input, Label, Select } from "@/components/ui/input";
import { idleState } from "@/lib/form-state";
import type { UploadState } from "./state";
import { useErrorText } from "./useErrorText";

/**
 * One period's export. Periods on offer have ended; the newest is chosen first. Like any
 * upload it needs the no-patient-data attestation, and asks for a confirmation when the
 * scan matches.
 */
export function UploadForm({
  sourceId,
  periods,
  action,
}: {
  sourceId: string;
  periods: { value: string; label: string }[];
  action: (state: UploadState, form: FormData) => Promise<UploadState>;
}) {
  const t = useTranslations("records.upload");
  const documents = useTranslations("documents.upload");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleState as UploadState);
  const [, startTransition] = useTransition();
  const id = useId();
  const locale = useLocale();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const phiDetected = state.status === "error" && state.error === "phiDetected";

  return (
    <form
      // Submitted by hand so a refused upload keeps the chosen file for the retry.
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="flex flex-col gap-4"
      data-testid="record-upload"
    >
      <input type="hidden" name="sourceId" value={sourceId} />
      {state.status === "error" ? (
        <Alert tone="danger">
          {"columns" in state
            ? t("missingColumns", { columns: list.format(state.columns) })
            : errorText(state.error)}
        </Alert>
      ) : null}
      {state.status === "uploaded" ? (
        <p role="status" className="text-success text-sm" data-testid="record-uploaded">
          {t("uploaded", { value: state.valueText, rows: state.rows })}{" "}
          {state.met === false ? t("belowTarget") : null}
          {state.skipped > 0 ? t("skipped", { count: state.skipped }) : null}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <Label htmlFor={`${id}-period`}>{t("period")}</Label>
          <Select id={`${id}-period`} name="periodStart" required defaultValue={periods[0]?.value}>
            {periods.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field>
          <Label htmlFor={`${id}-file`}>{t("file")}</Label>
          <Input
            id={`${id}-file`}
            name="file"
            type="file"
            required
            accept=".xlsx,.csv"
            className="py-2"
            aria-describedby={`${id}-file-hint`}
          />
          <FieldHint id={`${id}-file-hint`}>{t("fileHint")}</FieldHint>
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="phiAttested" value="true" required className="mt-1 size-4" />
        <span>{documents("attestation")}</span>
      </label>
      {phiDetected && (
        <div className="border-warning bg-warning/10 flex flex-col gap-2 rounded-md border p-3">
          <p className="text-sm">{documents("phiExplain")}</p>
          <label className="flex items-start gap-2 text-sm font-medium">
            <input
              type="checkbox"
              name="phiConfirmed"
              value="true"
              required
              className="mt-1 size-4"
            />
            <span>{documents("phiConfirm")}</span>
          </label>
        </div>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
