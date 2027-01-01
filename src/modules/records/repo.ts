import type { Prisma } from "@/generated/prisma/client";
import type { Tx } from "@/lib/db";
import type { RecordFrequency, RecordMethod } from "./domain/measure";

// Tenant-owned; every query runs inside withTenant() and still names the tenant.

type DbDirection = "at_least" | "at_most";

const uploadSelect = {
  id: true,
  sourceId: true,
  periodStart: true,
  periodEnd: true,
  method: true,
  target: true,
  targetDirection: true,
  value: true,
  numerator: true,
  denominator: true,
  rowsTotal: true,
  skipped: true,
  fileName: true,
  bytes: true,
  phiOverride: true,
  uploadedBy: true,
  uploadedAt: true,
} as const;

const sourceSelect = {
  id: true,
  facilityId: true,
  departmentId: true,
  nameAr: true,
  nameEn: true,
  frequency: true,
  method: true,
  target: true,
  targetDirection: true,
  valueColumn: true,
  dateColumn: true,
  matchValues: true,
  createdAt: true,
  archivedAt: true,
  department: { select: { id: true, nameAr: true, nameEn: true } },
  elements: {
    orderBy: { element: { code: "asc" } },
    select: {
      element: { select: { id: true, code: true, titleAr: true, titleEn: true, isEsr: true } },
    },
  },
} as const;

export function listSources(tx: Tx, tenantId: string, facilityId: string) {
  return tx.recordSource.findMany({
    where: { tenantId, facilityId, archivedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: sourceSelect,
  });
}

export function findSource(tx: Tx, tenantId: string, id: string) {
  return tx.recordSource.findFirst({ where: { tenantId, id }, select: sourceSelect });
}

type SourceFields = {
  nameAr: string | null;
  nameEn: string | null;
  departmentId: string | null;
  frequency: RecordFrequency;
  method: RecordMethod;
  target: number | null;
  targetDirection: DbDirection | null;
};

export function insertSource(
  tx: Tx,
  tenantId: string,
  data: SourceFields & { facilityId: string; createdBy: string; createdAt: Date },
) {
  return tx.recordSource.create({ data: { tenantId, ...data }, select: { id: true } });
}

export function updateSource(tx: Tx, tenantId: string, id: string, data: SourceFields) {
  return tx.recordSource.updateMany({ where: { tenantId, id, archivedAt: null }, data });
}

export function setMapping(
  tx: Tx,
  tenantId: string,
  id: string,
  data: { valueColumn: string; dateColumn: string | null; matchValues: string[] },
) {
  return tx.recordSource.updateMany({ where: { tenantId, id, archivedAt: null }, data });
}

export function archiveSource(tx: Tx, tenantId: string, id: string, archivedAt: Date) {
  return tx.recordSource.updateMany({
    where: { tenantId, id, archivedAt: null },
    data: { archivedAt },
  });
}

export function linkElement(
  tx: Tx,
  tenantId: string,
  data: { sourceId: string; elementId: string; createdBy: string },
) {
  return tx.recordSourceElement.upsert({
    where: { sourceId_elementId: { sourceId: data.sourceId, elementId: data.elementId } },
    create: { tenantId, ...data },
    update: {},
  });
}

export function unlinkElement(tx: Tx, tenantId: string, sourceId: string, elementId: string) {
  return tx.recordSourceElement.deleteMany({ where: { tenantId, sourceId, elementId } });
}

// --- Uploads --------------------------------------------------------------------------------

/** Every upload of the given sources, newest period first and, within one, newest first. */
export function listUploads(tx: Tx, tenantId: string, sourceIds: string[]) {
  return tx.recordUpload.findMany({
    where: { tenantId, sourceId: { in: sourceIds } },
    orderBy: [{ periodStart: "desc" }, { uploadedAt: "desc" }, { id: "desc" }],
    select: uploadSelect,
  });
}

export function findUpload(tx: Tx, tenantId: string, id: string) {
  return tx.recordUpload.findFirst({
    where: { tenantId, id },
    select: {
      ...uploadSelect,
      storageKey: true,
      contentType: true,
      source: { select: { facilityId: true, departmentId: true, nameAr: true, nameEn: true } },
    },
  });
}

export function insertUpload(
  tx: Tx,
  tenantId: string,
  data: {
    id: string;
    sourceId: string;
    periodStart: Date;
    periodEnd: Date;
    method: RecordMethod;
    target: number | null;
    targetDirection: DbDirection | null;
    value: number;
    numerator: number | null;
    denominator: number;
    rowsTotal: number;
    skipped: Prisma.InputJsonValue;
    fileName: string;
    contentType: string;
    bytes: number;
    sha256: Uint8Array;
    storageKey: string;
    phiScan: Prisma.InputJsonValue;
    phiOverride: boolean;
    uploadedBy: string;
    uploadedAt: Date;
  },
) {
  return tx.recordUpload.create({
    data: { tenantId, ...data, sha256: Buffer.from(data.sha256) },
    select: { id: true },
  });
}

/** The first day of every period with an upload, per source, for the reminder job. */
export function listUploadedPeriods(tx: Tx, tenantId: string) {
  return tx.recordUpload.findMany({
    where: { tenantId },
    distinct: ["sourceId", "periodStart"],
    select: { sourceId: true, periodStart: true },
  });
}

/** Every active, mapped source of the tenant, for the reminder job. */
export function listActiveSources(tx: Tx, tenantId: string) {
  return tx.recordSource.findMany({
    where: { tenantId, archivedAt: null, valueColumn: { not: null } },
    select: {
      id: true,
      facilityId: true,
      departmentId: true,
      nameAr: true,
      nameEn: true,
      frequency: true,
      createdAt: true,
    },
  });
}
