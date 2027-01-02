"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldHint, Input, Label, Select } from "@/components/ui/input";
import { idleState } from "@/lib/form-state";
import type { UploadState } from "./state";
import { useErrorText } from "./useErrorText";

/**
 * One period of a paper log: the two figures counted from the page and, if the department
 * head has it to hand, a photo of the signed page. The photo needs the no-patient-data
 * statement; the figures alone do not, since they are counts.
 */
export function PaperForm({
  sourceId,
  method,
  periods,
  action,
}: {
  sourceId: string;
  method: "share" | "count" | "average";
  periods: { value: string; label: string }[];
  action: (state: UploadState, form: FormData) => Promise<UploadState>;
}) {
  const t = useTranslations("records.paper");
  const upload = useTranslations("records.upload");
  const documents = useTranslations("documents.upload");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleState as UploadState);
  const [, startTransition] = useTransition();
  const [hasPhoto, setHasPhoto] = useState(false);
  const id = useId();

  return (
    <form
      // Submitted by hand so a refused entry keeps the chosen photo for the retry.
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="flex flex-col gap-4"
      data-testid="record-paper"
    >
      <input type="hidden" name="sourceId" value={sourceId} />
      {state.status === "error" ? <Alert tone="danger">{errorText(state.error)}</Alert> : null}
      {state.status === "uploaded" ? (
        <p role="status" className="text-success text-sm" data-testid="record-uploaded">
          {t("saved", { value: state.valueText })}{" "}
          {state.met === false ? upload("belowTarget") : null}
        </p>
      ) : null}
      <Field>
        <Label htmlFor={`${id}-period`}>{upload("period")}</Label>
        <Select id={`${id}-period`} name="periodStart" required defaultValue={periods[0]?.value}>
          {periods.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {method === "average" ? (
          <Field>
            <Label htmlFor={`${id}-value`}>{t("average")}</Label>
            <Input
              id={`${id}-value`}
              name="value"
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              dir="ltr"
              required
            />
          </Field>
        ) : (
          <Field>
            <Label htmlFor={`${id}-numerator`}>{t(`numerator.${method}`)}</Label>
            <Input
              id={`${id}-numerator`}
              name="numerator"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              dir="ltr"
              required
            />
          </Field>
        )}
        <Field>
          <Label htmlFor={`${id}-denominator`}>{t(`denominator.${method}`)}</Label>
          <Input
            id={`${id}-denominator`}
            name="denominator"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            dir="ltr"
            required
          />
        </Field>
      </div>
      <Field>
        <Label htmlFor={`${id}-photo`}>{t("photo")}</Label>
        <Input
          id={`${id}-photo`}
          name="photo"
          type="file"
          accept="image/png,image/jpeg"
          capture="environment"
          className="py-2"
          aria-describedby={`${id}-photo-hint`}
          onChange={(event) => setHasPhoto((event.target.files?.length ?? 0) > 0)}
        />
        <FieldHint id={`${id}-photo-hint`}>{t("photoHint")}</FieldHint>
      </Field>
      {hasPhoto && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="phiAttested" value="true" required className="mt-1 size-4" />
          <span>{documents("attestation")}</span>
        </label>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
