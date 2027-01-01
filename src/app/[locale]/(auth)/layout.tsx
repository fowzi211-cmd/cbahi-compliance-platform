import { ClipboardCheck, FileCheck2, ShieldCheck, Workflow } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { LocaleSwitcher } from "@/components/shell/locale-switcher";
import type { Locale } from "@/i18n/routing";

// Sign-in, sign-up, MFA enrolment, invitations and first-time setup: no app navigation.
// On wide screens a brand panel sits beside the form and says, in a facility's own terms,
// what the platform is for; on phones only the form shows, so staff on shift sign in fast.
export default async function AuthLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations({ locale: locale as Locale });
  const points = [
    { icon: ClipboardCheck, key: "assess" },
    { icon: FileCheck2, key: "evidence" },
    { icon: Workflow, key: "capa" },
  ] as const;

  return (
    <div className="flex min-h-dvh">
      <aside
        aria-label={t("auth.brand.label")}
        className="from-primary relative hidden w-[44%] max-w-xl flex-col justify-between overflow-hidden bg-gradient-to-b to-[#063f37] p-10 text-white lg:flex"
      >
        {/* Decorative rings; purely visual. */}
        <div
          aria-hidden
          className="pointer-events-none absolute -end-24 -top-24 size-80 rounded-full border-[40px] border-white/5"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -start-16 bottom-24 size-56 rounded-full border-[28px] border-white/5"
        />
        <div className="relative flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-white/15 text-xl font-bold">
            {t("common.appName").charAt(0)}
          </span>
          <span className="text-2xl font-bold">{t("common.appName")}</span>
        </div>
        <div className="relative flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            <h2 className="text-3xl leading-snug font-bold">{t("auth.brand.headline")}</h2>
            <p className="text-lg text-white/80">{t("auth.brand.lead")}</p>
          </div>
          <ul className="flex flex-col gap-4">
            {points.map(({ icon: Icon, key }) => (
              <li key={key} className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-white/10">
                  <Icon aria-hidden className="size-5" />
                </span>
                <span className="pt-1.5 text-white/90">{t(`auth.brand.points.${key}`)}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative flex items-center gap-2 text-sm text-white/70">
          <ShieldCheck aria-hidden className="size-4 shrink-0" />
          {t("auth.brand.security")}
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between px-4 sm:px-8">
          <span className="text-primary text-xl font-bold lg:invisible">{t("common.appName")}</span>
          {/* Reads the current path, which is request data on pages like /invite/[token]. */}
          <Suspense>
            <LocaleSwitcher />
          </Suspense>
        </header>
        <main
          id="main"
          className="flex flex-1 items-start justify-center px-4 pt-6 pb-12 sm:pt-12 lg:items-center lg:pt-0"
        >
          <div className="w-full max-w-md">{children}</div>
        </main>
      </div>
    </div>
  );
}
