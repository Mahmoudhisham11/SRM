/**
 * Writes the Supplier Payment Scenarios workbook (see scenarios.ts) with exceljs,
 * laid out exactly like the team's «Supplier_Payment_Scenarios_Dues_report»:
 *   «Filtered» — row 1: SUBTOTALs of Amount Remaining, the payment columns and
 *     each scenario; row 2: headers (each scenario's says what it pays); data
 *     from row 3. Each scenario is a formula on its row, so changing a Check
 *     Status or moving an amount to MV1.1 updates it in Excel.
 *     Panes frozen at L3, AutoFilter, zoom 90 %, Segoe UI 10.
 *   «PDC <Mon>-<Mon><YYYY>» — deferred cheques due after the cutoff.
 *   «In_Safe» — invoices whose cheque is in the safe, with the cheque columns.
 */
import type ExcelJS from "exceljs";
import type { AnalysisConfig } from "./analysis";
import type { Cell } from "./statusReport";
import { sheetRows } from "./statusReportXlsx";
import {
  buildScenarios,
  learnScenarioConfig,
  best,
  medium,
  pdcSheetName,
  rowTotal,
  type Bucket,
  type InputSheet,
  type ScenarioConfig,
  type ScenarioLearnResult,
  type ScenarioResult,
  type ScenarioRow,
  worst,
} from "./scenarios";

type Worksheet = ExcelJS.Worksheet;

const FONT: Partial<ExcelJS.Font> = { name: "Segoe UI", size: 10 };
const BOLD: Partial<ExcelJS.Font> = { ...FONT, bold: true };
export const AMOUNT_FMT = "#,##0.00_ ;[Red]\\-#,##0.00\\ ";
/** «Comma» style, as on the Filtered sheet. */
export const ACCOUNTING_FMT = '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-';
const DATE_FMT = "d-mmm-yy";

const theme = (t: number, tint: number): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { theme: t, tint } as unknown as ExcelJS.Color });
const rgb = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

/** The payment columns, in the report's order, and their colours. */
export const OUT_BUCKETS: readonly Bucket[] = ["Standalone", "Cash", "MV1.1", "Facility"];
const BUCKET_FILL: Record<Bucket, ExcelJS.Fill> = {
  Standalone: theme(2, -0.0999786370433668),
  Cash: theme(5, 0.5999938962981048),
  "MV1.1": theme(8, 0.5999938962981048),
  Facility: theme(9, 0.5999938962981048),
};
const SCENARIO_FILLS: ExcelJS.Fill[] = [theme(7, 0.3999450666829432), theme(3, 0.5999633777886288), rgb("FFFFCCFF")];
const SEPARATOR = theme(8, -0.499984740745262);
const STATUS_FILL = rgb("FFFFFFCC");

export const FILTERED_HEADERS = [
  "Org Name", "Project Name", "Vendor Number", "Vendor Name", "Material", "Invoice Type", "Invoice Num", "Po Number",
  "Term Name", "Due Date", "Amount Remaining", "Standalone", "Cash", "MV1.1", "Facility", "Check Status", null,
  "Scenario 1", "Sceario 2", "Scenario 3", null, "Payment", "Description", "Check Status Date", "Doc Sequence Value",
] as const;
export const PDC_HEADERS = [
  "Org Name", "Project Name", "Payment", "Vendor Number", "Vendor Name", "Material", "Invoice Type", "Invoice Num",
  "Po Number", "Term Name", "Due Date", "Amount Remaining", "Standalone", "Cash", "MV1.1", "Facility", "Check Status",
  null, "Description", "Check Status Date", "Doc Sequence Value",
] as const;
export const IN_SAFE_HEADERS = [
  "Org Name", "Project Name", "Payment", "Vendor Number", "Vendor Name", "Material", "Invoice Type", "Vendor Site Code",
  "Invoice Num", "Last Approval Date", "Po Number", "Term Name", "Due Date", "Invoice Amount", "Applied Amount",
  "Amount Remaining", "Description", "Check Status", "Check Status Date", "Payment Receiving Date", "Check Doc Seq",
  "Check Date", "Check Amount", "Status Lookup Code", "User Name", "Gl Date", "Doc Sequence Value",
] as const;
export const SCENARIO_TITLES = [
  "Worst\n(Under_Signature & MV1.1 will not be paid)",
  "Medium\n(Under_Signature will not be paid& MV1.1 will be paid)",
  "Best\n(Under_Signature & MV1.1 will be paid)",
] as const;

const FIRST = 3; // first data row on every sheet

async function loadExcel(): Promise<typeof ExcelJS> {
  const mod = await import("exceljs");
  return (mod.default ?? mod) as typeof ExcelJS;
}

/** A cell value exceljs can write (formula results, rich text and errors made plain). */
function plain(v: Cell): ExcelJS.CellValue {
  if (v == null) return null;
  if (v instanceof Date || typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "object") {
    const o = v as { result?: unknown; richText?: Array<{ text: string }>; text?: unknown; error?: unknown };
    if ("error" in o) return null;
    if ("result" in o) return o.result == null || (typeof o.result === "object" && o.result !== null && "error" in o.result) ? null : plain(o.result as Cell);
    if (o.richText) return o.richText.map((r) => r.text).join("");
    if ("text" in o) return plain(o.text as Cell);
  }
  return String(v);
}

/** Vendor and document numbers are numbers in the report. */
function asNumber(v: Cell): ExcelJS.CellValue {
  const p = plain(v);
  if (typeof p === "string" && /^\d{1,15}$/.test(p.trim())) return Number(p.trim());
  return p;
}

/** A number cell («1,234.50» text too), or null when empty. */
function amountOf(v: Cell): ExcelJS.CellValue {
  const p = plain(v);
  if (p == null || p === "") return null;
  if (typeof p === "number") return p;
  const n = Number(String(p).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : p;
}

function isoToDate(iso: string): Date | null {
  return iso ? new Date(`${iso}T00:00:00.000Z`) : null;
}

const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const colName = (n: number) => (n <= 26 ? String.fromCharCode(64 + n) : String.fromCharCode(64 + Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26)));

interface Layout {
  headers: readonly (string | null)[];
  widths: Record<string, number>;
  /** Header alignment by column letter (default: centered, middle). */
  headerAlign?: Record<string, Partial<ExcelJS.Alignment>>;
  headerFill?: Record<string, ExcelJS.Fill>;
  headerFont?: Record<string, Partial<ExcelJS.Font>>;
  /** Number formats by column letter (header and data). */
  formats: Record<string, string>;
  /** Columns aligned right in the data (Arabic text). */
  right: string[];
  freeze?: { xSplit: number; topLeftCell: string };
  /** Last column of the AutoFilter. */
  filterTo: number;
}

function sheet(wb: ExcelJS.Workbook, name: string, layout: Layout, count: number): { ws: Worksheet; last: number } {
  const ws = wb.addWorksheet(name);
  ws.views = [
    (layout.freeze
      ? { state: "frozen", xSplit: layout.freeze.xSplit, ySplit: 2, topLeftCell: layout.freeze.topLeftCell, zoomScale: 90, zoomScaleNormal: 90 }
      : { state: "normal", zoomScale: 90, zoomScaleNormal: 90 }) as ExcelJS.WorksheetView,
  ];
  for (const [c, w] of Object.entries(layout.widths)) ws.getColumn(c).width = w;
  const header = ws.getRow(2);
  layout.headers.forEach((h, i) => {
    const c = colName(i + 1);
    const cell = header.getCell(i + 1);
    cell.value = h;
    cell.font = layout.headerFont?.[c] ?? FONT;
    cell.alignment = layout.headerAlign?.[c] ?? { horizontal: "center", vertical: "middle" };
    if (layout.headerFill?.[c]) cell.fill = layout.headerFill[c];
    if (layout.formats[c]) cell.numFmt = layout.formats[c];
  });
  const last = Math.max(FIRST - 1 + count, FIRST);
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: Math.max(FIRST - 1 + count, 2), column: layout.filterTo } };
  return { ws, last };
}

/** Write one data row: plain fonts, formats and alignment by column. */
function put(ws: Worksheet, n: number, layout: Layout, values: ExcelJS.CellValue[], fills: Record<string, ExcelJS.Fill> = {}) {
  const row = ws.getRow(n);
  values.forEach((v, i) => {
    const c = colName(i + 1);
    const cell = row.getCell(i + 1);
    if (v !== undefined) cell.value = v;
    cell.font = FONT;
    cell.alignment = { horizontal: layout.right.includes(c) ? "right" : "left" };
    if (layout.formats[c]) cell.numFmt = layout.formats[c];
    if (fills[c]) cell.fill = fills[c];
  });
}

/** A row-1 total: SUBTOTAL, so it follows the AutoFilter. */
function total(ws: Worksheet, c: string, last: number, value: number, fmt: string, horizontal: "left" | "right") {
  const cell = ws.getCell(`${c}1`);
  cell.value = { formula: `SUBTOTAL(9,${c}${FIRST}:${c}${last})`, result: r2(value) };
  cell.font = FONT;
  cell.numFmt = fmt;
  cell.alignment = { horizontal };
}

const sum = (rows: ScenarioRow[], pick: (r: ScenarioRow) => number) => r2(rows.reduce((s, r) => s + pick(r), 0));
const nameOrNull = (r: ScenarioRow) => (r.vendorName.trim() ? r.vendorName : null);

// --- Filtered ---------------------------------------------------------------

const FILTERED: Layout = {
  headers: FILTERED_HEADERS,
  widths: { A: 7.66, B: 14.89, C: 8.89, D: 18.89, E: 12.89, F: 8.89, G: 8.89, H: 8.89, I: 10, J: 12.11, K: 15.66, L: 15.66, M: 15.66, N: 15.66, O: 15.66, P: 14.78, Q: 2.55, R: 17, S: 17, T: 17, U: 2.55, V: 8.33, W: 8.89, X: 12.11, Y: 15.44 },
  headerAlign: {
    L: { horizontal: "center" }, M: { horizontal: "center" }, N: { horizontal: "center" }, O: { horizontal: "center" },
    W: { horizontal: "right", vertical: "middle" }, X: { horizontal: "right", vertical: "middle" },
  },
  headerFill: { L: BUCKET_FILL.Standalone, M: BUCKET_FILL.Cash, N: BUCKET_FILL["MV1.1"], O: BUCKET_FILL.Facility, P: STATUS_FILL, Q: SEPARATOR, R: SCENARIO_FILLS[0], S: SCENARIO_FILLS[1], T: SCENARIO_FILLS[2], U: SEPARATOR },
  headerFont: { R: BOLD, S: BOLD, T: BOLD },
  formats: { J: DATE_FMT, K: ACCOUNTING_FMT, L: ACCOUNTING_FMT, M: ACCOUNTING_FMT, N: ACCOUNTING_FMT, O: ACCOUNTING_FMT, R: ACCOUNTING_FMT, S: ACCOUNTING_FMT, T: ACCOUNTING_FMT, X: DATE_FMT },
  right: ["D", "W"],
  freeze: { xSplit: 11, topLeftCell: "L3" },
  filterTo: 25,
};
/** Payment column → its letter on Filtered (K is Amount Remaining). */
const FILTERED_COL: Record<Bucket, string> = { Standalone: "L", Cash: "M", "MV1.1": "N", Facility: "O" };

function writeFiltered(wb: ExcelJS.Workbook, rows: ScenarioRow[]) {
  const { ws, last } = sheet(wb, "Filtered", FILTERED, rows.length);
  total(ws, "K", last, sum(rows, rowTotal), ACCOUNTING_FMT, "right");
  for (const b of OUT_BUCKETS) total(ws, FILTERED_COL[b], last, sum(rows, (r) => r.amounts[b] ?? 0), ACCOUNTING_FMT, "right");
  // Each scenario's total above it; its header says what it pays.
  const picks = [worst, medium, best];
  (["R", "S", "T"] as const).forEach((c, i) => {
    total(ws, c, last, sum(rows, picks[i]), ACCOUNTING_FMT, "right");
    const top = ws.getCell(`${c}1`);
    top.font = BOLD;
    top.fill = SCENARIO_FILLS[i];
    const head = ws.getCell(`${c}2`);
    head.value = `${FILTERED_HEADERS[17 + i]}\n${SCENARIO_TITLES[i]}`;
    head.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  });
  ws.getRow(2).height = 80;

  rows.forEach((r, i) => {
    const n = FIRST + i;
    const amount = rowTotal(r);
    const used = OUT_BUCKETS.filter((b) => r.amounts[b] !== undefined);
    // One payment column: it shows Amount Remaining (=K), the others 0 — like the report.
    const bucketCell = (b: Bucket): ExcelJS.CellValue =>
      used.length === 1 ? (b === used[0] ? { formula: `K${n}`, result: amount } : 0) : (r.amounts[b] ?? 0);
    const name = nameOrNull(r);
    put(
      ws,
      n,
      FILTERED,
      [
        plain(r.org),
        r.project || null,
        r.vendor ? asNumber(r.vendor) : null,
        name,
        r.material || null,
        r.type || null,
        plain(r.invoice),
        plain(r.po),
        plain(r.term),
        isoToDate(r.due),
        amount,
        bucketCell("Standalone"),
        bucketCell("Cash"),
        bucketCell("MV1.1"),
        bucketCell("Facility"),
        r.status || null,
        null,
        // Worst: no Under_Signature, no MV1.1 (N) · Medium: no Under_Signature · Best: all.
        { formula: `IF(P${n}="UNDER_SIGNATURE",0,SUM(L${n},M${n},O${n}))`, result: worst(r) },
        { formula: `IF(P${n}="UNDER_SIGNATURE",0,SUM(L${n}:O${n}))`, result: medium(r) },
        { formula: `SUM(L${n}:O${n})`, result: best(r) },
        null,
        r.payment,
        plain(r.description),
        plain(r.statusDate),
        asNumber(r.docSeq),
      ],
      { Q: SEPARATOR, R: SCENARIO_FILLS[0], S: SCENARIO_FILLS[1], T: SCENARIO_FILLS[2], U: SEPARATOR, V: BUCKET_FILL[r.payment] },
    );
  });
}

// --- PDC --------------------------------------------------------------------

const PDC: Layout = {
  headers: PDC_HEADERS,
  widths: { K: 12.22, L: 13.66, N: 13.33, O: 14.22, P: 12.22, S: 8.89 },
  headerAlign: { M: { horizontal: "left" }, N: { horizontal: "left" }, O: { horizontal: "left" }, P: { horizontal: "left" }, S: { horizontal: "left", vertical: "middle" } },
  headerFill: { M: BUCKET_FILL.Standalone, N: BUCKET_FILL.Cash, O: BUCKET_FILL["MV1.1"], P: BUCKET_FILL.Facility },
  formats: { K: DATE_FMT, L: AMOUNT_FMT, M: AMOUNT_FMT, N: AMOUNT_FMT, O: AMOUNT_FMT, P: AMOUNT_FMT, T: DATE_FMT },
  right: ["E"],
  filterTo: 17,
};

function writePdc(wb: ExcelJS.Workbook, res: ScenarioResult) {
  const rows = res.pdc;
  const { ws, last } = sheet(wb, pdcSheetName(res.cutoff), PDC, rows.length);
  total(ws, "L", last, sum(rows, rowTotal), AMOUNT_FMT, "left");
  rows.forEach((r, i) => {
    put(
      ws,
      FIRST + i,
      PDC,
      [
        plain(r.org),
        r.project || null,
        r.payment,
        r.vendor ? asNumber(r.vendor) : null,
        nameOrNull(r),
        r.material || null,
        r.type || null,
        plain(r.invoice),
        plain(r.po),
        plain(r.term),
        isoToDate(r.due),
        rowTotal(r),
        ...OUT_BUCKETS.map((b) => r.amounts[b] ?? null),
        r.status || null,
        null,
        plain(r.description),
        plain(r.statusDate),
        asNumber(r.docSeq),
      ],
      { C: BUCKET_FILL[r.payment] },
    );
  });
}

// --- In_Safe ----------------------------------------------------------------

const IN_SAFE: Layout = {
  headers: IN_SAFE_HEADERS,
  widths: { M: 12.66, N: 12.89, O: 12.44, P: 15.78, S: 13.22, U: 12.22, V: 12.11, Z: 12.33, AA: 10.33 },
  formats: { M: DATE_FMT, N: AMOUNT_FMT, O: AMOUNT_FMT, P: AMOUNT_FMT, S: DATE_FMT, V: DATE_FMT, Z: DATE_FMT },
  right: ["E", "Q"],
  freeze: { xSplit: 6, topLeftCell: "G3" },
  filterTo: 27,
};

function writeInSafe(wb: ExcelJS.Workbook, rows: ScenarioRow[]) {
  const { ws, last } = sheet(wb, "In_Safe", IN_SAFE, rows.length);
  const invoiceAmount = (r: ScenarioRow) => {
    const v = amountOf(r.safe.amount);
    return typeof v === "number" ? v : rowTotal(r);
  };
  total(ws, "N", last, sum(rows, invoiceAmount), AMOUNT_FMT, "left");
  total(ws, "P", last, sum(rows, rowTotal), AMOUNT_FMT, "left");
  rows.forEach((r, i) => {
    const s = r.safe;
    put(
      ws,
      FIRST + i,
      IN_SAFE,
      [
        plain(r.org),
        r.project || null,
        r.payment,
        r.vendor ? asNumber(r.vendor) : null,
        nameOrNull(r),
        r.material || null,
        r.type || null,
        plain(s.siteCode),
        plain(r.invoice),
        plain(s.lastApproval),
        plain(r.po),
        plain(r.term),
        isoToDate(r.due),
        invoiceAmount(r),
        amountOf(s.applied) ?? 0,
        rowTotal(r),
        plain(r.description),
        r.status,
        plain(r.statusDate),
        plain(s.receivingDate),
        asNumber(s.checkDocSeq),
        plain(s.checkDate),
        amountOf(s.checkAmount),
        plain(s.lookup),
        plain(s.userName),
        plain(s.glDate),
        asNumber(r.docSeq),
      ],
      { C: BUCKET_FILL[r.payment] },
    );
  });
}

export interface GeneratedScenarios {
  result: ScenarioResult;
  blob: Blob;
}

async function readSheets(data: ArrayBuffer): Promise<InputSheet[]> {
  const Excel = await loadExcel();
  const wb = new Excel.Workbook();
  await wb.xlsx.load(data);
  return wb.worksheets.map((ws) => ({ name: ws.name, rows: sheetRows(ws) }));
}

/** Read any of the team's workbooks and write the Payment Scenarios workbook. */
export async function generateScenarios(
  data: ArrayBuffer,
  opts: { cutoff: string; config: ScenarioConfig; analysisConfig: AnalysisConfig | null; vendorMaterials?: Record<string, string> },
): Promise<GeneratedScenarios> {
  const result = buildScenarios(await readSheets(data), opts);
  const Excel = await loadExcel();
  const wb = new Excel.Workbook();
  wb.calcProperties = { fullCalcOnLoad: true };
  writeFiltered(wb, result.rows);
  writePdc(wb, result);
  writeInSafe(wb, result.inSafe);
  wb.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: "visible" }];
  const buf = await wb.xlsx.writeBuffer();
  return { result, blob: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }) };
}

/** Learn the project and Material lists from a model or payment workbook. */
export async function learnFromScenarioFile(data: ArrayBuffer, base: ScenarioConfig, fileName?: string): Promise<ScenarioLearnResult> {
  return learnScenarioConfig(await readSheets(data), base, fileName);
}
