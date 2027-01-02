"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Label, Select } from "@/components/ui/input";
import { idleState, type FormState } from "@/lib/form-state";
import { useErrorText } from "./useErrorText";

export function LinkElementForm({
  sourceId,
  elements,
  action,
}: {
  sourceId: string;
  elements: { value: string; label: string }[];
  action: (state: FormState, form: FormData) => Promise<FormState>;
}) {
  const t = useTranslations("records.detail");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleState);
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="sourceId" value={sourceId} />
      <input type="hidden" name="linked" value="true" />
      {state.status === "error" ? (
        <Alert tone="danger" className="w-full">
          {errorText(state.error)}
        </Alert>
      ) : null}
      <Field className="min-w-0 flex-1">
        <Label htmlFor="record-element">{t("element")}</Label>
        <Select id="record-element" name="elementId" required defaultValue="">
          <option value="" disabled>
            {t("chooseElement")}
          </option>
          {elements.map((e) => (
            <option key={e.value} value={e.value}>
              {e.label}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" variant="outline" disabled={pending}>
        {t("addElement")}
      </Button>
    </form>
  );
}
