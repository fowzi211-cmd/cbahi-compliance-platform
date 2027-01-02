"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { redirect } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formErrorCode } from "@/lib/form-errors";
import type { FormState } from "@/lib/form-state";
import { requireAppContext } from "@/lib/session";
import {
  MissingColumnsError,
  archiveRecordSource,
  createRecordSource,
  enterPaperFigure,
  readSampleColumns,
  setRecordMapping,
  setRecordSourceElement,
  setTemplateMapping,
  updateRecordSource,
  uploadRecord,
  type RecordFrequency,
  type RecordInput,
  type RecordMethod,
  type TargetDirection,
} from "@/modules/records/service";
import type { SampleState, UploadState } from "@/modules/records/ui/state";

// New sources belong to the active facility from the session. For the rest the service
// checks the caller's right to the source's own facility.

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const lines = (form: FormData, name: string) =>
  text(form, name)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

async function context() {
  const locale = (await getLocale()) as Locale;
  return { locale, ctx: await requireAppContext(locale) };
}

async function fileOf(form: FormData, name = "file") {
  const file = form.get(name);
  return file instanceof File
    ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
    : { name: "", bytes: new Uint8Array() };
}

const sourceFields = (form: FormData) => ({
  nameAr: text(form, "nameAr"),
  nameEn: text(form, "nameEn"),
  departmentId: text(form, "departmentId"),
  frequency: text(form, "frequency") as RecordFrequency,
  method: text(form, "method") as RecordMethod,
  target: text(form, "target"),
  targetDirection: text(form, "targetDirection") as TargetDirection,
  input: (text(form, "input") || "file") as RecordInput,
});

const refresh = () => revalidatePath("/[locale]/records", "layout");

async function attempt(work: () => Promise<unknown>): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    return { status: "error", error: formErrorCode(error) };
  }
  refresh();
  return { status: "done" };
}

export async function createSourceAction(_: FormState, form: FormData): Promise<FormState> {
  const { locale, ctx } = await context();
  let sourceId: string;
  try {
    sourceId = await createRecordSource(ctx.access, ctx.facilityId, sourceFields(form));
  } catch (error) {
    return { status: "error", error: formErrorCode(error) };
  }
  refresh();
  return redirect({ href: `/records/${sourceId}`, locale });
}

export async function updateSourceAction(_: FormState, form: FormData): Promise<FormState> {
  const { ctx } = await context();
  return attempt(() => updateRecordSource(ctx.access, text(form, "sourceId"), sourceFields(form)));
}

export async function archiveSourceAction(_: FormState, form: FormData): Promise<FormState> {
  const { locale, ctx } = await context();
  try {
    await archiveRecordSource(ctx.access, text(form, "sourceId"));
  } catch (error) {
    return { status: "error", error: formErrorCode(error) };
  }
  refresh();
  return redirect({ href: "/records", locale });
}

export async function setSourceElementAction(_: FormState, form: FormData): Promise<FormState> {
  const { ctx } = await context();
  return attempt(() =>
    setRecordSourceElement(
      ctx.access,
      text(form, "sourceId"),
      text(form, "elementId"),
      text(form, "linked") === "true",
    ),
  );
}

export async function readSampleAction(_: SampleState, form: FormData): Promise<SampleState> {
  const { ctx } = await context();
  try {
    const sample = await readSampleColumns(ctx.access, text(form, "sourceId"), {
      file: await fileOf(form),
    });
    return { status: "columns", ...sample };
  } catch (error) {
    return { status: "error", error: formErrorCode(error) };
  }
}

export async function setMappingAction(_: FormState, form: FormData): Promise<FormState> {
  const { ctx } = await context();
  return attempt(() =>
    setRecordMapping(ctx.access, text(form, "sourceId"), {
      headers: form.getAll("headers").map(String),
      valueColumn: text(form, "valueColumn"),
      dateColumn: text(form, "dateColumn"),
      matchValues: form.getAll("matchValues").map(String),
      valueOptions: form.getAll("valueOptions").map(String),
    }),
  );
}

export async function setTemplateAction(_: FormState, form: FormData): Promise<FormState> {
  const { ctx } = await context();
  return attempt(() =>
    setTemplateMapping(ctx.access, text(form, "sourceId"), {
      // One entry per line, as typed: those that count, then the rest.
      options: [...lines(form, "counted"), ...lines(form, "others")],
      matchValues: lines(form, "counted"),
    }),
  );
}

export async function enterPaperAction(_: UploadState, form: FormData): Promise<UploadState> {
  const { ctx } = await context();
  try {
    const { measurement } = await enterPaperFigure(ctx.access, text(form, "sourceId"), {
      periodStart: text(form, "periodStart"),
      numerator: text(form, "numerator"),
      denominator: text(form, "denominator"),
      value: text(form, "value"),
      photo: await fileOf(form, "photo"),
      phiAttested: form.get("phiAttested") === "true",
    });
    refresh();
    return {
      status: "uploaded",
      valueText: measurement.valueText,
      met: measurement.met,
      rows: measurement.rowsUsed,
      skipped: 0,
    };
  } catch (error) {
    return { status: "error", error: formErrorCode(error) };
  }
}

export async function uploadRecordAction(_: UploadState, form: FormData): Promise<UploadState> {
  const { ctx } = await context();
  try {
    const { measurement } = await uploadRecord(ctx.access, text(form, "sourceId"), {
      periodStart: text(form, "periodStart"),
      file: await fileOf(form),
      phiAttested: form.get("phiAttested") === "true",
      phiConfirmed: form.get("phiConfirmed") === "true",
    });
    refresh();
    return {
      status: "uploaded",
      valueText: measurement.valueText,
      met: measurement.met,
      rows: measurement.rowsUsed,
      skipped: measurement.skipped.noDate + measurement.skipped.notNumber,
    };
  } catch (error) {
    if (error instanceof MissingColumnsError) {
      return { status: "error", error: "missingColumns", columns: error.columns };
    }
    return { status: "error", error: formErrorCode(error) };
  }
}
