import { createHash } from "node:crypto";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { withTenant, type Tx } from "@/lib/db";
import { toRiyadhDay } from "@/lib/dates";
import { DomainError, ForbiddenError } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { deleteObject, putObject, signedDownloadUrl, storageKey } from "@/lib/storage";
import { recordAudit } from "@/modules/audit/service";
import {
  detectFileKind,
  documentContentTypes,
  PhiDetectedError,
  scanForPhi,
  type PhiHit,
} from "@/modules/documents/service";
import { notify } from "@/modules/notifications/service";
import { getFacilityElement, listFacilityElements } from "@/modules/standards/service";
import {
  allowed,
  getFacility,
  listDepartments,
  listRoleHolders,
  type AccessContext,
} from "@/modules/tenancy/service";
import {
  distinctValues,
  figureText,
  mappingProblem,
  measure,
  meetsTarget,
  missingColumns,
  overduePeriod,
  patientColumns,
  periodAt,
  periodProblem,
  recordFrequencies,
  recordLimits,
  recordMethods,
  targetDirections,
  targetFromInput,
  type Measurement,
  type RecordMethod,
  type Target,
  type TargetDirection,
} from "./domain/measure";
import {
  paperFigure,
  recordInputs,
  templateMapping,
  type RecordEntry,
  type RecordInput,
} from "./domain/paper";
import {
  maxRecordFileBytes,
  readRecordTable,
  recordContentTypes,
  tableText,
  type ReadProblem,
} from "./read-table";
import { buildRecordTemplate, type TemplateText } from "./template-file";
import * as repo from "./repo";

export {
  endedPeriods,
  recordFrequencies,
  recordLimits,
  recordMethods,
  targetDirections,
  figureText,
} from "./domain/measure";
export type { RecordFrequency, RecordMethod, TargetDirection } from "./domain/measure";
export { recordInputs, templateHeaders } from "./domain/paper";
export type { RecordEntry, RecordInput } from "./domain/paper";
export type { TemplateText } from "./template-file";
export { maxRecordFileBytes } from "./read-table";

export type RecordError =
  | ReadProblem
  | "notFound"
  | "nameRequired"
  | "unknownDepartment"
  | "unknownElement"
  | "invalidTarget"
  | "notMapped"
  | "unknownColumn"
  | "matchValuesRequired"
  | "patientColumns"
  | "missingColumns"
  | "noRows"
  | "invalidPeriod"
  | "periodNotEnded"
  | "phiAttestationRequired"
  | "wrongInput"
  | "invalidFigures"
  | "optionsRequired"
  | "unknownMatchValue";

// Calendar days travel as "YYYY-MM-DD" and are stored in DATE columns (midnight UTC).
const toDay = (value: Date) => value.toISOString().slice(0, 10);
const fromDay = (value: string) => new Date(`${value}T00:00:00Z`);

const toDirection = (db: "at_least" | "at_most"): TargetDirection =>
  db === "at_least" ? "atLeast" : "atMost";
const toDbDirection = (direction: TargetDirection) =>
  direction === "atLeast" ? ("at_least" as const) : ("at_most" as const);

function targetOf(row: {
  target: { toNumber(): number } | null;
  targetDirection: "at_least" | "at_most" | null;
}): Target | null {
  return row.target !== null && row.targetDirection
    ? { value: row.target.toNumber(), direction: toDirection(row.targetDirection) }
    : null;
}

type SourceRow = NonNullable<Awaited<ReturnType<typeof repo.findSource>>>;
type UploadRow = Awaited<ReturnType<typeof repo.listUploads>>[number];

const scopeOf = (source: { facilityId: string; departmentId: string | null }) => ({
  facilityId: source.facilityId,
  departmentId: source.departmentId,
});
// Sources are set up by the quality team for the whole facility, whichever department
// keeps the log.
const canManage = (ctx: AccessContext, facilityId: string) =>
  allowed(ctx, "record.manage", { facilityId, departmentId: null });
// Reading follows the dashboards: a department's logs are its own business and the
// quality team's; facility-wide logs are for whoever sees the facility's figures.
const canRead = (ctx: AccessContext, source: { facilityId: string; departmentId: string | null }) =>
  allowed(ctx, "dashboard.view", scopeOf(source)) ||
  allowed(ctx, "record.upload", scopeOf(source)) ||
  canManage(ctx, source.facilityId);

function uploadView(upload: UploadRow) {
  const value = upload.value.toNumber();
  const target = targetOf(upload);
  return {
    id: upload.id,
    periodStart: toDay(upload.periodStart),
    periodEnd: toDay(upload.periodEnd),
    method: upload.method as RecordMethod,
    value,
    valueText: figureText(upload.method, value),
    numerator: upload.numerator,
    denominator: upload.denominator,
    rowsTotal: upload.rowsTotal,
    skipped: upload.skipped as Record<"noDate" | "outsidePeriod" | "notNumber", number>,
    target,
    targetText: target ? figureText(upload.method, target.value) : null,
    met: meetsTarget(value, target),
    entry: upload.entry as RecordEntry,
    fileName: upload.fileName,
    phiOverride: upload.phiOverride,
    uploadedBy: upload.uploadedBy,
    uploadedAt: upload.uploadedAt,
  };
}
export type RecordUploadView = ReturnType<typeof uploadView>;

/** The newest upload of each period, newest period first: each period's figure. */
function latestPerPeriod(uploads: UploadRow[]) {
  const seen = new Set<string>();
  return uploads.filter((u) => {
    const key = `${u.sourceId}:${toDay(u.periodStart)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sourceView(ctx: AccessContext, source: SourceRow, uploads: UploadRow[], today: string) {
  const mine = uploads.filter((u) => u.sourceId === source.id);
  const periods = latestPerPeriod(mine);
  const target = targetOf(source);
  return {
    id: source.id,
    facilityId: source.facilityId,
    departmentId: source.departmentId,
    department: source.department,
    nameAr: source.nameAr,
    nameEn: source.nameEn,
    frequency: source.frequency,
    method: source.method as RecordMethod,
    input: source.input as RecordInput,
    target,
    targetText: target ? figureText(source.method, target.value) : null,
    valueOptions: source.valueOptions,
    mapping: source.valueColumn
      ? {
          valueColumn: source.valueColumn,
          dateColumn: source.dateColumn,
          matchValues: source.matchValues,
        }
      : null,
    elements: source.elements.map((e) => e.element),
    latest: periods[0] ? uploadView(periods[0]) : null,
    overdue:
      source.valueColumn || source.input === "paper"
        ? overduePeriod(
            {
              frequency: source.frequency,
              createdOn: toRiyadhDay(source.createdAt),
              uploadedStarts: periods.map((u) => toDay(u.periodStart)),
            },
            today,
          )
        : null,
    canManage: canManage(ctx, source.facilityId),
    canUpload: allowed(ctx, "record.upload", scopeOf(source)),
  };
}

// --- Reading --------------------------------------------------------------------------------

/**
 * The record sources screen: each active source the caller may see, with its latest figure
 * and whether a period's file is overdue.
 */
export async function listRecordSources(ctx: AccessContext, facilityId: string, now = new Date()) {
  if (!(await getFacility(ctx, facilityId))) return { sources: [], canManage: false };
  const { sources, uploads } = await withTenant(ctx, async (tx) => {
    const sources = (await repo.listSources(tx, ctx.tenantId, facilityId)).filter((s) =>
      canRead(ctx, s),
    );
    const uploads = await repo.listUploads(
      tx,
      ctx.tenantId,
      sources.map((s) => s.id),
    );
    return { sources, uploads };
  });
  const today = toRiyadhDay(now);
  return {
    canManage: canManage(ctx, facilityId),
    sources: sources.map((s) => sourceView(ctx, s, uploads, today)),
  };
}
export type RecordSourceSummary = Awaited<ReturnType<typeof listRecordSources>>["sources"][number];

async function loadSource(ctx: AccessContext, sourceId: string) {
  if (!z.uuid().safeParse(sourceId).success) throw new DomainError<RecordError>("notFound");
  const source = await withTenant(ctx, (tx) => repo.findSource(tx, ctx.tenantId, sourceId));
  if (!source || source.archivedAt || !canRead(ctx, source)) {
    throw new DomainError<RecordError>("notFound");
  }
  return source;
}

/** One source with every upload (corrections included) and the elements it serves. */
export async function getRecordSource(ctx: AccessContext, sourceId: string, now = new Date()) {
  const source = await loadSource(ctx, sourceId).catch((error: unknown) => {
    if (error instanceof DomainError) return null;
    throw error;
  });
  if (!source) return null;
  const uploads = await withTenant(ctx, (tx) => repo.listUploads(tx, ctx.tenantId, [source.id]));
  const current = new Set(latestPerPeriod(uploads).map((u) => u.id));
  return {
    ...sourceView(ctx, source, uploads, toRiyadhDay(now)),
    uploads: uploads.map((u) => ({ ...uploadView(u), current: current.has(u.id) })),
  };
}
export type RecordSourceDetail = NonNullable<Awaited<ReturnType<typeof getRecordSource>>>;

/** What a manager picks from when setting up sources: departments and elements. */
export async function getRecordSourceOptions(ctx: AccessContext, facilityId: string) {
  if (!canManage(ctx, facilityId) || !(await getFacility(ctx, facilityId))) return null;
  const [departments, elements] = await Promise.all([
    listDepartments(ctx, facilityId),
    listFacilityElements(ctx, facilityId),
  ]);
  return {
    departments: departments.map((d) => ({ id: d.id, nameAr: d.nameAr, nameEn: d.nameEn })),
    elements,
  };
}
export type RecordSourceOptions = NonNullable<Awaited<ReturnType<typeof getRecordSourceOptions>>>;

/** A five-minute link to an uploaded file, for whoever may read its source. */
export async function getUploadDownloadUrl(ctx: AccessContext, uploadId: string) {
  if (!z.uuid().safeParse(uploadId).success) return null;
  const upload = await withTenant(ctx, (tx) => repo.findUpload(tx, ctx.tenantId, uploadId));
  if (!upload || !canRead(ctx, upload.source)) return null;
  if (!upload.storageKey || !upload.fileName || !upload.contentType) return null;
  await consumeRateLimit("download", ctx.userId);
  return signedDownloadUrl(upload.storageKey, upload.fileName, upload.contentType);
}

// --- Sources --------------------------------------------------------------------------------

const optionalName = z
  .string()
  .trim()
  .max(recordLimits.name)
  .nullish()
  .transform((value) => value || null);

const sourceInput = z.object({
  nameAr: optionalName,
  nameEn: optionalName,
  departmentId: z
    .union([z.uuid(), z.literal("")])
    .nullish()
    .transform((value) => value || null),
  frequency: z.enum(recordFrequencies),
  method: z.enum(recordMethods),
  // As typed: a percentage for a share, a number otherwise. Empty for no target.
  target: z
    .union([z.literal(""), z.coerce.number()])
    .nullish()
    .transform((value) => (value === "" || value === null || value === undefined ? null : value)),
  targetDirection: z.enum(targetDirections).default("atLeast"),
  input: z.enum(recordInputs).default("file"),
});
export type RecordSourceInput = z.input<typeof sourceInput>;

async function parseSource(ctx: AccessContext, facilityId: string, input: RecordSourceInput) {
  const data = sourceInput.parse(input);
  if (!data.nameAr && !data.nameEn) throw new DomainError<RecordError>("nameRequired");
  if (
    data.departmentId &&
    !(await listDepartments(ctx, facilityId)).some((d) => d.id === data.departmentId)
  ) {
    throw new DomainError<RecordError>("unknownDepartment");
  }
  let target: number | null = null;
  if (data.target !== null) {
    target = targetFromInput(data.method, data.target);
    if (target === null) throw new DomainError<RecordError>("invalidTarget");
  }
  return {
    nameAr: data.nameAr,
    nameEn: data.nameEn,
    departmentId: data.departmentId,
    frequency: data.frequency,
    method: data.method,
    target,
    targetDirection: target === null ? null : toDbDirection(data.targetDirection),
    input: data.input,
  };
}

/** A log the facility keeps, how often it is reported, how it is measured and its target. */
export async function createRecordSource(
  ctx: AccessContext,
  facilityId: string,
  input: RecordSourceInput,
  now = new Date(),
) {
  if (!canManage(ctx, facilityId)) throw new ForbiddenError("record.manage");
  if (!(await getFacility(ctx, facilityId))) throw new ForbiddenError("record.manage");
  const data = await parseSource(ctx, facilityId, input);
  return withTenant(ctx, async (tx) => {
    const { id } = await repo.insertSource(tx, ctx.tenantId, {
      facilityId,
      ...data,
      createdBy: ctx.userId,
      createdAt: now,
    });
    await recordAudit(tx, ctx, {
      action: "create",
      entity: "record_source",
      entityId: id,
      after: data,
    });
    return id;
  });
}

/**
 * Changes a source. Figures already uploaded keep the method and target they were
 * measured with; only later uploads use the new ones.
 */
export async function updateRecordSource(
  ctx: AccessContext,
  sourceId: string,
  input: RecordSourceInput,
) {
  const source = await loadSource(ctx, sourceId);
  if (!canManage(ctx, source.facilityId)) throw new ForbiddenError("record.manage");
  const data = await parseSource(ctx, source.facilityId, input);
  await withTenant(ctx, async (tx) => {
    await repo.updateSource(tx, ctx.tenantId, source.id, data);
    await recordAudit(tx, ctx, {
      action: "update",
      entity: "record_source",
      entityId: source.id,
      before: {
        nameAr: source.nameAr,
        nameEn: source.nameEn,
        departmentId: source.departmentId,
        frequency: source.frequency,
        method: source.method,
        target: source.target?.toNumber() ?? null,
        targetDirection: source.targetDirection,
        input: source.input,
      },
      after: data,
    });
  });
}

/** Stops a source. Its uploads stay on record, and scores that cited them keep them. */
export async function archiveRecordSource(ctx: AccessContext, sourceId: string, now = new Date()) {
  const source = await loadSource(ctx, sourceId);
  if (!canManage(ctx, source.facilityId)) throw new ForbiddenError("record.manage");
  await withTenant(ctx, async (tx) => {
    await repo.archiveSource(tx, ctx.tenantId, source.id, now);
    await recordAudit(tx, ctx, {
      action: "archive",
      entity: "record_source",
      entityId: source.id,
      before: { archivedAt: null },
      after: { archivedAt: now.toISOString() },
    });
  });
}

/** Records that the source's figure is evidence for an element (or no longer is). */
export async function setRecordSourceElement(
  ctx: AccessContext,
  sourceId: string,
  elementId: string,
  linked: boolean,
) {
  const source = await loadSource(ctx, sourceId);
  if (!canManage(ctx, source.facilityId)) throw new ForbiddenError("record.manage");
  const element = await getFacilityElement(ctx, source.facilityId, elementId);
  if (!element) throw new DomainError<RecordError>("unknownElement");
  await withTenant(ctx, async (tx) => {
    if (linked) {
      await repo.linkElement(tx, ctx.tenantId, {
        sourceId: source.id,
        elementId: element.id,
        createdBy: ctx.userId,
      });
    } else if ((await repo.unlinkElement(tx, ctx.tenantId, source.id, element.id)).count === 0) {
      return;
    }
    await recordAudit(tx, ctx, {
      action: linked ? "link" : "unlink",
      entity: "record_source_element",
      entityId: source.id,
      after: { element: element.code },
    });
  });
}

// --- Columns --------------------------------------------------------------------------------

const fileInput = z.object({
  name: z.string().trim().min(1).max(255),
  bytes: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
});

async function readFile(file: z.output<typeof fileInput>) {
  const result = await readRecordTable(file);
  if (!result.ok) throw new DomainError<RecordError>(result.problem);
  const patient = patientColumns(result.table.headers);
  if (patient.length > 0) throw new DomainError<RecordError>("patientColumns");
  return result;
}

/**
 * Reads a sample export to offer its columns for mapping: the headers and, for each, its
 * most frequent entries. Nothing is stored; the file is read and dropped.
 */
export async function readSampleColumns(
  ctx: AccessContext,
  sourceId: string,
  input: { file: { name: string; bytes: Uint8Array } },
) {
  const source = await loadSource(ctx, sourceId);
  if (!canManage(ctx, source.facilityId)) throw new ForbiddenError("record.manage");
  const { table } = await readFile(fileInput.parse(input.file));
  const headers = [...new Set(table.headers.filter((h) => h !== ""))];
  return {
    headers,
    values: Object.fromEntries(
      headers.map((h) => [h, distinctValues(table, h, recordLimits.distinctValues)]),
    ) as Record<string, string[]>,
    rows: table.rows.length,
  };
}
export type SampleColumns = Awaited<ReturnType<typeof readSampleColumns>>;

const mappingInput = z.object({
  headers: z.array(z.string().max(255)).max(recordLimits.columns),
  valueColumn: z.string().trim().min(1).max(255),
  dateColumn: z
    .string()
    .trim()
    .max(255)
    .nullish()
    .transform((value) => value || null),
  matchValues: z
    .array(z.string().trim().min(1).max(recordLimits.matchValue))
    .max(recordLimits.matchValues)
    .default([]),
  // Every entry the sample showed in the value column, for the template's drop-down.
  valueOptions: z
    .array(z.string().trim().min(1).max(recordLimits.matchValue))
    .max(recordLimits.distinctValues)
    .default([]),
});
export type RecordMappingInput = z.input<typeof mappingInput>;

/** Saves a mapping and the template's entries, once they are known to hold no patient data. */
async function saveMapping(
  ctx: AccessContext,
  source: SourceRow,
  mapping: { valueColumn: string; dateColumn: string | null; matchValues: string[] },
  valueOptions: string[],
  how: "sample" | "template",
) {
  // These entries are stored, unlike the sample they came from, so they are scanned too.
  const hits = scanForPhi([...valueOptions, ...mapping.matchValues].join("\n"));
  if (hits.length > 0) throw new PhiDetectedError(hits);
  await withTenant(ctx, async (tx) => {
    await repo.setMapping(tx, ctx.tenantId, source.id, { ...mapping, valueOptions });
    await recordAudit(tx, ctx, {
      action: "update",
      entity: "record_source",
      entityId: source.id,
      before: {
        valueColumn: source.valueColumn,
        dateColumn: source.dateColumn,
        matchValues: source.matchValues,
        valueOptions: source.valueOptions,
      },
      after: { ...mapping, valueOptions, how },
    });
  });
}

/**
 * Saves which columns the figure is read from, named by their headers in the sample. Each
 * later upload is checked against them, so a renamed column stops the upload rather than
 * producing a wrong figure.
 */
export async function setRecordMapping(
  ctx: AccessContext,
  sourceId: string,
  input: RecordMappingInput,
) {
  const data = mappingInput.parse(input);
  const source = await loadSource(ctx, sourceId);
  if (!canManage(ctx, source.facilityId)) throw new ForbiddenError("record.manage");
  if (source.input !== "file") throw new DomainError<RecordError>("wrongInput");
  const mapping = {
    valueColumn: data.valueColumn,
    dateColumn: data.dateColumn,
    matchValues: [...new Set(data.matchValues)],
  };
  if (missingColumns({ headers: data.headers }, mapping).length > 0) {
    throw new DomainError<RecordError>("unknownColumn");
  }
  if (mapping.dateColumn && mapping.dateColumn === mapping.valueColumn) {
    throw new DomainError<RecordError>("unknownColumn");
  }
  if (mappingProblem(source.method, mapping)) {
    throw new DomainError<RecordError>("matchValuesRequired");
  }
  const valueOptions =
    source.method === "average" ? [] : [...new Set([...data.valueOptions, ...mapping.matchValues])];
  await saveMapping(
    ctx,
    source,
    mapping,
    valueOptions.slice(0, recordLimits.distinctValues),
    "sample",
  );
}

const templateInput = z.object({
  options: z.array(z.string().max(recordLimits.matchValue)).max(recordLimits.distinctValues * 2),
  matchValues: z.array(z.string().max(recordLimits.matchValue)).max(recordLimits.distinctValues),
});
export type RecordTemplateInput = z.input<typeof templateInput>;

/**
 * Sets the source to read the platform's template: fixed date and result columns and the
 * entries the result may take. For a department with no system, or whose system cannot
 * export, this replaces mapping a sample file.
 */
export async function setTemplateMapping(
  ctx: AccessContext,
  sourceId: string,
  input: RecordTemplateInput,
) {
  const data = templateInput.parse(input);
  const source = await loadSource(ctx, sourceId);
  if (!canManage(ctx, source.facilityId)) throw new ForbiddenError("record.manage");
  if (source.input !== "file") throw new DomainError<RecordError>("wrongInput");
  const result = templateMapping(source.method, data);
  if (!result.ok) throw new DomainError<RecordError>(result.problem);
  await saveMapping(ctx, source, result.mapping, result.valueOptions, "template");
}

/**
 * The source's template workbook: its mapped columns with a drop-down and date checks, for
 * the department to fill instead of (or copied from) the paper log.
 */
export async function getRecordTemplate(
  ctx: AccessContext,
  sourceId: string,
  text: (source: { nameAr: string | null; nameEn: string | null }) => TemplateText,
) {
  const source = await loadSource(ctx, sourceId);
  if (!canManage(ctx, source.facilityId) && !allowed(ctx, "record.upload", scopeOf(source))) {
    throw new ForbiddenError("record.upload");
  }
  if (source.input !== "file" || !source.valueColumn)
    throw new DomainError<RecordError>("notMapped");
  return buildRecordTemplate({
    method: source.method,
    mapping: {
      valueColumn: source.valueColumn,
      dateColumn: source.dateColumn,
      matchValues: source.matchValues,
    },
    valueOptions: source.valueOptions,
    text: text(source),
  });
}

// --- Uploads --------------------------------------------------------------------------------

const uploadInput = z.object({
  periodStart: z.iso.date(),
  file: fileInput,
  // The uploader's statement that the file holds no patient data. Required for every file.
  phiAttested: z.boolean(),
  // Set when the scan matched and the uploader confirms it is not patient data.
  phiConfirmed: z.boolean().default(false),
});
export type RecordUploadInput = z.input<typeof uploadInput>;

async function belowTargetNotices(
  tx: Tx,
  ctx: AccessContext,
  source: SourceRow,
  upload: {
    id: string;
    periodStart: string;
    periodEnd: string;
    valueText: string;
    targetText: string;
  },
) {
  const people = new Set(await listRoleHolders(tx, ctx, source.facilityId, ["quality_manager"]));
  if (source.departmentId) {
    for (const id of await listRoleHolders(
      tx,
      ctx,
      source.facilityId,
      ["department_head"],
      source.departmentId,
    )) {
      people.add(id);
    }
  }
  await notify(
    tx,
    ctx,
    [...people].map((userId) => ({
      facilityId: source.facilityId,
      userId,
      type: "recordBelowTarget" as const,
      dedupeKey: `record:${upload.id}:belowTarget`,
      payload: {
        sourceId: source.id,
        nameAr: source.nameAr,
        nameEn: source.nameEn,
        periodStart: upload.periodStart,
        periodEnd: upload.periodEnd,
        value: upload.valueText,
        target: upload.targetText,
      },
    })),
  );
}

/**
 * Takes one period's export: the file must carry the mapped columns and no patient data,
 * the period must have ended, and at least one row must fall in it. The figure and the file
 * are kept together; the file is what a surveyor asks to see behind the figure. A newer
 * upload for the same period replaces the figure without erasing the older one.
 */
export async function uploadRecord(
  ctx: AccessContext,
  sourceId: string,
  input: RecordUploadInput,
  now = new Date(),
) {
  const data = uploadInput.parse(input);
  const source = await loadSource(ctx, sourceId);
  if (!allowed(ctx, "record.upload", scopeOf(source))) throw new ForbiddenError("record.upload");
  if (!data.phiAttested) throw new DomainError<RecordError>("phiAttestationRequired");
  if (source.input !== "file") throw new DomainError<RecordError>("wrongInput");
  if (!source.valueColumn) throw new DomainError<RecordError>("notMapped");
  const problem = periodProblem(source.frequency, data.periodStart, toRiyadhDay(now));
  if (problem) throw new DomainError<RecordError>(problem);
  const period = periodAt(source.frequency, data.periodStart)!;
  await consumeRateLimit("upload", ctx.userId);

  const { kind, table } = await readFile(data.file);
  const hits = scanForPhi(tableText(table));
  if (hits.length > 0 && !data.phiConfirmed) throw new PhiDetectedError(hits);
  const mapping = {
    valueColumn: source.valueColumn,
    dateColumn: source.dateColumn,
    matchValues: source.matchValues,
  };
  const result = measure(table, mapping, source.method, period);
  if (!result.ok) {
    if (result.problem === "missingColumns") {
      throw new MissingColumnsError(missingColumns(table, mapping));
    }
    throw new DomainError<RecordError>(result.problem);
  }
  return storeFigure(ctx, source, {
    period,
    measurement: result.measurement,
    entry: "file",
    file: { name: data.file.name, bytes: data.file.bytes, contentType: recordContentTypes[kind] },
    phiScan: { scanned: true, hits },
    now,
  });
}

/**
 * Stores one period's figure with its file, if any, and tells the people who act on a
 * figure that misses its target. The file is written first and removed again if the row
 * cannot be, so storage never holds a file without its figure for long.
 */
async function storeFigure(
  ctx: AccessContext,
  source: SourceRow,
  data: {
    period: { start: string; end: string };
    measurement: Measurement;
    entry: RecordEntry;
    file: { name: string; bytes: Uint8Array; contentType: string } | null;
    phiScan: { scanned: boolean; hits: PhiHit[] } | null;
    now: Date;
  },
) {
  const { period, measurement, file, now } = data;
  const hits = data.phiScan?.hits ?? [];
  const target = targetOf(source);
  const id = uuidv7();
  const key = file ? storageKey(ctx.tenantId, source.facilityId, "records", source.id, id) : null;
  const sha256 = file ? createHash("sha256").update(file.bytes).digest() : null;

  if (file && key) await putObject(key, file.bytes, file.contentType);
  try {
    await withTenant(ctx, async (tx) => {
      await repo.insertUpload(tx, ctx.tenantId, {
        id,
        sourceId: source.id,
        periodStart: fromDay(period.start),
        periodEnd: fromDay(period.end),
        method: source.method,
        target: target?.value ?? null,
        targetDirection: target ? toDbDirection(target.direction) : null,
        value: measurement.value,
        numerator: measurement.numerator,
        denominator: measurement.denominator,
        rowsTotal: measurement.rowsTotal,
        skipped: measurement.skipped,
        entry: data.entry,
        file:
          file && key && sha256
            ? {
                fileName: file.name,
                contentType: file.contentType,
                bytes: file.bytes.length,
                sha256,
                storageKey: key,
                phiScan: data.phiScan ?? { scanned: false, hits: [] },
              }
            : null,
        phiOverride: hits.length > 0,
        uploadedBy: ctx.userId,
        uploadedAt: now,
      });
      await recordAudit(tx, ctx, {
        action: "create",
        entity: "record_upload",
        entityId: id,
        after: {
          sourceId: source.id,
          periodStart: period.start,
          entry: data.entry,
          value: measurement.value,
          numerator: measurement.numerator,
          denominator: measurement.denominator,
          ...(file && sha256
            ? {
                fileName: file.name,
                bytes: file.bytes.length,
                sha256: sha256.toString("hex"),
                phiScan: data.phiScan,
              }
            : {}),
        },
      });
      if (hits.length > 0) {
        // The uploader went ahead although the scan matched: who and what kinds, never the text.
        await recordAudit(tx, ctx, {
          action: "accept",
          entity: "phi_override",
          entityId: id,
          after: { hits },
        });
      }
      if (meetsTarget(measurement.value, target) === false) {
        await belowTargetNotices(tx, ctx, source, {
          id,
          periodStart: period.start,
          periodEnd: period.end,
          valueText: figureText(source.method, measurement.value),
          targetText: figureText(source.method, target!.value),
        });
      }
    });
  } catch (error) {
    if (key) await deleteObject(key).catch(() => undefined);
    throw error;
  }
  return {
    uploadId: id,
    measurement: {
      ...measurement,
      valueText: figureText(source.method, measurement.value),
      met: meetsTarget(measurement.value, target),
    },
  };
}

const paperInput = z.object({
  periodStart: z.iso.date(),
  numerator: z.union([z.literal(""), z.coerce.number()]).nullish(),
  denominator: z.coerce.number(),
  value: z.union([z.literal(""), z.coerce.number()]).nullish(),
  photo: fileInput.nullish(),
  // Required with a photo: a picture of a page can show what a figure never does.
  phiAttested: z.boolean().default(false),
});
export type RecordPaperInput = z.input<typeof paperInput>;

const blankToNull = (value: number | "" | null | undefined) =>
  value === "" || value === null || value === undefined ? null : value;

/**
 * Takes a paper log's period: the two figures the department head counted from the page,
 * and optionally a photo of the signed page, kept as the evidence behind them. Images are
 * not scanned for patient data (as for documents); the uploader's statement covers them,
 * which is why a photo suits logs that never name a patient (fridge temperatures, crash
 * cart checks, hand hygiene observations).
 */
export async function enterPaperFigure(
  ctx: AccessContext,
  sourceId: string,
  input: RecordPaperInput,
  now = new Date(),
) {
  const data = paperInput.parse(input);
  const source = await loadSource(ctx, sourceId);
  if (!allowed(ctx, "record.upload", scopeOf(source))) throw new ForbiddenError("record.upload");
  if (source.input !== "paper") throw new DomainError<RecordError>("wrongInput");
  const problem = periodProblem(source.frequency, data.periodStart, toRiyadhDay(now));
  if (problem) throw new DomainError<RecordError>(problem);
  const period = periodAt(source.frequency, data.periodStart)!;
  const figure = paperFigure(source.method, {
    numerator: blankToNull(data.numerator),
    denominator: data.denominator,
    value: blankToNull(data.value),
  });
  if (!figure.ok) throw new DomainError<RecordError>(figure.problem);

  const photo = data.photo && data.photo.bytes.length > 0 ? data.photo : null;
  let file: { name: string; bytes: Uint8Array; contentType: string } | null = null;
  if (photo) {
    if (!data.phiAttested) throw new DomainError<RecordError>("phiAttestationRequired");
    if (photo.bytes.length > maxRecordFileBytes) throw new DomainError<RecordError>("fileTooLarge");
    const kind = detectFileKind(photo.bytes);
    if (kind !== "png" && kind !== "jpeg")
      throw new DomainError<RecordError>("unsupportedFileType");
    file = { name: photo.name, bytes: photo.bytes, contentType: documentContentTypes[kind] };
  }
  await consumeRateLimit("upload", ctx.userId);
  return storeFigure(ctx, source, {
    period,
    measurement: figure.measurement,
    entry: file ? "photo" : "manual",
    file,
    phiScan: file ? { scanned: false, hits: [] } : null,
    now,
  });
}

/** Thrown when an export lacks mapped columns; carries their names for the message. */
export class MissingColumnsError extends DomainError<"missingColumns"> {
  constructor(readonly columns: string[]) {
    super("missingColumns");
  }
}

// --- Evidence -------------------------------------------------------------------------------

/**
 * Figures a scorer can cite: each active source's figures for its three latest periods,
 * with the elements the source serves, so the score form offers them first on those.
 */
export async function listCitableRecords(ctx: AccessContext, facilityId: string) {
  if (!(await getFacility(ctx, facilityId))) return [];
  return withTenant(ctx, async (tx) => {
    const sources = await repo.listSources(tx, ctx.tenantId, facilityId);
    const uploads = latestPerPeriod(
      await repo.listUploads(
        tx,
        ctx.tenantId,
        sources.map((s) => s.id),
      ),
    );
    return sources.flatMap((source) =>
      uploads
        .filter((u) => u.sourceId === source.id)
        .slice(0, 3)
        .map((u) => ({
          ...uploadView(u),
          sourceId: source.id,
          nameAr: source.nameAr,
          nameEn: source.nameEn,
          elementIds: source.elements.map((e) => e.element.id),
        })),
    );
  });
}
export type CitableRecord = Awaited<ReturnType<typeof listCitableRecords>>[number];

/** An upload of one of the facility's sources, or null: what a score may cite. */
export async function findCitableRecord(ctx: AccessContext, facilityId: string, uploadId: string) {
  if (!z.uuid().safeParse(uploadId).success) return null;
  const upload = await withTenant(ctx, (tx) => repo.findUpload(tx, ctx.tenantId, uploadId));
  if (!upload || upload.source.facilityId !== facilityId) return null;
  return { id: upload.id, sourceId: upload.sourceId };
}

/** A cited figure as the score sheet shows it, in the reader's words. */
export function citedRecordView(upload: {
  id: string;
  periodStart: Date;
  periodEnd: Date;
  method: RecordMethod;
  value: { toNumber(): number };
  numerator: number | null;
  denominator: number;
  entry: RecordEntry;
  source: { id: string; nameAr: string | null; nameEn: string | null };
}) {
  return {
    id: upload.id,
    sourceId: upload.source.id,
    nameAr: upload.source.nameAr,
    nameEn: upload.source.nameEn,
    periodStart: toDay(upload.periodStart),
    periodEnd: toDay(upload.periodEnd),
    valueText: figureText(upload.method, upload.value.toNumber()),
    numerator: upload.numerator,
    denominator: upload.denominator,
    entry: upload.entry,
  };
}
