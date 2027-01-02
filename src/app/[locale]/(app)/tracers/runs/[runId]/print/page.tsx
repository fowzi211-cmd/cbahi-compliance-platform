import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { Suspense } from "react";
import { Pending } from "@/components/ui/pending";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate } from "@/lib/dates";
import { env } from "@/lib/env";
import { requireAppContext } from "@/lib/session";
import { localized } from "@/modules/standards/service";
import { getRun } from "@/modules/tracers/service";
import { PrintButton } from "@/modules/tracers/ui/PrintButton";

// The paper form of a tracer run, for a floor where a phone is not at hand. It lists the
// run's own sample (drawn when the run started), so the paper and the screen always ask
// about the same elements. Its QR code opens this run, so whoever walked it on paper
// records the results in the platform afterwards; the paper stays with the department.

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/tracers/runs/[runId]/print">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "nav" });
  return { title: t("tracers") };
}

export default async function TracerPrintPage({
  params,
}: PageProps<"/[locale]/tracers/runs/[runId]/print">) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 print:max-w-none">
      <Suspense fallback={<Pending />}>
        <PrintBody locale={locale as Locale} params={params} />
      </Suspense>
    </div>
  );
}

async function PrintBody({
  locale,
  params,
}: {
  locale: Locale;
  params: Promise<{ runId: string }>;
}) {
  const t = await getTranslations({ locale, namespace: "tracers" });
  const tEvidence = await getTranslations({ locale, namespace: "assessments.evidenceKinds" });
  const ctx = await requireAppContext(locale);
  const { runId } = await params;
  const view = await getRun(ctx.access, runId);
  if (!view || view.sheet.assessment.facilityId !== ctx.facilityId) notFound();
  const { sheet } = view;
  const name = (ar: string | null, en: string | null) => localized(locale, ar, en).text;
  const elements = sheet.chapters.flatMap((c) => c.standards.flatMap((s) => s.elements));
  const esrLevels = new Set(sheet.esrAllowedLevels);
  const runUrl = `${env().APP_URL}/${locale}/tracers/runs/${runId}`;
  const qr = await QRCode.toDataURL(runUrl, { margin: 1, width: 160 });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/tracers/runs/${runId}`} className="text-primary text-sm hover:underline">
          {t("print.back")}
        </Link>
        <PrintButton label={t("print.print")} />
      </div>
      <p className="text-muted-foreground text-sm print:hidden">{t("print.intro")}</p>

      <article className="flex flex-col gap-4 text-sm" data-testid="tracer-paper">
        <header className="border-border flex items-start justify-between gap-4 border-b pb-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-bold">
              {t("run.title", { name: name(view.template.nameAr, view.template.nameEn) })}
            </h1>
            <p>
              {view.template.department
                ? name(view.template.department.nameAr, view.template.department.nameEn)
                : t("print.wholeFacility")}
              {" · "}
              {t("print.started", {
                date: formatDate(view.run.startedAt, locale, { style: "medium" }),
              })}
            </p>
            <p className="text-muted-foreground">{t("print.sample", { count: elements.length })}</p>
          </div>
          <figure className="flex w-32 shrink-0 flex-col items-center gap-1 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL */}
            <img src={qr} alt={t("print.qrAlt")} width={112} height={112} className="bg-white" />
            <figcaption className="text-muted-foreground text-xs">
              {t("print.qrCaption")}
            </figcaption>
          </figure>
        </header>

        <p className="font-medium">{t("print.noPatients")}</p>

        <ol className="flex flex-col gap-3">
          {elements.map((element, index) => (
            <li
              key={element.id}
              data-element={element.code}
              className="border-border flex break-inside-avoid flex-col gap-2 rounded-md border p-3"
            >
              <p className="font-medium">
                <span>{index + 1}. </span>
                <bdi dir="ltr" className="font-mono">
                  {element.code}
                </bdi>{" "}
                {name(element.titleAr, element.titleEn)}
                {element.isEsr ? <span className="ms-2 text-xs">({t("run.esr")})</span> : null}
              </p>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {sheet.scale
                  .filter((level) => !element.isEsr || esrLevels.has(level.code))
                  .map((level) => (
                    <span key={level.code} className="inline-flex items-center gap-1">
                      <span aria-hidden className="border-foreground inline-block size-4 border" />
                      {name(level.labelAr, level.labelEn) || level.code}
                    </span>
                  ))}
              </div>
              <div className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1">
                <span>{t("run.how")}:</span>
                {(["observation", "interview", "record_review"] as const).map((kind) => (
                  <span key={kind} className="inline-flex items-center gap-1">
                    <span aria-hidden className="border-foreground inline-block size-3 border" />
                    {tEvidence(kind)}
                  </span>
                ))}
              </div>
              <p className="text-muted-foreground">{t("run.note")}:</p>
              <div aria-hidden className="border-foreground/40 h-6 border-b border-dashed" />
              <div aria-hidden className="border-foreground/40 h-6 border-b border-dashed" />
            </li>
          ))}
        </ol>

        <footer className="grid break-inside-avoid gap-4 pt-2 sm:grid-cols-3 print:grid-cols-3">
          {(["walkedBy", "signature", "date"] as const).map((key) => (
            <p key={key} className="flex flex-col gap-6">
              <span>{t(`print.${key}`)}</span>
              <span aria-hidden className="border-foreground border-b" />
            </p>
          ))}
        </footer>
      </article>
    </>
  );
}
