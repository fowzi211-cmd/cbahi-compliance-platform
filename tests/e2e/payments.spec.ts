import { execFileSync } from "node:child_process";
import { expect, expectAccessible, signUpOwner, test } from "./fixtures";

// Payment gateway settings: the platform admin enters Moyasar test keys, sees the secret only
// masked, is refused live mode with test keys, then enables and turns off the gateway. The
// settings are global, so this spec leaves no gateway enabled. Fictional keys only.
test("the platform admin sets up and enables a payment gateway", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const admin = await signUpOwner(page, baseURL!);
  execFileSync("pnpm", ["--silent", "platform:admin", admin.email], { stdio: "pipe" });

  await page.goto("/ar/platform/payments");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("بوابة الدفع");
  const card = page.getByTestId("gateway-moyasar");

  // Live mode with test keys is refused and points at both keys.
  await card.getByLabel("الوضع").selectOption("live");
  await card.getByLabel("المفتاح المنشور").fill("pk_test_DEMO0000000001");
  await card.getByLabel("المفتاح السري").fill("sk_test_DEMO0000004321");
  await card.getByRole("button", { name: "حفظ" }).click();
  await expect(card.getByText("بعض القيم غير صحيحة")).toBeVisible();
  await expect(card.getByText("هذا المفتاح للوضع الآخر.")).toHaveCount(2);

  // Test mode saves; the secret comes back masked, never in the page.
  await card.getByLabel("الوضع").selectOption("test");
  await card.getByLabel("المفتاح المنشور").fill("pk_test_DEMO0000000001");
  await card.getByLabel("المفتاح السري").fill("sk_test_DEMO0000004321");
  await card.getByRole("button", { name: "حفظ" }).click();
  await expect(card.getByText("تم الحفظ.")).toBeVisible();
  await expect(card.getByText("محفوظ (ينتهي بـ ••••4321)")).toBeVisible();
  expect(await page.content()).not.toContain("sk_test_DEMO0000004321");

  await card.getByRole("button", { name: "تفعيل" }).click();
  await expect(page.getByTestId("payments-status")).toContainText("ميسّر");
  await expect(card.getByTestId("gateway-state")).toHaveText("مفعّلة");
  await expectAccessible(page);

  await card.getByRole("button", { name: "إيقاف" }).click();
  await expect(card.getByTestId("gateway-state")).toHaveText("متوقفة");
});

test("the payment settings read in English", async ({ page, baseURL }) => {
  const admin = await signUpOwner(page, baseURL!);
  execFileSync("pnpm", ["--silent", "platform:admin", admin.email], { stdio: "pipe" });
  await page.goto("/en/platform/payments");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payment gateway");
  await expect(page.getByTestId("gateway-hyperpay")).toContainText("Entity id: mada");
  await expectAccessible(page);
});
