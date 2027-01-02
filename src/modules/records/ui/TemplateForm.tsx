"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldHint, Label, Textarea } from "@/components/ui/input";
import { idleState, type FormState } from "@/lib/form-state";
import { useErrorText } from "./useErrorText";

/**
 * Sets a source to read the platform's template instead of a system export: fixed date and
 * result columns, and the entries the result may take, one per line. Those that count go
 * in the first box (for example «منجز»), the rest in the second («غير منجز»).
 */
export function TemplateForm({
  sourceId,
  method,
  current,
  action,
}: {
  sourceId: string;
  method: "share" | "count" | "average";
  current: { counted: string[]; others: string[] } | null;
  action: (state: FormState, form: FormData) => Promise<FormState>;
}) {
  const t = useTranslations("records.template");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleState);
  const id = useId();

  return (
    <form action={formAction} className="flex flex-col gap-4" data-testid="template-form">
      <input type="hidden" name="sourceId" value={sourceId} />
      {state.status === "error" ? <Alert tone="danger">{errorText(state.error)}</Alert> : null}
      {state.status === "done" ? (
        <p role="status" className="text-success text-sm">
          {t("saved")}
        </p>
      ) : null}
      {method === "average" ? (
        <p className="text-muted-foreground text-sm">{t("averageHint")}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor={`${id}-counted`}>{t(`counted.${method}`)}</Label>
            <Textarea
              id={`${id}-counted`}
              name="counted"
              rows={3}
              required
              defaultValue={current?.counted.join("\n")}
              aria-describedby={`${id}-lines-hint`}
            />
          </Field>
          <Field>
            <Label htmlFor={`${id}-others`}>{t("others")}</Label>
            <Textarea
              id={`${id}-others`}
              name="others"
              rows={3}
              required={method === "share"}
              defaultValue={current?.others.join("\n")}
              aria-describedby={`${id}-lines-hint`}
            />
          </Field>
          <FieldHint id={`${id}-lines-hint`} className="sm:col-span-2">
            {t("linesHint")}
          </FieldHint>
        </div>
      )}
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          {t("use")}
        </Button>
      </div>
    </form>
  );
}
