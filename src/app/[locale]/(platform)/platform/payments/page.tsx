import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Field, FieldHint, Input, Label, Select } from "@/components/ui/input";
import { Pending } from "@/components/ui/pending";
import type { Locale } from "@/i18n/routing";
import { formatDateTime } from "@/lib/dates";
import { requirePlatformAdmin } from "@/lib/session";
import {
  gatewayFields,
  getPaymentSettings,
  paymentModes,
  type GatewayView,
} from "@/modules/payments/service";
import { saveGatewayAction, setGatewayEnabledAction } from "./actions";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/platform/payments">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "platform.payments" });
  return { title: t("title") };
}

export default async function PaymentsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/platform/payments">) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations("platform.payments");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold sm:text-3xl">{t("title")}</h1>
        <p className="text-muted-foreground max-w-prose">{t("intro")}</p>
      </div>
      <Suspense fallback={<Pending />}>
        <Gateways locale={locale as Locale} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

type Query = Record<string, string | string[] | undefined>;
const one = (query: Query, key: string) => (typeof query[key] === "string" ? query[key] : null);

async function Gateways({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: Promise<Query>;
}) {
  const t = await getTranslations({ locale, namespace: "platform.payments" });
  const user = await requirePlatformAdmin(locale);
  const settings = await getPaymentSettings({ userId: user.id, isPlatformAdmin: true });
  const query = await searchParams;
  const enabled = settings.gateways.find((g) => g.enabled);

  return (
    <>
      {!settings.secretsKeyConfigured && (
        <Alert tone="danger" data-testid="secrets-key-missing">
          {t("secretsKeyMissing")}
        </Alert>
      )}
      <Alert tone={enabled ? "success" : "info"} data-testid="payments-status">
        {enabled
          ? t("status.enabled", {
              provider: t(`providers.${enabled.provider}.name`),
              mode: t(`modes.${enabled.mode}`),
            })
          : t("status.none")}
      </Alert>
      {settings.gateways.map((gateway) => (
        <GatewayCard key={gateway.provider} locale={locale} gateway={gateway} query={query} />
      ))}
      <p className="text-muted-foreground text-sm">{t("notYetCharging")}</p>
    </>
  );
}

async function GatewayCard({
  locale,
  gateway,
  query,
}: {
  locale: Locale;
  gateway: GatewayView;
  query: Query;
}) {
  const t = await getTranslations({ locale, namespace: "platform.payments" });
  const { provider } = gateway;
  const mine = one(query, "gateway") === provider;
  const error = mine ? one(query, "error") : null;
  const done = one(query, "done") === provider;
  // Problems from the last save of this card, else what still stops it from being enabled.
  const sent = mine
    ? (one(query, "fields") ?? "")
        .split(",")
        .filter(Boolean)
        .map((p) => p.split(":") as [string, string])
    : [];
  const problems = new Map<string, string>(
    sent.length > 0 ? sent : gateway.problems.map((p) => [p.field, p.code]),
  );
  const errorKey = `errors.${error}` as "errors.invalid";
  const fields = Object.entries(gatewayFields[provider]);

  return (
    <Card
      id={`gateway-${provider}`}
      className="flex scroll-mt-24 flex-col gap-4"
      data-testid={`gateway-${provider}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <CardTitle>{t(`providers.${provider}.name`)}</CardTitle>
          <CardDescription>{t(`providers.${provider}.about`)}</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={gateway.mode === "live" ? "warning" : "default"}>
            {t(`modes.${gateway.mode}`)}
          </Badge>
          <Badge variant={gateway.enabled ? "success" : "default"} data-testid="gateway-state">
            {gateway.enabled ? t("enabled") : t("disabled")}
          </Badge>
        </div>
      </div>

      {error && <Alert tone="danger">{t(t.has(errorKey) ? errorKey : "errors.invalid")}</Alert>}
      {done && <Alert tone="success">{t("saved")}</Alert>}
      {gateway.secretsUnreadable && <Alert tone="danger">{t("errors.secretsUnreadable")}</Alert>}

      <form action={saveGatewayAction} className="flex flex-col gap-4">
        <input type="hidden" name="provider" value={provider} />
        <Field>
          <Label htmlFor={`${provider}-mode`}>{t("mode")}</Label>
          <Select
            id={`${provider}-mode`}
            name="mode"
            defaultValue={gateway.mode}
            aria-describedby={`${provider}-mode-hint`}
          >
            {paymentModes.map((m) => (
              <option key={m} value={m}>
                {t(`modes.${m}`)}
              </option>
            ))}
          </Select>
          <FieldHint id={`${provider}-mode-hint`}>{t("modeHint")}</FieldHint>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(([name, spec]) => {
            const id = `${provider}-${name}`;
            const masked = spec.secret ? gateway.secrets[name] : null;
            const problem = problems.get(name);
            const label = t(`fields.${provider}.${name}` as "fields.moyasar.publishableKey");
            return (
              <Field key={name}>
                <Label htmlFor={id}>
                  {label}
                  {!spec.required && (
                    <span className="text-muted-foreground font-normal"> ({t("optional")})</span>
                  )}
                </Label>
                <Input
                  id={id}
                  name={name}
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  type={spec.secret ? "password" : "text"}
                  defaultValue={spec.secret ? "" : (gateway.publicValues[name] ?? "")}
                  placeholder={masked ?? undefined}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={`${id}-hint`}
                />
                <FieldHint id={`${id}-hint`} className={problem ? "text-danger" : undefined}>
                  {problem
                    ? t(`problems.${problem}` as "problems.missing")
                    : spec.secret
                      ? masked
                        ? t("secretStored", { last: masked })
                        : t("secretNotSet")
                      : t(`hints.${provider}.${name}` as "hints.moyasar.publishableKey")}
                </FieldHint>
                {spec.secret && masked && !spec.required && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name={`clear-${name}`} />
                    {t("clearSecret")}
                  </label>
                )}
              </Field>
            );
          })}
        </div>
        <FieldHint>{t("secretsHint")}</FieldHint>
        <div>
          <Button type="submit">{t("save")}</Button>
        </div>
      </form>

      <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p className="text-muted-foreground text-sm">
          {gateway.updatedAt
            ? t("updatedAt", { date: formatDateTime(gateway.updatedAt, locale) })
            : t("neverSaved")}
        </p>
        <form action={setGatewayEnabledAction}>
          <input type="hidden" name="provider" value={provider} />
          <input type="hidden" name="enabled" value={gateway.enabled ? "false" : "true"} />
          <Button
            type="submit"
            variant={gateway.enabled ? "outline" : "default"}
            disabled={!gateway.enabled && gateway.problems.length > 0}
          >
            {gateway.enabled ? t("disable") : t("enable")}
          </Button>
        </form>
      </div>
      {!gateway.enabled && gateway.problems.length > 0 && (
        <FieldHint>{t("cannotEnableYet")}</FieldHint>
      )}
    </Card>
  );
}
