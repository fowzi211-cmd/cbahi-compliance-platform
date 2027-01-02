import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Pending } from "@/components/ui/pending";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { requireAppContext } from "@/lib/session";
import { getRecordSourceOptions, listRecordSources, recordLimits } from "@/modules/records/service";
import { TargetBadge } from "@/modules/records/ui/Badges";
import { periodLabel } from "@/modules/records/ui/period";
import { SourceForm } from "@/modules/records/ui/SourceForm";
import { localized } from "@/modules/standards/service";
import { createSourceAction } from "./actions";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/records">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "nav" });
  return { title: t("records") };
}

export default async function RecordsPage({ params }: PageProps<"/[locale]/records">) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations("records.list");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold sm:text-3xl">{t("title")}</h1>
        <p className="text-muted-foreground max-w-prose">{t("intro")}</p>
      </div>
      <Suspense fallback={<Pending />}>
        <RecordsBody locale={locale as Locale} />
      </Suspense>
    </div>
  );
}

async function RecordsBody({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "records" });
  const ctx = await requireAppContext(locale);
  const [{ sources }, options] = await Promise.all([
    listRecordSources(ctx.access, ctx.facilityId),
    getRecordSourceOptions(ctx.access, ctx.facilityId),
  ]);
  const name = (ar: string | null, en: string | null) => localized(locale, ar, en).text;

  return (
    <>
      {sources.length === 0 ? (
        <Card>
          <CardDescription>{t("list.empty")}</CardDescription>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="source-list">
          {await Promise.all(
            sources.map(async (s) => (
              <li key={s.id} data-source={s.id}>
                <Card className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-1">
                      <h2 className="text-lg font-semibold" dir="auto">
                        {name(s.nameAr, s.nameEn)}
                      </h2>
                      <CardDescription>
                        {s.department
                          ? name(s.department.nameAr, s.department.nameEn)
                          : t("form.wholeFacility")}
                        {" · "}
                        {t(`form.${s.frequency}`)}
                        {" · "}
                        {t("list.elements", { count: s.elements.length })}
                      </CardDescription>
                    </div>
                    {s.latest && <TargetBadge met={s.latest.met} />}
                  </div>
                  <p className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <span>
                      {s.latest
                        ? t.rich("list.latest", {
                            bdi: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
                            period: await periodLabel(
                              locale,
                              s.latest.periodStart,
                              s.latest.periodEnd,
                            ),
                            value: s.latest.valueText,
                          })
                        : s.mapping || s.input === "paper"
                          ? t("list.noUploads")
                          : t("list.notMapped")}
                    </span>
                    {s.targetText && (
                      <span>
                        {t.rich(`list.target.${s.target!.direction}`, {
                          target: s.targetText,
                          bdi: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
                        })}
                      </span>
                    )}
                    {s.overdue && (
                      <span className="text-warning">
                        {t("list.overdue", {
                          period: await periodLabel(locale, s.overdue.start, s.overdue.end),
                        })}
                      </span>
                    )}
                  </p>
                  <div>
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/records/${s.id}`}>{t("list.open")}</Link>
                    </Button>
                  </div>
                </Card>
              </li>
            )),
          )}
        </ul>
      )}

      {options && (
        <Card className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>{t("list.newTitle")}</CardTitle>
            <CardDescription>{t("list.newIntro")}</CardDescription>
          </div>
          <SourceForm
            departments={options.departments.map((d) => ({
              value: d.id,
              label: name(d.nameAr, d.nameEn),
            }))}
            nameLimit={recordLimits.name}
            action={createSourceAction}
          />
        </Card>
      )}
    </>
  );
}
