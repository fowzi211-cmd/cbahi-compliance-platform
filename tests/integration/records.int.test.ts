import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectDb, withTenant } from "@/lib/db";
import { DomainError, ForbiddenError } from "@/lib/errors";
import { memoryObjects } from "@/lib/storage";
import {
  getAssessmentSheet,
  saveElementScore,
  startAssessment,
} from "@/modules/assessments/service";
import { listAuditEvents } from "@/modules/audit/service";
import { PhiDetectedError } from "@/modules/documents/service";
import { listNotifications } from "@/modules/notifications/service";
import { runRecordReminders } from "@/modules/records/jobs";
import {
  MissingColumnsError,
  archiveRecordSource,
  createRecordSource,
  enterPaperFigure,
  getRecordSource,
  getRecordTemplate,
  getRecordSourceOptions,
  getUploadDownloadUrl,
  listCitableRecords,
  listRecordSources,
  readSampleColumns,
  setRecordMapping,
  setRecordSourceElement,
  setTemplateMapping,
  templateHeaders,
  updateRecordSource,
  uploadRecord,
} from "@/modules/records/service";
import { setFacilityFrameworks } from "@/modules/standards/service";
import {
  addMembership,
  createDepartment,
  loadAccessContext,
  type AccessContext,
} from "@/modules/tenancy/service";
import { createUser, makeTenant, publishDemoEdition, uniqueEmail } from "./helpers";

// Record sources: a log the facility already keeps, uploaded once a period and reduced to a
// figure that scores can cite. All content is fictional DEMO data.
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let facilityId: string;
let frameworkId: string;
let elementIds: string[];
let biomedId: string;
let labId: string;
let qm: AccessContext;
let biomedHead: AccessContext;
let labHead: AccessContext;
let staff: AccessContext;

// 10 December 2026: November has ended, December has not.
const now = new Date("2026-12-10T09:00:00Z");

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: unknown) =>
      error instanceof DomainError
        ? error.code
        : error instanceof ForbiddenError
          ? "forbidden"
          : String(error),
  );

const csv = (rows: string[][], name = "pm-log.csv") => ({
  name,
  bytes: new TextEncoder().encode(rows.map((r) => r.join(",")).join("\n")),
});

async function xlsx(rows: (string | number | Date)[][], name = "pm-log.xlsx") {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Export");
  rows.forEach((row) => sheet.addRow(row));
  return { name, bytes: new Uint8Array(await workbook.xlsx.writeBuffer()) };
}

// A fictional preventive-maintenance export: November has 4 devices due, 3 done.
const pmRows = [
  ["Device", "Due date", "PM status"],
  ["DEMO-PUMP-01", "2026-11-03", "Done"],
  ["DEMO-PUMP-02", "2026-11-12", "Done"],
  ["DEMO-MON-01", "2026-11-20", "Pending"],
  ["DEMO-MON-02", "2026-11-28", "Done"],
  ["DEMO-DEF-01", "2026-10-30", "Done"],
];

async function member(role: "quality_manager" | "staff", departmentId?: string) {
  const user = await createUser(uniqueEmail(role), `Demo ${role}`);
  await addMembership(tenant.ctx, { userId: user.id, facilityId, role, departmentId });
  return (await loadAccessContext(user.id, tenant.tenant.id))!;
}

async function head(departmentId: string) {
  const user = await createUser(uniqueEmail("head"), "Demo head");
  await addMembership(tenant.ctx, {
    userId: user.id,
    facilityId,
    role: "department_head",
    departmentId,
  });
  return (await loadAccessContext(user.id, tenant.tenant.id))!;
}

beforeAll(async () => {
  tenant = await makeTenant("Records");
  facilityId = tenant.facility.id;
  ({ frameworkId } = await publishDemoEdition({ elements: ["1", "2", "3"], esr: [] }));
  await setFacilityFrameworks(tenant.ctx, facilityId, [frameworkId]);
  biomedId = (
    await createDepartment(tenant.ctx, { facilityId, nameAr: "الأجهزة الطبية", nameEn: "Biomed" })
  ).id;
  labId = (await createDepartment(tenant.ctx, { facilityId, nameAr: "المختبر", nameEn: "Lab" })).id;
  qm = await member("quality_manager");
  biomedHead = await head(biomedId);
  labHead = await head(labId);
  staff = await member("staff", biomedId);
  elementIds = (await getRecordSourceOptions(qm, facilityId))!.elements.map((e) => e.id);
});

afterAll(disconnectDb);

describe("record sources", () => {
  let sourceId: string;
  let novemberUploadId: string;

  it("lets the quality team set one up; department heads and staff cannot", async () => {
    const input = {
      nameAr: "سجل الصيانة الوقائية التجريبي",
      nameEn: "DEMO preventive maintenance log",
      departmentId: biomedId,
      frequency: "monthly" as const,
      method: "share" as const,
      target: "95",
      targetDirection: "atLeast" as const,
    };
    expect(await getRecordSourceOptions(biomedHead, facilityId)).toBeNull();
    expect(await codeOf(createRecordSource(biomedHead, facilityId, input))).toBe("forbidden");
    expect(await codeOf(createRecordSource(staff, facilityId, input))).toBe("forbidden");
    expect(
      await codeOf(createRecordSource(qm, facilityId, { ...input, nameAr: "", nameEn: "" })),
    ).toBe("nameRequired");
    expect(await codeOf(createRecordSource(qm, facilityId, { ...input, target: "120" }))).toBe(
      "invalidTarget",
    );
    sourceId = await createRecordSource(qm, facilityId, input, new Date("2026-09-01T08:00:00Z"));
    await setRecordSourceElement(qm, sourceId, elementIds[0]!, true);
    await setRecordSourceElement(qm, sourceId, elementIds[1]!, true);
    await setRecordSourceElement(qm, sourceId, elementIds[1]!, false);

    const source = (await getRecordSource(qm, sourceId, now))!;
    expect(source).toMatchObject({
      nameEn: "DEMO preventive maintenance log",
      target: { value: 0.95, direction: "atLeast" },
      targetText: "95%",
      mapping: null,
      latest: null,
      overdue: null,
      canManage: true,
      canUpload: true,
    });
    expect(source.elements.map((e) => e.id)).toEqual([elementIds[0]]);
  });

  it("shows a department's source to its head, not to another department's", async () => {
    expect((await listRecordSources(biomedHead, facilityId, now)).sources).toHaveLength(1);
    expect((await listRecordSources(labHead, facilityId, now)).sources).toHaveLength(0);
    expect(await getRecordSource(labHead, sourceId, now)).toBeNull();
    const mine = (await getRecordSource(biomedHead, sourceId, now))!;
    expect(mine).toMatchObject({ canManage: false, canUpload: true });
    expect((await getRecordSource(staff, sourceId, now))!.canUpload).toBe(false);
  });

  it("reads a sample's columns and saves the mapping by header name", async () => {
    const sample = await readSampleColumns(qm, sourceId, { file: await xlsx(pmRows) });
    expect(sample.headers).toEqual(["Device", "Due date", "PM status"]);
    expect(sample.values["PM status"]).toEqual(["Done", "Pending"]);
    expect(sample.rows).toBe(5);
    expect(
      await codeOf(
        readSampleColumns(qm, sourceId, {
          file: csv([
            ["Patient name", "Status"],
            ["x", "y"],
          ]),
        }),
      ),
    ).toBe("patientColumns");
    expect(
      await codeOf(readSampleColumns(biomedHead, sourceId, { file: await xlsx(pmRows) })),
    ).toBe("forbidden");

    const headers = sample.headers;
    expect(
      await codeOf(
        setRecordMapping(qm, sourceId, { headers, valueColumn: "Status", matchValues: ["Done"] }),
      ),
    ).toBe("unknownColumn");
    expect(
      await codeOf(setRecordMapping(qm, sourceId, { headers, valueColumn: "PM status" })),
    ).toBe("matchValuesRequired");
    await setRecordMapping(qm, sourceId, {
      headers,
      valueColumn: "PM status",
      dateColumn: "Due date",
      matchValues: ["Done"],
    });
    expect((await getRecordSource(qm, sourceId, now))!.mapping).toEqual({
      valueColumn: "PM status",
      dateColumn: "Due date",
      matchValues: ["Done"],
    });
  });

  it("takes an ended period's export, keeps the file and warns when below target", async () => {
    const file = await xlsx(pmRows, "pm-november.xlsx");
    const upload = (periodStart: string, ctx = biomedHead) =>
      uploadRecord(ctx, sourceId, { periodStart, file, phiAttested: true }, now);

    expect(await codeOf(upload("2026-12-01"))).toBe("periodNotEnded");
    expect(await codeOf(upload("2026-11-15"))).toBe("invalidPeriod");
    expect(await codeOf(upload("2026-11-01", labHead))).toBe("notFound");
    expect(await codeOf(upload("2026-11-01", staff))).toBe("forbidden");
    expect(await codeOf(upload("2026-06-01"))).toBe("noRows");
    expect(
      await codeOf(
        uploadRecord(
          biomedHead,
          sourceId,
          { periodStart: "2026-11-01", file, phiAttested: false },
          now,
        ),
      ),
    ).toBe("phiAttestationRequired");

    const { uploadId, measurement } = await upload("2026-11-01");
    novemberUploadId = uploadId;
    expect(measurement).toMatchObject({ value: 0.75, numerator: 3, denominator: 4 });

    const source = (await getRecordSource(qm, sourceId, now))!;
    expect(source.latest).toMatchObject({
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      valueText: "75%",
      targetText: "95%",
      met: false,
      fileName: "pm-november.xlsx",
    });
    const url = await getUploadDownloadUrl(biomedHead, uploadId);
    expect(url).toBeTruthy();
    expect(await getUploadDownloadUrl(labHead, uploadId)).toBeNull();
    expect([...memoryObjects.keys()].some((k) => k.endsWith(uploadId))).toBe(true);

    // Below target: the department's head and the quality manager hear of it at once.
    for (const ctx of [biomedHead, qm]) {
      const notices = (await listNotifications(ctx, "en")).filter(
        (n) => n.type === "recordBelowTarget",
      );
      expect(notices).toHaveLength(1);
      expect(notices[0]!.body).toContain("75%");
      expect(notices[0]!.body).toContain("November 2026");
    }
    expect(
      (await listNotifications(labHead, "en")).filter((n) => n.type === "recordBelowTarget"),
    ).toHaveLength(0);

    const events = await listAuditEvents(tenant.ctx, { entity: "record_upload" });
    expect(events.some((e) => e.entityId === uploadId)).toBe(true);
  });

  it("stops an export whose mapped column was renamed, naming the column", async () => {
    const renamed = pmRows.map((r, i) => (i === 0 ? ["Device", "Due date", "Status"] : r));
    const error = await uploadRecord(
      biomedHead,
      sourceId,
      { periodStart: "2026-11-01", file: csv(renamed), phiAttested: true },
      now,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MissingColumnsError);
    expect((error as MissingColumnsError).columns).toEqual(["PM status"]);
  });

  it("stops a file with patient identifiers until the uploader confirms", async () => {
    const withId = [...pmRows, ["1012345678", "2026-11-29", "Done"]];
    const file = csv(withId);
    const error = await uploadRecord(
      biomedHead,
      sourceId,
      { periodStart: "2026-11-01", file, phiAttested: true },
      now,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PhiDetectedError);
    expect((error as PhiDetectedError).hits).toEqual([{ kind: "nationalId", count: 1 }]);
    expect(
      await codeOf(
        uploadRecord(
          biomedHead,
          sourceId,
          {
            periodStart: "2026-11-01",
            file: csv([["Patient", "Due date", "PM status"]]),
            phiAttested: true,
          },
          now,
        ),
      ),
    ).toBe("patientColumns");
  });

  it("keeps a correction beside the original; the newest is the period's figure", async () => {
    const corrected = pmRows.map((r) => (r[0] === "DEMO-MON-01" ? [r[0], r[1], "Done"] : r));
    await uploadRecord(
      biomedHead,
      sourceId,
      { periodStart: "2026-11-01", file: csv(corrected), phiAttested: true },
      new Date("2026-12-11T09:00:00Z"),
    );
    const source = (await getRecordSource(qm, sourceId, now))!;
    expect(source.latest).toMatchObject({ valueText: "100%", met: true });
    expect(source.uploads.map((u) => [u.valueText, u.current])).toEqual([
      ["100%", true],
      ["75%", false],
    ]);
    // Uploads are a record: the database refuses to change one.
    await expect(
      withTenant(tenant.ctx, (tx) =>
        tx.recordUpload.updateMany({ where: { id: novemberUploadId }, data: { denominator: 1 } }),
      ),
    ).rejects.toThrow();
  });

  it("offers the figure as evidence on its elements and lets a score cite it", async () => {
    const citable = await listCitableRecords(qm, facilityId);
    expect(citable).toHaveLength(1);
    expect(citable[0]).toMatchObject({ valueText: "100%", elementIds: [elementIds[0]] });

    const assessmentId = await startAssessment(qm, facilityId, { frameworkId });
    const other = await makeTenant("Records other");
    expect(
      await codeOf(
        saveElementScore(qm, assessmentId, elementIds[0]!, {
          levelCode: "MET",
          evidence: { kind: "kpi", recordUploadId: other.facility.id },
        }),
      ),
    ).toBe("recordNotCitable");
    await saveElementScore(qm, assessmentId, elementIds[0]!, {
      levelCode: "MET",
      evidence: { kind: "kpi", recordUploadId: citable[0]!.id },
    });
    const sheet = (await getAssessmentSheet(qm, assessmentId))!;
    const element = sheet.chapters
      .flatMap((c) => c.standards.flatMap((s) => s.elements))
      .find((e) => e.id === elementIds[0]);
    expect(element!.score!.evidence[0]).toMatchObject({
      kind: "kpi",
      note: null,
      record: { sourceId, periodStart: "2026-11-01", valueText: "100%" },
    });
  });

  it("reminds the department head once when last month's file is overdue", async () => {
    // A lab log set up in October, mapped but never uploaded.
    const lab = await createRecordSource(
      qm,
      facilityId,
      {
        nameEn: "DEMO lab licences",
        departmentId: labId,
        frequency: "monthly",
        method: "count",
      },
      new Date("2026-10-15T08:00:00Z"),
    );
    await setRecordMapping(qm, lab, {
      headers: ["Staff", "Status"],
      valueColumn: "Status",
      matchValues: ["Expired"],
    });
    // 5 December is within November's grace; on the 6th the lab head is reminded once.
    expect(await runRecordReminders(tenant.tenant.id, new Date("2026-12-05T06:00:00Z"))).toBe(0);
    expect(await runRecordReminders(tenant.tenant.id, new Date("2026-12-06T06:00:00Z"))).toBe(1);
    expect(await runRecordReminders(tenant.tenant.id, new Date("2026-12-07T06:00:00Z"))).toBe(0);
    const [due] = (await listNotifications(labHead, "ar")).filter(
      (n) => n.type === "recordUploadDue",
    );
    expect(due!.href).toBe(`/records/${lab}`);
    // The maintenance log was uploaded for November: nobody is chased for it.
    expect(
      (await listNotifications(biomedHead, "en")).filter((n) => n.type === "recordUploadDue"),
    ).toHaveLength(0);
  });

  it("archives a source; its figures stay cited", async () => {
    await updateRecordSource(qm, sourceId, {
      nameEn: "DEMO PM log (renamed)",
      departmentId: biomedId,
      frequency: "monthly",
      method: "share",
      target: "",
    });
    expect((await getRecordSource(qm, sourceId, now))!.target).toBeNull();
    expect(await codeOf(archiveRecordSource(biomedHead, sourceId))).toBe("forbidden");
    await archiveRecordSource(qm, sourceId);
    expect(await getRecordSource(qm, sourceId, now)).toBeNull();
    expect((await listRecordSources(qm, facilityId, now)).sources.map((s) => s.nameEn)).toEqual([
      "DEMO lab licences",
    ]);
  });
});

describe("paper logs and the platform's template", () => {
  let paperId: string;
  let templateId: string;
  // A PNG's signature is enough for the type check; the rest stands in for the photo.
  const photo = {
    name: "hand-hygiene-nov.png",
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
  };
  const templateText = () => ({
    sheet: "Log",
    instructionsSheet: "How to fill in",
    instructions: ["DEMO template", "One row per check."],
  });

  it("takes a paper log's two figures, with or without a photo of the page", async () => {
    paperId = await createRecordSource(
      qm,
      facilityId,
      {
        nameEn: "DEMO hand hygiene sheet",
        departmentId: labId,
        frequency: "monthly",
        method: "share",
        target: "90",
        input: "paper",
      },
      new Date("2026-10-15T08:00:00Z"),
    );
    // Asked for from the start: a paper log has no columns to map first.
    expect(await runRecordReminders(tenant.tenant.id, new Date("2026-12-08T06:00:00Z"))).toBe(1);

    const november = { periodStart: "2026-11-01", numerator: 45, denominator: 50 };
    expect(await codeOf(enterPaperFigure(staff, paperId, november, now))).toBe("notFound");
    expect(await codeOf(enterPaperFigure(biomedHead, paperId, november, now))).toBe("notFound");
    expect(
      await codeOf(
        uploadRecord(
          labHead,
          paperId,
          { periodStart: "2026-11-01", file: csv(pmRows), phiAttested: true },
          now,
        ),
      ),
    ).toBe("wrongInput");
    expect(await codeOf(setRecordMapping(qm, paperId, { headers: ["A"], valueColumn: "A" }))).toBe(
      "wrongInput",
    );
    for (const bad of [
      { numerator: 51, denominator: 50 },
      { numerator: 5, denominator: 0 },
      { numerator: "", denominator: 50 },
    ]) {
      expect(
        await codeOf(
          enterPaperFigure(labHead, paperId, { periodStart: "2026-11-01", ...bad }, now),
        ),
      ).toBe("invalidFigures");
    }
    expect(
      await codeOf(
        enterPaperFigure(labHead, paperId, { ...november, periodStart: "2026-12-01" }, now),
      ),
    ).toBe("periodNotEnded");

    const typed = await enterPaperFigure(labHead, paperId, november, now);
    expect(typed.measurement).toMatchObject({ value: 0.9, valueText: "90%", met: true });
    expect(await getUploadDownloadUrl(qm, typed.uploadId)).toBeNull();

    // A photo needs the statement, and must be a picture.
    expect(
      await codeOf(enterPaperFigure(labHead, paperId, { ...november, numerator: 40, photo }, now)),
    ).toBe("phiAttestationRequired");
    expect(
      await codeOf(
        enterPaperFigure(
          labHead,
          paperId,
          { ...november, numerator: 40, photo: csv(pmRows, "page.png"), phiAttested: true },
          now,
        ),
      ),
    ).toBe("unsupportedFileType");
    const photographed = await enterPaperFigure(
      labHead,
      paperId,
      { ...november, numerator: 40, photo, phiAttested: true },
      now,
    );
    expect(photographed.measurement).toMatchObject({ valueText: "80%", met: false });
    expect(await getUploadDownloadUrl(qm, photographed.uploadId)).toMatch(/^(https?|memory):/);
    expect([...memoryObjects.keys()].some((k) => k.endsWith(photographed.uploadId))).toBe(true);

    const detail = (await getRecordSource(qm, paperId, now))!;
    expect(detail.uploads.map((u) => [u.entry, u.current, u.fileName])).toEqual([
      ["photo", true, "hand-hygiene-nov.png"],
      ["manual", false, null],
    ]);
    expect(
      (await listNotifications(labHead, "en")).some(
        (n) => n.type === "recordBelowTarget" && n.href === `/records/${paperId}`,
      ),
    ).toBe(true);
    const citable = (await listCitableRecords(qm, facilityId)).find((r) => r.sourceId === paperId);
    expect(citable).toMatchObject({ entry: "photo", valueText: "80%" });
    const [audit] = await listAuditEvents(tenant.ctx, {
      entity: "record_upload",
      entityId: photographed.uploadId,
    });
    expect(audit!.after).toMatchObject({ entry: "photo", numerator: 40, denominator: 50 });
  });

  it("sets a source to the platform's template and reads the filled template back", async () => {
    templateId = await createRecordSource(qm, facilityId, {
      nameEn: "DEMO lab fridge checks",
      departmentId: labId,
      frequency: "monthly",
      method: "count",
      target: "0",
      targetDirection: "atMost",
    });
    expect(
      await codeOf(setTemplateMapping(labHead, templateId, { options: ["OK"], matchValues: [] })),
    ).toBe("forbidden");
    expect(
      await codeOf(setTemplateMapping(qm, templateId, { options: ["OK"], matchValues: ["Warm"] })),
    ).toBe("unknownMatchValue");
    expect(
      await codeOf(setTemplateMapping(qm, paperId, { options: ["OK"], matchValues: ["OK"] })),
    ).toBe("wrongInput");
    await setTemplateMapping(qm, templateId, {
      options: ["Warm", "OK", " ok "],
      matchValues: ["Warm"],
    });
    const source = (await getRecordSource(labHead, templateId, now))!;
    expect(source.mapping).toEqual({
      valueColumn: templateHeaders.result,
      dateColumn: templateHeaders.date,
      matchValues: ["Warm"],
    });
    expect(source.valueOptions).toEqual(["Warm", "OK"]);

    const bytes = await getRecordTemplate(labHead, templateId, templateText);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
    const [log, instructions] = workbook.worksheets;
    expect(log!.getRow(1).values).toEqual([
      undefined,
      templateHeaders.date,
      templateHeaders.result,
      templateHeaders.note,
    ]);
    expect(log!.getCell("B2").dataValidation).toMatchObject({ type: "list" });
    expect(log!.getCell("A2").dataValidation).toMatchObject({ type: "date" });
    expect(instructions!.getCell("A1").value).toBe("DEMO template");

    // The department fills it in November and uploads it as it is.
    [
      [new Date("2026-11-02T00:00:00Z"), "OK"],
      [new Date("2026-11-03T00:00:00Z"), "Warm", "DEMO fridge 2"],
      [new Date("2026-11-04T00:00:00Z"), "OK"],
    ].forEach((row, i) => (log!.getRow(i + 2).values = row));
    const filled = new Uint8Array(await workbook.xlsx.writeBuffer());
    const { measurement } = await uploadRecord(
      labHead,
      templateId,
      {
        periodStart: "2026-11-01",
        file: { name: "fridge.xlsx", bytes: filled },
        phiAttested: true,
      },
      now,
    );
    expect(measurement).toMatchObject({ value: 1, numerator: 1, denominator: 3, met: false });
  });

  it("keeps entries with patient identifiers out of the stored drop-down", async () => {
    expect(
      await codeOf(
        setTemplateMapping(qm, templateId, {
          options: ["OK", "1234567890"],
          matchValues: ["OK"],
        }),
      ),
    ).toBe("phiDetected");
  });
});
