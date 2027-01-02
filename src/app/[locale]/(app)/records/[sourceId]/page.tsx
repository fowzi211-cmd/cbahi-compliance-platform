import { Download, FileSpreadsheet } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Pending } from "@/components/ui/pending";
import { Link, getPathname } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDateTime, toRiyadhDay } from "@/lib/dates";
import { requireAppContext } from "@/lib/session";
import {
  endedPeriods,
  getRecordSource,
  getRecordSourceOptions,
  recordLimits,
  templateHeaders,
  type RecordSourceDetail,
} from "@/modules/records/service";
import { TargetBadge } from "@/modules/records/ui/Badges";
import { LinkElementForm } from "@/modules/records/ui/LinkElementForm";
import { MappingForm } from "@/modules/records/ui/MappingForm";
import { PaperForm } from "@/modules/records/ui/PaperForm";
import { TemplateForm } from "@/modules/records/ui/TemplateForm";
import { periodLabel } from "@/modules/records/ui/period";
import { RecordActionButton } from "@/modules/records/ui/RecordActionButton";
import { SourceForm } from "@/modules/records/ui/SourceForm";
import { UploadForm } from "@/modules/records/ui/UploadForm";
import { localized } from "@/modules/standards/service";
import {
  archiveSourceAction,
  enterPaperAction,
  readSampleAction,
  setMappingAction,
  setTemplateAction,
  setSourceElementAction,
  updateSourceAction,
  uploadRecordAction,
} from "../actions";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/records/[sourceId]">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "nav" });
  return { title: t("records") };
}

export default async function RecordSourcePage({
  params,
}: PageProps<"/[locale]/records/[sourceId]">) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations("records");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <Link href="/records" className="text-primary text-sm hover:underline">
        {t("detail.back")}
      </Link>
      <Suspense fallback={<Pending />}>
        <SourceBody locale={locale as Locale} params={params} />
      </Suspense>
    </div>
  );
}

/** How the figure is read, in a sentence a department head can check against their log. */
async function howMeasured(locale: Locale, source: RecordSourceDetail) {
  const t = await getTranslations({ locale, namespace: "records.detail" });
  if (source.input === "paper") return t(`measured.paper.${source.method}`);
  if (!source.mapping) return t("notMappedYet");
  const list = new Intl.ListFormat(locale, { type: "disjunction" });
  const values = list.format(source.mapping.matchValues.map((v) => `«${v}»`));
  const column = source.mapping.valueColumn;
  if (source.method === "share") return t("measured.share", { column, values });
  if (source.method === "average") return t("measured.average", { column });
  return source.mapping.matchValues.length > 0
    ? t("measured.count", { column, values })
    : t("measured.countAll");
}

async function SourceBody({
  locale,
  params,
}: {
  locale: Locale;
  params: Promise<{ sourceId: string }>;
}) {
  const t = await getTranslations({ locale, namespace: "records" });
  const ctx = await requireAppContext(locale);
  const { sourceId } = await params;
  const source = await getRecordSource(ctx.access, sourceId);
  if (!source || source.facilityId !== ctx.facilityId) notFound();
  const options = source.canManage
    ? await getRecordSourceOptions(ctx.access, source.facilityId)
    : null;
  const name = (ar: string | null, en: string | null) => localized(locale, ar, en).text;
  const linked = new Set(source.elements.map((e) => e.id));
  const elementChoices = (options?.elements ?? []).filter((e) => !linked.has(e.id));
  // The source already reads the platform's template (its mapping is the template's own).
  const usesTemplate =
    source.mapping?.dateColumn === templateHeaders.date &&
    (source.mapping.valueColumn === templateHeaders.result ||
      source.mapping.valueColumn === templateHeaders.value);
  const periods = await Promise.all(
    endedPeriods(source.frequency, toRiyadhDay(new Date()), 12).map(async (p) => ({
      value: p.start,
      label: await periodLabel(locale, p.start, p.end),
    })),
  );

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h1 className="text-2xl font-bold sm:text-3xl" dir="auto">
            {name(source.nameAr, source.nameEn)}
          </h1>
          {source.latest && <TargetBadge met={source.latest.met} />}
        </div>
        <p
          className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm"
          data-testid="source-summary"
        >
          <span>
            {source.department
              ? name(source.department.nameAr, source.department.nameEn)
              : t("form.wholeFacility")}
          </span>
          <span>{t(`form.${source.frequency}`)}</span>
          {source.targetText && (
            <span>
              {t.rich(`list.target.${source.target!.direction}`, {
                target: source.targetText,
                bdi: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
              })}
            </span>
          )}
        </p>
        <p className="text-sm" dir="auto">
          {await howMeasured(locale, source)}
        </p>
        {source.overdue && (
          <p className="text-warning text-sm">
            {t("list.overdue", {
              period: await periodLabel(locale, source.overdue.start, source.overdue.end),
            })}
          </p>
        )}
      </div>

      {source.canUpload && source.input === "paper" && (
        <Card className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>{t("paper.title")}</CardTitle>
            <CardDescription>{t("paper.intro")}</CardDescription>
          </div>
          <PaperForm
            sourceId={source.id}
            method={source.method}
            periods={periods}
            action={enterPaperAction}
          />
        </Card>
      )}

      {source.canUpload && source.input === "file" && source.mapping && (
        <Card className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>{t("upload.title")}</CardTitle>
            <CardDescription>{t("upload.intro")}</CardDescription>
          </div>
          <UploadForm sourceId={source.id} periods={periods} action={uploadRecordAction} />
          <p className="text-sm">
            <a
              href={getPathname({ href: `/records/${source.id}/template`, locale })}
              className="text-primary inline-flex items-center gap-1 hover:underline"
              data-testid="template-download"
            >
              <FileSpreadsheet className="size-4 shrink-0" aria-hidden />
              {t("template.download")}
            </a>
            <span className="text-muted-foreground block">{t("template.downloadHint")}</span>
          </p>
        </Card>
      )}

      {source.canManage && source.input === "file" && (
        <Card className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>{t("template.title")}</CardTitle>
            <CardDescription>{t("template.intro")}</CardDescription>
          </div>
          <TemplateForm
            sourceId={source.id}
            method={source.method}
            current={
              usesTemplate
                ? {
                    counted: source.mapping!.matchValues,
                    others: source.valueOptions.filter(
                      (o) => !source.mapping!.matchValues.includes(o),
                    ),
                  }
                : null
            }
            action={setTemplateAction}
          />
        </Card>
      )}

      {source.canManage && source.input === "file" && (
        <Card className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>{t("mapping.title")}</CardTitle>
            <CardDescription>
              {source.mapping ? t("mapping.introRemap") : t("mapping.intro")}
            </CardDescription>
          </div>
          <MappingForm
            sourceId={source.id}
            method={source.method}
            current={source.mapping}
            readAction={readSampleAction}
            saveAction={setMappingAction}
          />
        </Card>
      )}

      <section aria-labelledby="uploads-heading" className="flex flex-col gap-3">
        <h2 id="uploads-heading" className="text-lg font-semibold">
          {t("detail.uploads")}
        </h2>
        {source.uploads.length === 0 ? (
          <Card>
            <CardDescription>{t("detail.noUploads")}</CardDescription>
          </Card>
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm" data-testid="upload-table">
              <thead className="text-muted-foreground border-border border-b text-start">
                <tr>
                  <th scope="col" className="p-3 text-start font-medium">
                    {t("detail.period")}
                  </th>
                  <th scope="col" className="p-3 text-start font-medium">
                    {t("detail.figure")}
                  </th>
                  <th scope="col" className="p-3 text-start font-medium">
                    {t("detail.rows")}
                  </th>
                  <th scope="col" className="p-3 text-start font-medium">
                    {t("detail.file")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {await Promise.all(
                  source.uploads.map(async (u) => (
                    <tr
                      key={u.id}
                      data-period={u.periodStart}
                      data-current={u.current}
                      className="border-border border-b last:border-0"
                    >
                      <td className="p-3 align-top">
                        <div className="flex flex-col gap-1">
                          <span className="font-medium">
                            {await periodLabel(locale, u.periodStart, u.periodEnd)}
                          </span>
                          {!u.current && <Badge>{t("detail.replaced")}</Badge>}
                        </div>
                      </td>
                      <td className="p-3 align-top">
                        <div className="flex flex-wrap items-center gap-2">
                          <bdi dir="ltr" className="font-semibold">
                            {u.valueText}
                          </bdi>
                          {u.numerator !== null && (
                            <span className="text-muted-foreground">
                              {t("detail.fraction", {
                                numerator: u.numerator,
                                denominator: u.denominator,
                              })}
                            </span>
                          )}
                          {u.current && <TargetBadge met={u.met} />}
                        </div>
                      </td>
                      <td className="text-muted-foreground p-3 align-top">
                        {t("detail.rowsUsed", { used: u.denominator, total: u.rowsTotal })}
                        {u.skipped.noDate + u.skipped.notNumber > 0 && (
                          <span className="text-warning block">
                            {t("upload.skipped", {
                              count: u.skipped.noDate + u.skipped.notNumber,
                            })}
                          </span>
                        )}
                      </td>
                      <td className="p-3 align-top">
                        {u.fileName ? (
                          <a
                            href={getPathname({
                              href: `/records/uploads/${u.id}/download`,
                              locale,
                            })}
                            className="text-primary inline-flex items-center gap-1 break-all hover:underline"
                          >
                            <Download className="size-3 shrink-0" aria-hidden />
                            <bdi>{u.fileName}</bdi>
                          </a>
                        ) : null}
                        {u.entry !== "file" && (
                          <Badge className="block w-fit">{t(`detail.entry.${u.entry}`)}</Badge>
                        )}
                        <span className="text-muted-foreground block">
                          {formatDateTime(u.uploadedAt, locale)}
                        </span>
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <Card className="flex flex-col gap-4">
        <CardTitle>{t("detail.elementsTitle")}</CardTitle>
        <CardDescription>{t("detail.elementsHint")}</CardDescription>
        {source.elements.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("detail.noElements")}</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="source-elements">
            {source.elements.map((e) => (
              <li
                key={e.id}
                data-element={e.code}
                className="border-border flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm"
              >
                <span>
                  <bdi dir="ltr" className="font-mono font-medium">
                    {e.code}
                  </bdi>{" "}
                  {name(e.titleAr, e.titleEn)}
                </span>
                {source.canManage && (
                  <RecordActionButton
                    fields={{ sourceId: source.id, elementId: e.id, linked: "false" }}
                    label={t("detail.removeElement")}
                    action={setSourceElementAction}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {source.canManage && elementChoices.length > 0 && (
          <LinkElementForm
            sourceId={source.id}
            elements={elementChoices.map((e) => ({
              value: e.id,
              label: `${e.code} · ${name(e.titleAr, e.titleEn)}`,
            }))}
            action={setSourceElementAction}
          />
        )}
      </Card>

      {options && (
        <Card className="flex flex-col gap-4">
          <CardTitle>{t("detail.settingsTitle")}</CardTitle>
          <SourceForm
            sourceId={source.id}
            initial={{
              nameAr: source.nameAr ?? "",
              nameEn: source.nameEn ?? "",
              departmentId: source.departmentId ?? "",
              frequency: source.frequency,
              method: source.method,
              target: source.target
                ? String(
                    source.method === "share"
                      ? Math.round(source.target.value * 10_000) / 100
                      : source.target.value,
                  )
                : "",
              targetDirection: source.target?.direction ?? "atLeast",
              input: source.input,
            }}
            departments={options.departments.map((d) => ({
              value: d.id,
              label: name(d.nameAr, d.nameEn),
            }))}
            nameLimit={recordLimits.name}
            action={updateSourceAction}
          />
        </Card>
      )}

      {source.canManage && (
        <Card className="flex flex-col gap-3">
          <CardTitle>{t("detail.archiveTitle")}</CardTitle>
          <CardDescription>{t("detail.archiveHint")}</CardDescription>
          <RecordActionButton
            fields={{ sourceId: source.id }}
            label={t("detail.archive")}
            variant="outline"
            action={archiveSourceAction}
          />
        </Card>
      )}
    </>
  );
}
