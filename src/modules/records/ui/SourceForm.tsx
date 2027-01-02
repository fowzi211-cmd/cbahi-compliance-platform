"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldHint, Input, Label, Select } from "@/components/ui/input";
import { idleState, type FormState } from "@/lib/form-state";
import { useErrorText } from "./useErrorText";

type Option = { value: string; label: string };
export type SourceFormValues = {
  nameAr: string;
  nameEn: string;
  departmentId: string;
  frequency: string;
  method: string;
  target: string;
  targetDirection: string;
  input: string;
};

/** A new record source, or the settings of an existing one (`sourceId` and `initial`). */
export function SourceForm({
  sourceId,
  initial,
  departments,
  nameLimit,
  action,
}: {
  sourceId?: string;
  initial?: SourceFormValues;
  departments: Option[];
  nameLimit: number;
  action: (state: FormState, form: FormData) => Promise<FormState>;
}) {
  const t = useTranslations("records.form");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleState);
  const [method, setMethod] = useState(initial?.method ?? "share");
  const [input, setInput] = useState(initial?.input ?? "file");
  const id = sourceId ? `source-${sourceId}` : "source-new";

  return (
    <form
      action={formAction}
      className="flex flex-col gap-4"
      data-testid={sourceId ? "source-settings" : "source-new"}
    >
      {sourceId && <input type="hidden" name="sourceId" value={sourceId} />}
      {state.status === "error" ? <Alert tone="danger">{errorText(state.error)}</Alert> : null}
      {state.status === "done" ? (
        <p role="status" className="text-success text-sm">
          {t("saved")}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <Label htmlFor={`${id}-name-ar`}>{t("nameAr")}</Label>
          <Input
            id={`${id}-name-ar`}
            name="nameAr"
            dir="rtl"
            maxLength={nameLimit}
            defaultValue={initial?.nameAr}
            aria-describedby={`${id}-name-hint`}
          />
        </Field>
        <Field>
          <Label htmlFor={`${id}-name-en`}>{t("nameEn")}</Label>
          <Input
            id={`${id}-name-en`}
            name="nameEn"
            dir="ltr"
            maxLength={nameLimit}
            defaultValue={initial?.nameEn}
            aria-describedby={`${id}-name-hint`}
          />
        </Field>
      </div>
      <FieldHint id={`${id}-name-hint`} className="-mt-2">
        {t("nameHint")}
      </FieldHint>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <Label htmlFor={`${id}-department`}>{t("department")}</Label>
          <Select
            id={`${id}-department`}
            name="departmentId"
            defaultValue={initial?.departmentId ?? ""}
            aria-describedby={`${id}-department-hint`}
          >
            <option value="">{t("wholeFacility")}</option>
            {departments.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </Select>
          <FieldHint id={`${id}-department-hint`}>{t("departmentHint")}</FieldHint>
        </Field>
        <Field>
          <Label htmlFor={`${id}-frequency`}>{t("frequency")}</Label>
          <Select
            id={`${id}-frequency`}
            name="frequency"
            required
            defaultValue={initial?.frequency ?? "monthly"}
          >
            <option value="monthly">{t("monthly")}</option>
            <option value="quarterly">{t("quarterly")}</option>
          </Select>
        </Field>
      </div>
      <Field>
        <Label htmlFor={`${id}-input`}>{t("input")}</Label>
        <Select
          id={`${id}-input`}
          name="input"
          required
          value={input}
          onChange={(event) => setInput(event.target.value)}
          aria-describedby={`${id}-input-hint`}
        >
          <option value="file">{t("inputs.file")}</option>
          <option value="paper">{t("inputs.paper")}</option>
        </Select>
        <FieldHint id={`${id}-input-hint`}>
          {t(`inputHints.${input as "file" | "paper"}`)}
        </FieldHint>
      </Field>
      <Field>
        <Label htmlFor={`${id}-method`}>{t("method")}</Label>
        <Select
          id={`${id}-method`}
          name="method"
          required
          value={method}
          onChange={(event) => setMethod(event.target.value)}
          aria-describedby={`${id}-method-hint`}
        >
          <option value="share">{t("methods.share")}</option>
          <option value="count">{t("methods.count")}</option>
          <option value="average">{t("methods.average")}</option>
        </Select>
        <FieldHint id={`${id}-method-hint`}>
          {t(`methodHints.${method as "share" | "count" | "average"}`)}
        </FieldHint>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <Label htmlFor={`${id}-direction`}>{t("targetDirection")}</Label>
          <Select
            id={`${id}-direction`}
            name="targetDirection"
            defaultValue={initial?.targetDirection ?? "atLeast"}
          >
            <option value="atLeast">{t("atLeast")}</option>
            <option value="atMost">{t("atMost")}</option>
          </Select>
        </Field>
        <Field>
          <Label htmlFor={`${id}-target`}>
            {method === "share" ? t("targetPercent") : t("target")}
          </Label>
          <Input
            id={`${id}-target`}
            name="target"
            type="number"
            inputMode="decimal"
            min={0}
            max={method === "share" ? 100 : undefined}
            step="any"
            dir="ltr"
            defaultValue={initial?.target}
            aria-describedby={`${id}-target-hint`}
          />
          <FieldHint id={`${id}-target-hint`}>{t("targetHint")}</FieldHint>
        </Field>
      </div>
      <div>
        <Button type="submit" disabled={pending}>
          {sourceId ? t("save") : t("create")}
        </Button>
      </div>
    </form>
  );
}
