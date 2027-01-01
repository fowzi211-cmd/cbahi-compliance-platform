import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";

/** Whether a figure met its target: on target, below it, or no target set. */
export async function TargetBadge({ met }: { met: boolean | null }) {
  const t = await getTranslations("records.badge");
  if (met === null) return <Badge>{t("noTarget")}</Badge>;
  return met ? (
    <Badge variant="success">{t("met")}</Badge>
  ) : (
    <Badge variant="danger">{t("notMet")}</Badge>
  );
}
