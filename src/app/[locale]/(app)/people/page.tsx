import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Clock, MailPlus, UserPlus, Users } from "lucide-react";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Pending } from "@/components/ui/pending";
import type { Locale } from "@/i18n/routing";
import { formatDate } from "@/lib/dates";
import { initials } from "@/lib/initials";
import { requireAppContext } from "@/lib/session";
import {
  allowed,
  assignableRoles,
  listDepartments,
  listFacilityMembers,
  invitationValidityDays,
  listOpenInvitations,
} from "@/modules/tenancy/service";
import { InviteForm } from "@/modules/tenancy/ui/InviteForm";
import { inviteAction, revokeInvitationAction } from "./actions";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/people">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "nav" });
  return { title: t("people") };
}

export default async function PeoplePage({ params }: PageProps<"/[locale]/people">) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations();

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold sm:text-3xl">{t("nav.people")}</h1>
        <p className="text-muted-foreground max-w-prose">{t("people.intro")}</p>
      </div>
      <Suspense fallback={<Pending />}>
        <PeopleBody locale={locale as Locale} />
      </Suspense>
    </div>
  );
}

async function PeopleBody({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale });
  const ctx = await requireAppContext(locale);
  const facilityId = ctx.facilityId;

  if (!allowed(ctx.access, "membership.manage", { facilityId })) {
    return (
      <Card>
        <CardDescription>{t("people.forbidden")}</CardDescription>
      </Card>
    );
  }

  const [members, invitations, departments] = await Promise.all([
    listFacilityMembers(ctx.access, facilityId),
    listOpenInvitations(ctx.access, facilityId),
    listDepartments(ctx.access, facilityId),
  ]);
  const departmentName = new Map(
    departments.map((d) => [d.id, locale === "ar" ? d.nameAr : d.nameEn]),
  );

  const departmentLabel = (id: string | null) =>
    id ? (departmentName.get(id) ?? "") : t("people.members.wholeFacility");
  const privileged = new Set<string>(["facility_owner", "quality_manager"]);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <div className="border-border bg-card flex items-center gap-3 rounded-lg border p-4">
          <span className="bg-primary/10 text-primary flex size-10 items-center justify-center rounded-full">
            <Users aria-hidden className="size-5" />
          </span>
          <div className="flex flex-col">
            <span className="text-muted-foreground text-sm">{t("people.stats.members")}</span>
            <span className="text-2xl font-bold tabular-nums" data-testid="people-member-count">
              {members.length}
            </span>
          </div>
        </div>
        <div className="border-border bg-card flex items-center gap-3 rounded-lg border p-4">
          <span className="bg-warning/10 text-warning flex size-10 items-center justify-center rounded-full">
            <MailPlus aria-hidden className="size-5" />
          </span>
          <div className="flex flex-col">
            <span className="text-muted-foreground text-sm">{t("people.stats.pending")}</span>
            <span className="text-2xl font-bold tabular-nums">{invitations.length}</span>
          </div>
        </div>
      </div>

      <Card className="flex flex-col gap-5">
        <div className="flex items-start gap-3">
          <span className="bg-primary text-primary-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
            <UserPlus aria-hidden className="size-5" />
          </span>
          <div className="flex flex-col gap-1">
            <CardTitle>{t("people.invite.title")}</CardTitle>
            <CardDescription>
              {t("people.invite.intro", { days: invitationValidityDays })}
            </CardDescription>
          </div>
        </div>
        <InviteForm
          facilityId={facilityId}
          roles={assignableRoles(ctx.access.actor, facilityId)}
          departments={departments.map((d) => ({ id: d.id, name: departmentName.get(d.id)! }))}
          action={inviteAction}
        />
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>{t("people.members.title")}</CardTitle>
        <div className="-mx-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>
                <th scope="col" className="px-6 py-2.5 text-start font-medium">
                  {t("people.members.person")}
                </th>
                <th scope="col" className="px-3 py-2.5 text-start font-medium">
                  {t("people.invite.role")}
                </th>
                <th scope="col" className="hidden px-6 py-2.5 text-start font-medium sm:table-cell">
                  {t("people.invite.department")}
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className="border-border border-t">
                  <td className="px-6 py-3">
                    <div className="flex items-center gap-3">
                      <span
                        aria-hidden
                        className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-full font-semibold"
                      >
                        {initials(m.user.name)}
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className="font-medium">
                          {m.user.name}
                          {m.user.id === ctx.access.actor.userId ? (
                            <span className="text-muted-foreground ms-2 text-xs font-normal">
                              {t("people.members.you")}
                            </span>
                          ) : null}
                        </span>
                        <bdi dir="ltr" className="text-muted-foreground text-start break-all">
                          {m.user.email}
                        </bdi>
                        {/* Phones have no room for the department column. */}
                        <span className="text-muted-foreground text-xs sm:hidden">
                          {departmentLabel(m.departmentId)}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 pe-6 sm:pe-3">
                    <Badge
                      variant={privileged.has(m.role) ? "success" : "default"}
                      data-testid={`role-${m.user.email}`}
                    >
                      {t(`roles.${m.role}`)}
                    </Badge>
                  </td>
                  <td className="text-muted-foreground hidden px-6 py-3 sm:table-cell">
                    {departmentLabel(m.departmentId)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>{t("people.invitations.title")}</CardTitle>
        {invitations.length === 0 ? (
          <CardDescription>{t("people.invitations.empty")}</CardDescription>
        ) : (
          <ul className="flex flex-col gap-3">
            {invitations.map((inv) => (
              <li
                key={inv.id}
                className="border-border flex flex-wrap items-center justify-between gap-3 border-t pt-3"
              >
                <div className="flex items-center gap-3">
                  <span className="bg-warning/10 text-warning flex size-9 shrink-0 items-center justify-center rounded-full">
                    <Clock aria-hidden className="size-4" />
                  </span>
                  <div className="flex flex-col">
                    <bdi dir="ltr" className="text-start font-medium">
                      {inv.email}
                    </bdi>
                    <span className="text-muted-foreground text-sm">
                      {t("people.invitations.details", {
                        role: t(`roles.${inv.role}`),
                        date: formatDate(inv.expiresAt, locale),
                      })}
                    </span>
                  </div>
                </div>
                <form action={revokeInvitationAction}>
                  <input type="hidden" name="invitationId" value={inv.id} />
                  <Button type="submit" variant="outline" size="sm">
                    {t("people.invitations.revoke")}
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
