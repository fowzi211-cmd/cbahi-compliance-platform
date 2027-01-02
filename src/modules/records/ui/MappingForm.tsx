"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldHint, Input, Label, Select } from "@/components/ui/input";
import { idleState, type FormState } from "@/lib/form-state";
import type { SampleState } from "./state";
import { useErrorText } from "./useErrorText";

type Mapping = { valueColumn: string; dateColumn: string | null; matchValues: string[] };

/**
 * Maps a source's columns in two steps: read a sample export (nothing is stored), then
 * choose the column the figure comes from, the date column, and which entries count.
 */
export function MappingForm({
  sourceId,
  method,
  current,
  readAction,
  saveAction,
}: {
  sourceId: string;
  method: "share" | "count" | "average";
  current: Mapping | null;
  readAction: (state: SampleState, form: FormData) => Promise<SampleState>;
  saveAction: (state: FormState, form: FormData) => Promise<FormState>;
}) {
  const t = useTranslations("records.mapping");
  const errorText = useErrorText();
  const id = useId();
  const [sample, readFormAction, reading] = useActionState(readAction, idleState as SampleState);
  const [saved, saveFormAction, saving] = useActionState(saveAction, idleState);
  const [, startTransition] = useTransition();
  const columns = sample.status === "columns" ? sample : null;
  const pick = (wanted: string | null | undefined) =>
    wanted && columns?.headers.find((h) => h.trim().toLowerCase() === wanted.trim().toLowerCase());
  const [valueColumn, setValueColumn] = useState("");
  const chosenValue = valueColumn || pick(current?.valueColumn) || columns?.headers[0] || "";
  const values = columns?.values[chosenValue] ?? [];
  const wasChosen = (value: string) =>
    (current?.matchValues ?? []).some((v) => v.trim().toLowerCase() === value.trim().toLowerCase());

  return (
    <div className="flex flex-col gap-4">
      <form
        // Submitted by hand so a refused file stays chosen for the retry.
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(() => readFormAction(data));
        }}
        className="flex flex-wrap items-end gap-3"
        data-testid="mapping-sample"
      >
        <input type="hidden" name="sourceId" value={sourceId} />
        <Field className="min-w-0 flex-1">
          <Label htmlFor={`${id}-sample`}>{t("sample")}</Label>
          <Input
            id={`${id}-sample`}
            name="file"
            type="file"
            required
            accept=".xlsx,.csv"
            className="py-2"
            aria-describedby={`${id}-sample-hint`}
          />
          <FieldHint id={`${id}-sample-hint`}>{t("sampleHint")}</FieldHint>
        </Field>
        <Button type="submit" variant="outline" disabled={reading}>
          {t("read")}
        </Button>
      </form>
      {sample.status === "error" ? <Alert tone="danger">{errorText(sample.error)}</Alert> : null}

      {columns && (
        <form action={saveFormAction} className="flex flex-col gap-4" data-testid="mapping-form">
          <input type="hidden" name="sourceId" value={sourceId} />
          {columns.headers.map((h) => (
            <input key={h} type="hidden" name="headers" value={h} />
          ))}
          <p className="text-muted-foreground text-sm">
            {t("found", { columns: columns.headers.length, rows: columns.rows })}
          </p>
          {saved.status === "error" ? <Alert tone="danger">{errorText(saved.error)}</Alert> : null}
          {saved.status === "done" ? (
            <p role="status" className="text-success text-sm">
              {t("saved")}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <Label htmlFor={`${id}-value`}>{t(`valueColumn.${method}`)}</Label>
              <Select
                id={`${id}-value`}
                name="valueColumn"
                required
                value={chosenValue}
                onChange={(event) => setValueColumn(event.target.value)}
              >
                {columns.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </Select>
            </Field>
            <Field>
              <Label htmlFor={`${id}-date`}>{t("dateColumn")}</Label>
              <Select
                id={`${id}-date`}
                name="dateColumn"
                defaultValue={pick(current?.dateColumn) || ""}
                aria-describedby={`${id}-date-hint`}
              >
                <option value="">{t("noDateColumn")}</option>
                {columns.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </Select>
              <FieldHint id={`${id}-date-hint`}>{t("dateHint")}</FieldHint>
            </Field>
          </div>
          {method !== "average" && (
            <fieldset className="flex flex-col gap-2" key={chosenValue}>
              <legend className="mb-1 text-sm font-medium">{t(`matchLegend.${method}`)}</legend>
              {/* Every entry seen, counted or not: the template's drop-down lists them. */}
              {values.map((value) => (
                <input key={value} type="hidden" name="valueOptions" value={value} />
              ))}
              {values.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t("noValues")}</p>
              ) : (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {values.map((value) => (
                    <label key={value} className="flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="matchValues"
                        value={value}
                        defaultChecked={wasChosen(value)}
                        className="size-4"
                      />
                      <bdi>{value}</bdi>
                    </label>
                  ))}
                </div>
              )}
              <FieldHint>{t(`matchHint.${method}`)}</FieldHint>
            </fieldset>
          )}
          <div>
            <Button type="submit" disabled={saving}>
              {t("save")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
