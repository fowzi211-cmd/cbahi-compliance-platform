import { createHash } from "node:crypto";
import { templateHeaders } from "@/modules/records/service";

// Fictional logs for the demo tenant's record sources: the kind of export a small facility's
// local systems produce (a maintenance register, an observation sheet, a clinic queue, a
// pharmacy check list). Every row is made up and names no patient and no person; the values
// are drawn from a fixed hash so the seed tells the same story on every run.

type DemoDepartment =
  "administration" | "infection_control" | "outpatient" | "pharmacy" | "nursing";
type Uploader = "quality" | "infectionHead" | "pharmacyHead" | "nursingHead";

export type DemoRecordSource = {
  key: string;
  nameAr: string;
  nameEn: string;
  department: DemoDepartment;
  method: "share" | "count" | "average";
  target: number;
  targetDirection: "atLeast" | "atMost";
  uploader: Uploader;
  /**
   * How the columns are set: from a sample of the system's export, or the platform's
   * template with its entries (`matchValues` first, then `otherValues`).
   */
  setup: "sample" | "template";
  otherValues?: string[];
  headers: string[];
  valueColumn: string;
  dateColumn: string;
  matchValues: string[];
  /** One row of the export for the n-th entry on `day` ("YYYY-MM-DD") of month `month`. */
  row: (day: string, n: number, month: number) => string[];
  rowsPerMonth: number;
};

/** A number in [0, 1) fixed by its inputs. */
function draw(...parts: (string | number)[]) {
  const hex = createHash("sha256").update(parts.join(":")).digest("hex").slice(0, 8);
  return Number.parseInt(hex, 16) / 0x1_0000_0000;
}

const dayFirst = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

export const demoRecordSources: DemoRecordSource[] = [
  {
    key: "maintenance",
    nameAr: "سجل الصيانة الوقائية للأجهزة (تجريبي)",
    nameEn: "Equipment preventive maintenance log (demo)",
    department: "administration",
    method: "share",
    target: 95,
    targetDirection: "atLeast",
    uploader: "quality",
    setup: "sample",
    headers: ["Work order", "Equipment", "Due date", "Status"],
    valueColumn: "Status",
    dateColumn: "Due date",
    matchValues: ["Completed"],
    rowsPerMonth: 24,
    row: (day, n, month) => [
      `DEMO-WO-${month}${String(n).padStart(2, "0")}`,
      `DEMO-EQ-${String(1 + (n % 12)).padStart(2, "0")}`,
      day,
      draw("pm", day, n) < 0.96 ? "Completed" : "Overdue",
    ],
  },
  {
    key: "handHygiene",
    nameAr: "ملاحظات نظافة اليدين (تجريبي)",
    nameEn: "Hand hygiene observations (demo)",
    department: "infection_control",
    method: "share",
    target: 90,
    targetDirection: "atLeast",
    uploader: "infectionHead",
    setup: "sample",
    headers: ["التاريخ", "الوحدة", "الفئة", "النتيجة"],
    valueColumn: "النتيجة",
    dateColumn: "التاريخ",
    matchValues: ["ملتزم"],
    rowsPerMonth: 40,
    // Compliance hovers near the target; the fourth month dips well below it, so the
    // below-target notice has something to show.
    row: (day, n, month) => [
      day,
      ["العيادات", "التمريض", "المختبر"][n % 3]!,
      ["طبيب", "ممرض", "فني"][n % 3]!,
      draw("hh", day, n) < (month === 4 ? 0.82 : 0.94) ? "ملتزم" : "غير ملتزم",
    ],
  },
  {
    key: "waiting",
    nameAr: "متوسط انتظار العيادات بالدقائق (تجريبي)",
    nameEn: "Outpatient average waiting time, minutes (demo)",
    department: "outpatient",
    method: "average",
    target: 30,
    targetDirection: "atMost",
    uploader: "quality",
    setup: "sample",
    headers: ["Visit date", "Clinic", "Wait (min)"],
    valueColumn: "Wait (min)",
    dateColumn: "Visit date",
    matchValues: [],
    rowsPerMonth: 60,
    // Day-first dates, as many local systems write them.
    row: (day, n) => [
      dayFirst(day),
      ["DEMO-GP", "DEMO-DENT", "DEMO-PED"][n % 3]!,
      String(Math.round(12 + draw("wait", day, n) * 30)),
    ],
  },
  {
    key: "expired",
    nameAr: "أصناف منتهية الصلاحية في فحص الصيدلية (تجريبي)",
    nameEn: "Expired items found in pharmacy checks (demo)",
    department: "pharmacy",
    method: "count",
    target: 0,
    targetDirection: "atMost",
    uploader: "pharmacyHead",
    // The pharmacy has no system for its shelf checks, so it fills the platform's template.
    setup: "template",
    headers: [templateHeaders.date, templateHeaders.result, templateHeaders.note],
    valueColumn: templateHeaders.result,
    dateColumn: templateHeaders.date,
    matchValues: ["منتهي الصلاحية"],
    otherValues: ["سليم"],
    rowsPerMonth: 30,
    row: (day, n) => [
      day,
      draw("exp", day, n) < 0.02 ? "منتهي الصلاحية" : "سليم",
      `DEMO-SHELF-${String.fromCharCode(65 + (n % 6))}`,
    ],
  },
];

/**
 * A paper log: the nursing fridge-temperature sheet, read twice a day and signed. Its head
 * counts the readings in range each month and, most months, photographs the signed page.
 */
export const demoPaperSource = {
  nameAr: "سجل حرارة ثلاجة الأدوية الورقي (تجريبي)",
  nameEn: "Medicine fridge temperature sheet, paper (demo)",
  department: "nursing" as const,
  target: 95,
  /** The month's figures: readings in range out of readings taken, and whether a photo. */
  month(periodStart: string, month: number) {
    const days = daysOf(periodStart).length;
    const taken = 2 * days - Math.floor(draw("fridge-missed", periodStart) * 3);
    const out = Math.floor(draw("fridge-out", periodStart) * (month === 3 ? 8 : 3));
    return { numerator: taken - out, denominator: taken, photo: month !== 2 };
  },
};

// A tiny PNG standing in for the photo of the signed page (a real one is a phone picture).
export const demoPagePhoto = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** Days of the month that starts on `periodStart` ("YYYY-MM-01"). */
function daysOf(periodStart: string) {
  const start = Date.parse(`${periodStart}T00:00:00Z`);
  const days: string[] = [];
  for (let t = start; ; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day.slice(0, 7) !== periodStart.slice(0, 7)) break;
    days.push(day);
  }
  return days;
}

const csvCell = (value: string) =>
  /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The month's export as a UTF-8 CSV file, the way a local system would hand it over. */
export function demoRecordFile(source: DemoRecordSource, periodStart: string, month: number) {
  const days = daysOf(periodStart);
  const lines = [source.headers];
  for (let n = 0; n < source.rowsPerMonth; n++) {
    lines.push(source.row(days[Math.floor((n * days.length) / source.rowsPerMonth)]!, n, month));
  }
  const text = `${lines.map((cells) => cells.map(csvCell).join(",")).join("\n")}\n`;
  return {
    name: `${source.key}-${periodStart.slice(0, 7)}.csv`,
    bytes: new TextEncoder().encode(text),
  };
}
