"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formErrorCode } from "@/lib/form-errors";
import { requirePlatformAdmin } from "@/lib/session";
import {
  GatewayFieldsError,
  gatewayFields,
  paymentProviders,
  saveGateway,
  setGatewayEnabled,
  type PaymentActor,
} from "@/modules/payments/service";

// Payment gateway settings. Each form comes back to the page with `?error=<code>` (and, for
// field problems, `&fields=<field>:<code>,…`) or `?done=1`, so the page needs no client code.
// Secrets are never put in the URL: only field names and problem codes are.

async function change(provider: string, run: (actor: PaymentActor) => Promise<unknown>) {
  const locale = (await getLocale()) as Locale;
  const user = await requirePlatformAdmin(locale);
  const back = "/platform/payments";
  const anchor = `#gateway-${provider}`;
  let target = `${back}?done=${provider}${anchor}`;
  try {
    await run({ userId: user.id, isPlatformAdmin: user.isPlatformAdmin });
  } catch (error) {
    const code = encodeURIComponent(formErrorCode(error));
    const fields =
      error instanceof GatewayFieldsError
        ? `&fields=${encodeURIComponent(error.problems.map((p) => `${p.field}:${p.code}`).join(","))}`
        : "";
    target = `${back}?error=${code}&gateway=${provider}${fields}${anchor}`;
  }
  revalidatePath("/[locale]/platform/payments", "page");
  redirect({ href: target, locale });
}

const providerOf = (form: FormData) => {
  const parsed = z.enum(paymentProviders).safeParse(form.get("provider"));
  return parsed.success ? parsed.data : null;
};

export async function saveGatewayAction(form: FormData) {
  const provider = providerOf(form);
  if (!provider) return;
  const names = Object.keys(gatewayFields[provider]);
  await change(provider, (actor) =>
    saveGateway(actor, {
      provider,
      mode: String(form.get("mode") ?? "") as "test" | "live",
      values: Object.fromEntries(names.map((n) => [n, String(form.get(n) ?? "")])),
      clear: names.filter((n) => form.get(`clear-${n}`) === "on"),
    }),
  );
}

export async function setGatewayEnabledAction(form: FormData) {
  const provider = providerOf(form);
  if (!provider) return;
  await change(provider, (actor) =>
    setGatewayEnabled(actor, provider, form.get("enabled") === "true"),
  );
}
