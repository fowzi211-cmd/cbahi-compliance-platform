import { withTenant, type TenantContext } from "@/lib/db";
import { toRiyadhDay } from "@/lib/dates";
import { notify, type NoticeInput } from "@/modules/notifications/service";
import { listRoleHolders } from "@/modules/tenancy/service";
import { overduePeriod } from "./domain/measure";
import * as repo from "./repo";

const toDay = (value: Date) => value.toISOString().slice(0, 10);

/**
 * Chases the last period's file once it is overdue (a few days' grace after the period
 * ends): the department's heads for a department's log, otherwise the quality managers.
 * Each person is reminded once per period. Returns how many notices are new.
 */
export async function runRecordReminders(tenantId: string, now: Date) {
  const ctx: TenantContext = { tenantId, userId: null };
  const today = toRiyadhDay(now);
  return withTenant(ctx, async (tx) => {
    const [sources, uploaded] = await Promise.all([
      repo.listActiveSources(tx, tenantId),
      repo.listUploadedPeriods(tx, tenantId),
    ]);
    const notices: NoticeInput[] = [];
    for (const source of sources) {
      const period = overduePeriod(
        {
          frequency: source.frequency,
          createdOn: toRiyadhDay(source.createdAt),
          uploadedStarts: uploaded
            .filter((u) => u.sourceId === source.id)
            .map((u) => toDay(u.periodStart)),
        },
        today,
      );
      if (!period) continue;
      let people = source.departmentId
        ? await listRoleHolders(
            tx,
            ctx,
            source.facilityId,
            ["department_head"],
            source.departmentId,
          )
        : [];
      // A department with no head of its own falls to the quality team.
      if (people.length === 0) {
        people = await listRoleHolders(tx, ctx, source.facilityId, ["quality_manager"]);
      }
      for (const userId of people) {
        notices.push({
          facilityId: source.facilityId,
          userId,
          type: "recordUploadDue",
          dedupeKey: `record:${source.id}:${period.start}:due`,
          payload: {
            sourceId: source.id,
            nameAr: source.nameAr,
            nameEn: source.nameEn,
            periodStart: period.start,
            periodEnd: period.end,
          },
        });
      }
    }
    return notify(tx, ctx, notices);
  });
}
