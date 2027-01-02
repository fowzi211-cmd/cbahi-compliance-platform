import { getTranslations } from "next-intl/server";
import { routing, type Locale } from "@/i18n/routing";
import { DomainError, ForbiddenError } from "@/lib/errors";
import { requireAppContext } from "@/lib/session";
import { getRecordTemplate } from "@/modules/records/service";
import { localized } from "@/modules/standards/service";

// The source's Excel template, built on request for whoever may upload to the source.
// It holds no data, only the source's columns and instructions in the reader's language.
export async function GET(
  _: Request,
  { params }: RouteContext<"/[locale]/records/[sourceId]/template">,
) {
  const { locale, sourceId } = await params;
  const lang = (routing.locales as readonly string[]).includes(locale)
    ? (locale as Locale)
    : routing.defaultLocale;
  const ctx = await requireAppContext(lang);
  const t = await getTranslations({ locale: lang, namespace: "records.template.file" });
  let bytes: Uint8Array;
  try {
    bytes = await getRecordTemplate(ctx.access, sourceId, (source) => ({
      sheet: t("sheet"),
      instructionsSheet: t("instructionsSheet"),
      instructions: [
        t("title", { name: localized(lang, source.nameAr, source.nameEn).text }),
        t("line1"),
        t("line2"),
        t("line3"),
        t("line4"),
      ],
    }));
  } catch (error) {
    if (error instanceof DomainError || error instanceof ForbiddenError) {
      return new Response("Not found", { status: 404 });
    }
    throw error;
  }
  return new Response(bytes as BodyInit, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="record-template-${sourceId.slice(0, 8)}.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
