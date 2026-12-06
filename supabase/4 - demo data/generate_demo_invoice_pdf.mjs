// Demo Yodel self-billing invoice PDF for one week.
//
// Run from the project root:
//   node "supabase/4 - demo data/generate_demo_invoice_pdf.mjs"
//
// It asks for the week-beginning date and the invoice date (dd/mm/yyyy) and
// the random seed (Enter keeps DEMO_SEED if set, otherwise 20251201). The
// period is the week-beginning date plus six days.
//
// Writes _setup/YODEL_INVOICE_DEMO_<invoice no>.pdf. Nothing is uploaded and
// no database rows are touched.
//
// Layout, labels and company details follow the real Yodel invoice so the
// parser on the Finance Invoice Upload page can read it: header fields
// (Invoice No, Date, Payment Period, Supplier ID), Overall Payment Summary,
// Week Summary, Daily Breakdown and Manual Adjustments.
//
// Parser constraints the layout must keep:
//   - Every item on a visual row shares one baseline; rows are 12pt apart.
//   - In Daily Breakdown the tour wraps over two rows ("WB6" then "1"), and
//     the second row starts with that digit. A driver block never splits
//     across pages.
//   - Quantities read "<total> <qty padded to 3> @ <rate>"; unpaid parcels
//     get their own "@ 0.00" entry.
//   - "Payment Period :" must read "01 Dec 25 - 07 Dec 25" and "Date :" must
//     read "16 Dec 2025". The ordinal "1st Dec 25 to 7th Dec 25" style is only
//     for page headings, which the parser does not read.
//
// Drivers and tours are the ten demo drivers from demo_seed.sql
// (DX9001-DX9010 on WB61-WB70). Parcel counts come from a seeded generator;
// a different seed gives different figures.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const INVOICE_NO = "293418";
const DAYS = 7;
const DEFAULT_SEED = Number(process.env.DEMO_SEED ?? 20251201);
const OUT = join(root, "_setup", `YODEL_INVOICE_DEMO_${INVOICE_NO}.pdf`);

// Yodel rate card, in pence.
const RATE = {
  collections: 145,
  packet: 62,
  regular: 118,
};

const DRIVERS = [
  [1, "James", "Okafor"],
  [2, "Sophie", "Hughes"],
  [3, "Daniel", "Kowalski"],
  [4, "Aisha", "Rahman"],
  [5, "Liam", "Brennan"],
  [6, "Priya", "Patel"],
  [7, "Marcus", "Johnson"],
  [8, "Ewa", "Nowak"],
  [9, "Tom", "Fletcher"],
  [10, "Kwame", "Mensah"],
].map(([n, first, last]) => ({
  operator: `DX90${String(n).padStart(2, "0")}`,
  tour: `WB${60 + n}`,
  name: `${first} ${last}`,
}));

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

function parseDmy(input) {
  const m = input.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const valid = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return valid ? date : null;
}

// The line iterator buffers input, so answers piped in all at once are not lost.
const rl = createInterface({ input: stdin });
const lines = rl[Symbol.asyncIterator]();

async function ask(question) {
  stdout.write(question);
  const { value, done } = await lines.next();
  if (done) throw new Error("Input ended before all questions were answered.");
  if (!stdin.isTTY) stdout.write(`${value}\n`);
  return value;
}

async function askDate(question) {
  for (;;) {
    const date = parseDmy(await ask(question));
    if (date) return date;
    console.log("  Enter a real date as day/month/year, e.g. 01/12/2025.");
  }
}

async function askSeed(question, fallback) {
  for (;;) {
    const answer = (await ask(question)).trim();
    if (answer === "") return fallback;
    if (/^-?\d+$/.test(answer)) return Number(answer);
    console.log("  Enter a whole number, or press Enter for the default.");
  }
}

const weekStart = await askDate("Week-beginning date (dd/mm/yyyy): ");
const invoiceDate = await askDate("Invoice date (dd/mm/yyyy): ");
const seed = await askSeed(`Random seed [${DEFAULT_SEED}]: `, DEFAULT_SEED);
rl.close();

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(seed);
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const line = (sg, total, unpaid, rate) => ({
  sg,
  total,
  unpaid,
  rate,
  pence: (total - unpaid) * rate,
});

const days = [];
for (let d = 0; d < DAYS; d++) {
  const date = new Date(weekStart.getTime() + d * 86_400_000);
  const sunday = date.getUTCDay() === 0;
  const blocks = [];

  for (const driver of DRIVERS) {
    if (rand() < (sunday ? 0.5 : 0.1)) continue;

    const lines = [];
    if (rand() < 0.7) lines.push(line("AdHoc/Scheduled Collections", int(1, 9), 0, RATE.collections));
    lines.push(line("Packet", int(12, 32), 0, RATE.packet));
    const regular = sunday ? int(30, 60) : int(70, 130);
    lines.push(line("Regular Delivery", regular, rand() < 0.15 ? int(1, 3) : 0, RATE.regular));

    blocks.push({ driver, lines });
  }

  days.push({ date, blocks });
}

const allBlocks = days.flatMap((day) => day.blocks.map((b) => ({ ...b, date: day.date })));
const regularOf = (b) => b.lines.find((l) => l.sg === "Regular Delivery");

const adjustments = [];
{
  const sunday = days.find((day) => day.date.getUTCDay() === 0);
  if (sunday.blocks.length) {
    const sundayBlock = pick(sunday.blocks);
    const reg = regularOf(sundayBlock);
    adjustments.push({
      date: sunday.date,
      driver: sundayBlock.driver,
      parcel: "",
      type: "Premium Operating Payment",
      pence: Math.round((reg.total - reg.unpaid) * RATE.regular * 0.25),
      description: `x1.25 rate uplift for all new volume delivered on Sunday ${dmy(sunday.date)}`,
    });
  }

  const weekday = allBlocks.filter((b) => b.date.getUTCDay() !== 0);

  const kpi = pick(weekday);
  const failures = int(1, 3);
  adjustments.push({
    date: kpi.date,
    driver: kpi.driver,
    parcel: "",
    type: "Failed KPI / Obligations Deduction",
    pence: -failures * 1000,
    description: `AOT 24hrs Failures on ${dmy(kpi.date)}, ${kpi.driver.operator} ${kpi.driver.name}, ${failures}, Deduction of, £${money(failures * 1000)}`,
  });

  const lost = pick(weekday);
  adjustments.push({
    date: lost.date,
    driver: lost.driver,
    parcel: `JJD000${String(int(1_000_000_000, 1_999_999_999))}`,
    type: "Lost Parcel Charge",
    pence: -(int(12, 36) * 100 + 99),
    description: `Parcel scanned as delivered on ${dmy(lost.date)}, customer reported not received`,
  });

  const late = pick(weekday);
  adjustments.push({
    date: late.date,
    driver: late.driver,
    parcel: "",
    type: "Late Delivery Penalty",
    pence: -1250,
    description: `Parcels delivered outside the promised time window on ${dmy(late.date)}`,
  });

  adjustments.sort((a, b) => a.date - b.date);
}

const weekly = DRIVERS.map((driver) => {
  const mine = allBlocks.filter((b) => b.driver === driver);
  const sum = (sg) => mine.reduce((s, b) => s + (b.lines.find((l) => l.sg === sg)?.total ?? 0), 0);
  return {
    driver,
    delivered: sum("Regular Delivery"),
    collected: sum("AdHoc/Scheduled Collections"),
    sacks: 0,
    packets: sum("Packet"),
    pence: mine.reduce((s, b) => s + b.lines.reduce((t, l) => t + l.pence, 0), 0),
  };
}).filter((w) => w.pence > 0);

const preAdj = weekly.reduce((s, w) => s + w.pence, 0);
const adjMinus = -adjustments.filter((a) => a.pence < 0).reduce((s, a) => s + a.pence, 0);
const adjPlus = adjustments.filter((a) => a.pence > 0).reduce((s, a) => s + a.pence, 0);
const net = preAdj - adjMinus + adjPlus;
const vat = Math.round(net * 0.2);
const gross = net + vat;

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function money(pence) {
  return (pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dmy(date, shortYear = false) {
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = String(date.getUTCFullYear());
  return `${dd}/${mm}/${shortYear ? yyyy.slice(2) : yyyy}`;
}

// Three-letter months: en-GB locale formatting gives "Sept", which the parser rejects.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const mon = (date) => MONTHS[date.getUTCMonth()];
const yy = (date) => String(date.getUTCFullYear()).slice(2);

function dMonY(date) {
  return `${String(date.getUTCDate()).padStart(2, "0")} ${mon(date)} ${yy(date)}`;
}

function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${suffix}`;
}

const ordinalDate = (date) => `${ordinal(date.getUTCDate())} ${mon(date)} ${yy(date)}`;

const weekdayName = (date) => date.toLocaleString("en-GB", { weekday: "long", timeZone: "UTC" });
const qty = (n) => String(n).padStart(3, "0");
const rateText = (pence) => (pence / 100).toFixed(2);

const periodEnd = days[DAYS - 1].date;
const periodLong = `${dMonY(days[0].date)} - ${dMonY(periodEnd)}`;
const periodHeading = `${ordinalDate(days[0].date)} to ${ordinalDate(periodEnd)}`;
const invoiceDateText = `${invoiceDate.getUTCDate()} ${mon(invoiceDate)} ${invoiceDate.getUTCFullYear()}`;

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const doc = await PDFDocument.create();
doc.setTitle(`Self Billing Invoice / Remittance ${INVOICE_NO}`);
doc.setAuthor("Yodel Delivery Network Limited");
doc.setSubject("Demo invoice");

const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
const italic = await doc.embedFont(StandardFonts.HelveticaOblique);

const PORTRAIT = [595.28, 841.89];
const LANDSCAPE = [841.89, 595.28];
const INK = rgb(0.12, 0.12, 0.12);
const RULE = rgb(0.65, 0.65, 0.65);
const BAND = rgb(0.93, 0.93, 0.93);

const pages = [];
const addPage = (size = PORTRAIT) => {
  const page = doc.addPage(size);
  pages.push(page);
  return page;
};

function text(page, s, x, y, { size = 9, f = font, align = "left" } = {}) {
  const w = f.widthOfTextAtSize(s, size);
  const dx = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
  page.drawText(s, { x: dx, y, size, font: f, color: INK });
}

function rule(page, y, x1, x2) {
  page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.5, color: RULE });
}

function band(page, y, x1, x2) {
  page.drawRectangle({ x: x1, y: y - 4, width: x2 - x1, height: 14, color: BAND });
}

// Page 1: addresses, invoice header, overall payment summary.
{
  const p = addPage();
  text(p, "Self Billing Invoice / Remittance", 297.6, 784, { size: 13, f: bold, align: "center" });

  const yodel = ["2nd Floor, Skyways Hub", "Speke Road", "Speke", "Liverpool", "L70 1AB"];
  const supplier = ["UNIT 7 HARLOW MILL BUS CTR", "HARLOW", "CM20 2DW"];
  text(p, "YODEL DELIVERY NETWORK LIMITED", 22.5, 764, { f: bold });
  text(p, "FIRST DISTRIBUTION LTD", 572, 764, { f: bold, align: "right" });
  yodel.forEach((s, i) => text(p, s, 22.5, 750 - i * 10));
  supplier.forEach((s, i) => text(p, s, 572, 750 - i * 10, { align: "right" }));

  const field = (label, value, x, y) => {
    text(p, label, x, y, { f: bold });
    text(p, value, x + 76, y);
  };
  field("Company No :", "05200072", 22.5, 694);
  field("VAT Reg No :", "413903714", 22.5, 684);
  field("Payment Period :", periodLong, 407.7, 694);
  field("SVC :", "Waltham Cross Service", 407.7, 684);
  text(p, "Centre", 483.7, 674);
  field("Invoice No :", INVOICE_NO, 407.7, 662);
  field("Date :", invoiceDateText, 407.7, 652);
  field("Supplier ID :", "O074666", 407.7, 640);
  field("VAT Reg No :", "GB331520545", 407.7, 630);
  field("Contract ID(s) :", "336602", 407.7, 618);

  [
    "The VAT shown within this document is your Output Tax due to HMRC",
    "Any changes to your name, registered office or principal place of business address",
    "or if you become registered for VAT must be advised immediately in writing",
  ].forEach((s, i) => text(p, s, 572, 600 - i * 12, { size: 8, f: italic, align: "right" }));

  text(p, "Overall Payment Summary", 22.5, 554, { size: 11, f: bold });
  band(p, 522, 22.5, 572);
  text(p, "Date", 37.5, 522, { f: bold });
  text(p, "Amount (£)", 566, 522, { f: bold, align: "right" });
  text(p, `${dmy(days[0].date, true)} - ${dmy(periodEnd, true)}`, 37.5, 502);
  text(p, money(net), 566, 502, { align: "right" });
  rule(p, 490, 22.5, 572);

  const total = (label, value, y, f = font) => {
    text(p, label, 470, y, { f, align: "right" });
    text(p, "£", 485.4, y, { f });
    text(p, value, 566, y, { f, align: "right" });
  };
  total("Net Total", money(net), 474);
  total("VAT @20.00%", money(vat), 454);
  total("Gross Total", money(gross), 430, bold);
}

// Page 2: Week Summary, then Daily Breakdown flowing onto further pages.
let page = addPage();
let y = 766;
{
  text(page, periodHeading, 572, 768, { align: "right" });
  text(page, "Week Summary", 22.5, 766, { size: 11, f: bold });

  const cols = { delivered: 232, collected: 297, sacks: 362, packets: 427, amount: 566 };
  y = 734;
  band(page, y, 22.5, 572);
  text(page, "Operator", 37.5, y, { f: bold });
  text(page, "Tour", 109, y, { f: bold });
  text(page, "Delivered", cols.delivered, y, { f: bold, align: "right" });
  text(page, "Collected", cols.collected, y, { f: bold, align: "right" });
  text(page, "Sacks", cols.sacks, y, { f: bold, align: "right" });
  text(page, "Packets", cols.packets, y, { f: bold, align: "right" });
  text(page, "Amount (£)", cols.amount, y, { f: bold, align: "right" });

  y -= 18;
  for (const w of weekly) {
    text(page, w.driver.operator, 37.5, y);
    text(page, w.driver.tour, 109, y);
    text(page, String(w.delivered), cols.delivered, y, { align: "right" });
    text(page, String(w.collected), cols.collected, y, { align: "right" });
    text(page, String(w.sacks), cols.sacks, y, { align: "right" });
    text(page, String(w.packets), cols.packets, y, { align: "right" });
    text(page, money(w.pence), cols.amount, y, { align: "right" });
    y -= 18;
  }

  rule(page, y + 10, 22.5, 572);
  const sum = (k) => String(weekly.reduce((s, w) => s + w[k], 0));
  text(page, "Total", 37.5, y, { f: bold });
  text(page, sum("delivered"), cols.delivered, y, { f: bold, align: "right" });
  text(page, sum("collected"), cols.collected, y, { f: bold, align: "right" });
  text(page, sum("sacks"), cols.sacks, y, { f: bold, align: "right" });
  text(page, sum("packets"), cols.packets, y, { f: bold, align: "right" });
  text(page, money(preAdj), cols.amount, y, { f: bold, align: "right" });

  y -= 30;
  text(page, "Manual Adjustments", 387.2, y);
  text(page, "- £", 480, y);
  text(page, money(adjMinus), cols.amount, y, { align: "right" });
  y -= 18;
  text(page, "Manual Adjustments", 387.2, y);
  text(page, "£", 485.4, y);
  text(page, money(adjPlus), cols.amount, y, { align: "right" });
  y -= 24;
  text(page, "Total", 470, y, { f: bold, align: "right" });
  text(page, "£", 485.4, y, { f: bold });
  text(page, money(net), cols.amount, y, { f: bold, align: "right" });

  y -= 46;
  text(page, periodHeading, 572, y + 2, { align: "right" });
  text(page, "Daily Breakdown", 22.5, y, { size: 11, f: bold });
  y -= 22;
  band(page, y, 22.5, 572);
  text(page, "Date", 24, y, { f: bold });
  text(page, "Tour", 73.5, y, { f: bold });
  text(page, "Operator Service Group", 101, y, { f: bold });
  text(page, "Qty Rate", 266.2, y, { f: bold });
  text(page, "Amount (£)", 566, y, { f: bold, align: "right" });
  y -= 14;
}

const ROW = 12;
const BOTTOM = 52;
const QTY_X = 318;
const RATE2_X = 330;
const AMOUNT_X = 566;
const SUBTOTAL_QTY_X = 300;

const ensure = (height) => {
  if (y - height < BOTTOM) {
    page = addPage();
    y = 780;
  }
};

for (const day of days) {
  let dayQty = 0;
  let dayPence = 0;

  day.blocks.forEach((block, bi) => {
    const rows = Math.max(block.lines.length, 2);
    ensure((rows + 1) * ROW + 2);

    const tourHead = block.driver.tour.slice(0, -1);
    const tourTail = block.driver.tour.slice(-1);

    for (let r = 0; r < rows; r++) {
      const ly = y - r * ROW;
      if (r === 0) {
        if (bi === 0) text(page, weekdayName(day.date), 24.8, ly, { size: 8 });
        text(page, tourHead, 73.9, ly, { size: 8 });
        text(page, block.driver.operator, 101.4, ly, { size: 8 });
      }
      if (r === 1) {
        if (bi === 0) text(page, dmy(day.date), 24.8, ly, { size: 8 });
        text(page, tourTail, 73.9, ly, { size: 8 });
      }

      const l = block.lines[r];
      if (!l) continue;
      text(page, l.sg, 139.9, ly, { size: 8 });
      if (l.unpaid > 0) {
        text(page, `${l.total} ${qty(l.unpaid)} @ 0.00`, QTY_X, ly, { size: 8, align: "right" });
        text(page, `${qty(l.total - l.unpaid)} @ ${rateText(l.rate)}`, RATE2_X, ly, { size: 8 });
      } else {
        text(page, `${l.total} ${qty(l.total)} @ ${rateText(l.rate)}`, QTY_X, ly, { size: 8, align: "right" });
      }
      text(page, money(l.pence), AMOUNT_X, ly, { size: 8, align: "right" });
    }

    y -= rows * ROW;
    const blockQty = block.lines.reduce((s, l) => s + l.total, 0);
    const blockPence = block.lines.reduce((s, l) => s + l.pence, 0);
    text(page, String(blockQty), SUBTOTAL_QTY_X, y, { size: 8, f: bold, align: "right" });
    text(page, money(blockPence), AMOUNT_X, y, { size: 8, f: bold, align: "right" });
    y -= ROW + 2;

    dayQty += blockQty;
    dayPence += blockPence;
  });

  ensure(ROW + 6);
  rule(page, y + 9, 260, 572);
  text(page, String(dayQty), SUBTOTAL_QTY_X, y, { size: 8, f: bold, align: "right" });
  text(page, money(dayPence), AMOUNT_X, y, { size: 8, f: bold, align: "right" });
  y -= ROW + 6;
}

ensure(ROW + 8);
rule(page, y + 10, 22.5, 572);
text(page, "Total", 37.5, y, { f: bold });
text(page, money(preAdj), AMOUNT_X, y, { f: bold, align: "right" });

// Last page (landscape): Manual Adjustments detail.
{
  const p = addPage(LANDSCAPE);
  text(p, periodHeading, 819, 520, { align: "right" });
  text(p, "Manual Adjustments", 22.5, 518, { size: 11, f: bold });

  let ay = 486;
  band(p, ay, 22.5, 819);
  text(p, "Date", 37.5, ay, { f: bold });
  text(p, "Tour", 101.2, ay, { f: bold });
  text(p, "Operator", 141.1, ay, { f: bold });
  text(p, "Parcel Id", 204.8, ay, { f: bold });
  text(p, "Type", 309.4, ay, { f: bold });
  text(p, "Amount (£)", 813, ay, { f: bold, align: "right" });

  ay -= 18;
  for (const a of adjustments) {
    text(p, dmy(a.date), 37.5, ay);
    text(p, a.driver.tour, 101.2, ay);
    text(p, a.driver.operator, 141.1, ay);
    if (a.parcel) text(p, a.parcel, 204.8, ay);
    text(p, a.type, 309.4, ay);
    if (a.pence < 0) text(p, "-", 736.3, ay);
    text(p, money(Math.abs(a.pence)), 813, ay, { align: "right" });
    text(p, a.description, 309.4, ay - 14, { size: 8, f: italic });
    ay -= 32;
  }

  rule(p, ay + 12, 560, 819);
  const total = (label, sign, pence, y2) => {
    text(p, label, 720, y2, { f: bold, align: "right" });
    text(p, `${sign}£`, 729.4, y2, { f: bold });
    text(p, money(pence), 813, y2, { f: bold, align: "right" });
  };
  total("Total Deductions", "- ", adjMinus, ay);
  total("Total Additional Payment", "", adjPlus, ay - 18);
  const netAdj = adjMinus - adjPlus;
  total("Manual Adjustments Deduction Total", netAdj >= 0 ? "- " : "", Math.abs(netAdj), ay - 42);
}

pages.forEach((p, i) => {
  const { width } = p.getSize();
  text(p, "Confidential", width / 2, 28, { size: 8, f: italic, align: "center" });
  text(p, `${i + 1} of ${pages.length}`, width / 2, 10, { size: 8, align: "center" });
});

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, await doc.save());

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

console.log(`\nInvoice No ${INVOICE_NO}, dated ${invoiceDateText}, period ${periodHeading}, seed ${seed}`);
console.log(`Written to ${OUT} (${pages.length} pages)\n`);
console.log("Operator  Tour  Driver            Delivered Collected Packets   Amount");
for (const w of weekly) {
  console.log(
    `${w.driver.operator}    ${w.driver.tour}  ${w.driver.name.padEnd(17)} ${String(w.delivered).padStart(9)} ${String(w.collected).padStart(9)} ${String(w.packets).padStart(7)} ${money(w.pence).padStart(8)}`,
  );
}
console.log("\nAdjustments:");
for (const a of adjustments) {
  console.log(`  ${dmy(a.date)} ${a.driver.operator} ${a.type}: ${a.pence < 0 ? "-" : "+"}£${money(Math.abs(a.pence))}`);
}
console.log(`\nLine items £${money(preAdj)}, deductions -£${money(adjMinus)}, additions +£${money(adjPlus)}`);
console.log(`Net £${money(net)}, VAT £${money(vat)}, Gross £${money(gross)}`);
