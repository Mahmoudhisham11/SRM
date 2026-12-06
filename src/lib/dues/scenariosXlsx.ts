/**
 * Writes the Supplier Payment Scenarios workbook (see scenarios.ts) with exceljs,
 * laid out like the hand-made model:
 *   «Dues YTD<DD_MM_YYYY>» — row 2: SUBTOTALs of the four payment columns and the
 *   scenario titles; row 3: headers (pink, scenarios shaded); data from row 4;
 *   panes frozen after column D / row 3, zoom 90 %, AutoFilter, Segoe UI 10,
 *   amounts «#,##0.00_ ;[Red]\-#,##0.00\ », dates «d-mmm-yy», red tab.
 *   Scenario columns are formulas, so moving an amount between columns (or
 *   changing a Check Status) updates them in Excel.
 *   «Summary» — totals by Material for each payment column and scenario
 *   (SUMIFS on the first sheet, so they follow its edits too).
 */
import type ExcelJS from "exceljs";
import type { AnalysisConfig } from "./analysis";
import type { Cell } from "./statusReport";
import { sheetRows } from "./statusReportXlsx";
import {
  BUCKETS,
  best,
  buildScenarios,
  learnScenarioConfig,
  medium,
  rowTotal,
  scenarioSheetName,
  worst,
  type Bucket,
  type InputSheet,
  type ScenarioConfig,
  type ScenarioLearnResult,
  type ScenarioResult,
  type ScenarioRow,
} from "./scenarios";

type Worksheet = ExcelJS.Worksheet;

const FONT: Partial<ExcelJS.Font> = { name: "Segoe UI", size: 10 };
const BOLD: Partial<ExcelJS.Font> = { ...FONT, bold: true };
export const AMOUNT_FMT = "#,##0.00_ ;[Red]\\-#,##0.00\\ ";
const DATE_FMT = "d-mmm-yy";
const PINK: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFC6C6" } };
// The model's scenario shading: theme «Background 2» darker 10 %, «Accent 5» / «Accent 6» lighter 60 %.
const SCENARIO_FILLS: ExcelJS.Fill[] = [
  { type: "pattern", pattern: "solid", fgColor: { theme: 2, tint: -0.0999786370433668 } as unknown as ExcelJS.Color },
  { type: "pattern", pattern: "solid", fgColor: { theme: 8, tint: 0.5999938962981048 } as unknown as ExcelJS.Color },
  { type: "pattern", pattern: "solid", fgColor: { theme: 9, tint: 0.5999938962981048 } as unknown as ExcelJS.Color },
];

export const HEADERS = [
  "Org Name", "Project Name", "Vendor Number", "Vendor Name", "Material", "Invoice Type", "Invoice Num", "Po Number",
  "Term Name", "Due Date", "Check Status", "Standalone", "MV1.1", "Facility", "Cash", "Scenario 1", "Sceario 2",
  "Scenario 3", "Description", "Check Status Date", "Doc Sequence Value",
] as const;
export const SCENARIO_TITLES = [
  "Worst\n(Under_Signature & MV1.1 will not be paid)",
  "Medium\n(Under_Signature will not be paid& MV1.1 will be paid)",
  "Best\n(Under_Signature & MV1.1 will be paid)",
] as const;
/** Column widths of the model (A…U). */
const WIDTHS = [5.27, 11.82, 7.27, 17.91, 9.82, 9.09, 8.73, 8.73, 8.73, 12.36, 8.73, 16, 16, 16, 16, 16, 16, 16, 9.09, 12.45, 11.09];
const BUCKET_COL: Record<Bucket, string> = { Standalone: "L", "MV1.1": "M", Facility: "N", Cash: "O" };
const FIRST = 4; // first data row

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

/** Vendor and document numbers are numbers in the model. */
function asNumber(v: Cell): ExcelJS.CellValue {
  const p = plain(v);
  if (typeof p === "string" && /^\d{1,15}$/.test(p.trim())) return Number(p.trim());
  return p;
}

function isoToDate(iso: string): Date | null {
  return iso ? new Date(`${iso}T00:00:00.000Z`) : null;
}

const r2 = (n: number) => Math.round(n * 100) / 100 || 0;

function writeDues(wb: ExcelJS.Workbook, res: ScenarioResult): { ws: Worksheet; last: number } {
  const ws = wb.addWorksheet(scenarioSheetName(res.cutoff), { properties: { tabColor: { argb: "FFFF0000" } } });
  ws.views = [{ state: "frozen", xSplit: 4, ySplit: 3, topLeftCell: "L4", zoomScale: 90, zoomScaleNormal: 90 } as ExcelJS.WorksheetView];
  WIDTHS.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const last = Math.max(FIRST - 1 + res.rows.length, FIRST);
  const rows = res.rows;

  // Row 1: scenario totals. Row 2: payment-column totals and scenario titles.
  const sums = {
    L: r2(rows.reduce((s, r) => s + (r.amounts.Standalone ?? 0), 0)),
    M: r2(rows.reduce((s, r) => s + (r.amounts["MV1.1"] ?? 0), 0)),
    N: r2(rows.reduce((s, r) => s + (r.amounts.Facility ?? 0), 0)),
    O: r2(rows.reduce((s, r) => s + (r.amounts.Cash ?? 0), 0)),
    P: r2(rows.reduce((s, r) => s + worst(r), 0)),
    Q: r2(rows.reduce((s, r) => s + medium(r), 0)),
    R: r2(rows.reduce((s, r) => s + best(r), 0)),
  };
  for (const c of ["L", "M", "N", "O"] as const) {
    const cell = ws.getCell(`${c}2`);
    cell.value = { formula: `SUBTOTAL(9,${c}${FIRST}:${c}${last})`, result: sums[c] };
    cell.font = BOLD;
    cell.numFmt = AMOUNT_FMT;
    cell.alignment = { horizontal: "center", vertical: "middle" };
  }
  (["P", "Q", "R"] as const).forEach((c, i) => {
    const total = ws.getCell(`${c}1`);
    total.value = { formula: `SUBTOTAL(9,${c}${FIRST}:${c}${last})`, result: sums[c] };
    total.font = BOLD;
    total.numFmt = AMOUNT_FMT;
    total.alignment = { horizontal: "center", vertical: "middle" };
    total.fill = SCENARIO_FILLS[i];
    const title = ws.getCell(`${c}2`);
    title.value = SCENARIO_TITLES[i];
    title.font = FONT;
    title.numFmt = AMOUNT_FMT;
    title.alignment = { horizontal: "center", wrapText: true };
    title.fill = SCENARIO_FILLS[i];
  });
  ws.getRow(2).height = 80;

  // Row 3: headers.
  const header = ws.getRow(3);
  header.height = 16;
  HEADERS.forEach((h, i) => {
    const cell = header.getCell(i + 1);
    cell.value = h;
    cell.font = FONT;
    cell.alignment = { horizontal: h === "Vendor Name" || h === "Description" ? "right" : "left", vertical: "middle" };
    if (i < 15) cell.fill = PINK;
    else if (i < 18) cell.fill = SCENARIO_FILLS[i - 15];
    if (i >= 11 && i < 18) cell.numFmt = AMOUNT_FMT;
  });

  // Data.
  rows.forEach((r, i) => writeRow(ws, FIRST + i, r));
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: Math.max(FIRST - 1 + rows.length, 3), column: HEADERS.length } };
  return { ws, last };
}

function writeRow(ws: Worksheet, n: number, r: ScenarioRow) {
  const row = ws.getRow(n);
  const values: ExcelJS.CellValue[] = [
    plain(r.org),
    r.project || null,
    r.vendor ? asNumber(r.vendor) : null,
    r.vendorName.trim() ? r.vendorName : null,
    r.material || null,
    r.type || null,
    plain(r.invoice),
    plain(r.po),
    plain(r.term),
    isoToDate(r.due),
    r.underSignature ? "UNDER_SIGNATURE" : null,
    r.amounts.Standalone ?? null,
    r.amounts["MV1.1"] ?? null,
    r.amounts.Facility ?? null,
    r.amounts.Cash ?? null,
    { formula: `IF(K${n}="UNDER_SIGNATURE",0,SUM(L${n},N${n},O${n}))`, result: worst(r) },
    { formula: `IF(K${n}="UNDER_SIGNATURE",0,SUM(L${n}:O${n}))`, result: medium(r) },
    { formula: `SUM(L${n}:O${n})`, result: best(r) },
    plain(r.description),
    plain(r.statusDate),
    asNumber(r.docSeq),
  ];
  values.forEach((v, i) => {
    const cell = row.getCell(i + 1);
    cell.value = v;
    cell.font = FONT;
    cell.alignment = { horizontal: i === 3 || i === 18 ? "right" : "left" };
    if (i >= 11 && i < 18) cell.numFmt = AMOUNT_FMT;
    if (i >= 15 && i < 18) cell.fill = SCENARIO_FILLS[i - 15];
    if (i === 9 || i === 19) cell.numFmt = DATE_FMT;
  });
}

/** SUMIFS criteria matching `text` exactly (Excel wildcards escaped; blank → empty cells). */
function criteria(text: string): string {
  if (!text) return '""';
  return `"=${text.replace(/[~*?]/g, "~$&").replace(/"/g, '""')}"`;
}

function writeSummary(wb: ExcelJS.Workbook, res: ScenarioResult, duesName: string, last: number) {
  const ws = wb.addWorksheet("Summary");
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 4, zoomScale: 90, zoomScaleNormal: 90 } as ExcelJS.WorksheetView];
  const ref = `'${duesName.replace(/'/g, "''")}'`;
  const range = (c: string) => `${ref}!$${c}$${FIRST}:$${c}$${last}`;
  const [y, m, d] = res.cutoff.split("-");

  ws.getCell("A1").value = "Supplier Payment Scenarios";
  ws.getCell("A1").font = { ...BOLD, size: 12 };
  ws.getCell("A2").value = `Dues up to ${d}-${m}-${y} · ${res.rows.length} invoices`;
  ws.getCell("A2").font = FONT;

  const heads = ["Material", ...BUCKETS, "Total", "Scenario 1 (Worst)", "Scenario 2 (Medium)", "Scenario 3 (Best)"];
  const header = ws.getRow(4);
  heads.forEach((h, i) => {
    const cell = header.getCell(i + 1);
    cell.value = h;
    cell.font = BOLD;
    cell.alignment = { horizontal: i ? "center" : "left", vertical: "middle", wrapText: true };
    cell.fill = i >= 6 ? SCENARIO_FILLS[i - 6] : PINK;
  });
  header.height = 30;
  ws.getColumn(1).width = 26;
  for (let c = 2; c <= heads.length; c++) ws.getColumn(c).width = 17;

  // One line per Material (Excel's SUMIFS ignores case, so group the same way), biggest first.
  const groups = new Map<string, { label: string; rows: ScenarioRow[] }>();
  for (const r of res.rows) {
    const key = r.material.toLowerCase();
    const g = groups.get(key) ?? { label: r.material, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  const lines = [...groups.values()].map((g) => ({ ...g, total: r2(g.rows.reduce((s, r) => s + rowTotal(r), 0)) })).sort((a, b) => b.total - a.total);

  let n = 5;
  for (const g of lines) {
    const row = ws.getRow(n);
    row.getCell(1).value = g.label || "(blank)";
    const crit = criteria(g.label);
    BUCKETS.forEach((b, i) => {
      const c = BUCKET_COL[b];
      row.getCell(2 + i).value = { formula: `SUMIFS(${range(c)},${range("E")},${crit})`, result: r2(g.rows.reduce((s, r) => s + (r.amounts[b] ?? 0), 0)) };
    });
    row.getCell(6).value = { formula: `SUM(B${n}:E${n})`, result: g.total };
    (["P", "Q", "R"] as const).forEach((c, i) => {
      const fn = [worst, medium, best][i];
      row.getCell(7 + i).value = { formula: `SUMIFS(${range(c)},${range("E")},${crit})`, result: r2(g.rows.reduce((s, r) => s + fn(r), 0)) };
    });
    n++;
  }
  const total = ws.getRow(n);
  total.getCell(1).value = "Grand Total";
  const sumOf = (pick: (r: ScenarioRow) => number) => r2(res.rows.reduce((s, r) => s + pick(r), 0));
  const picks: Array<(r: ScenarioRow) => number> = [...BUCKETS.map((b) => (r: ScenarioRow) => r.amounts[b] ?? 0), rowTotal, worst, medium, best];
  picks.forEach((pick, i) => {
    const c = String.fromCharCode(66 + i); // B…I
    total.getCell(2 + i).value = { formula: `SUM(${c}5:${c}${Math.max(n - 1, 5)})`, result: sumOf(pick) };
  });

  for (let r = 5; r <= n; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= heads.length; c++) {
      const cell = row.getCell(c);
      cell.font = r === n ? BOLD : FONT;
      if (c > 1) cell.numFmt = AMOUNT_FMT;
      if (c >= 7) cell.fill = SCENARIO_FILLS[c - 7];
      if (r === n) cell.border = { top: { style: "thin" } };
    }
  }

  // What the scenarios mean.
  const notes = [
    "Scenario 1 (Worst): Under_Signature & MV1.1 will not be paid",
    "Scenario 2 (Medium): Under_Signature will not be paid & MV1.1 will be paid",
    "Scenario 3 (Best): Under_Signature & MV1.1 will be paid",
  ];
  notes.forEach((t, i) => {
    const cell = ws.getCell(`A${n + 2 + i}`);
    cell.value = t;
    cell.font = { ...FONT, italic: true };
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
  const { ws, last } = writeDues(wb, result);
  writeSummary(wb, result, ws.name, last);
  wb.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: "visible" }];
  const buf = await wb.xlsx.writeBuffer();
  return { result, blob: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }) };
}

/** Learn the project and Material lists from a model or payment workbook. */
export async function learnFromScenarioFile(data: ArrayBuffer, base: ScenarioConfig, fileName?: string): Promise<ScenarioLearnResult> {
  return learnScenarioConfig(await readSheets(data), base, fileName);
}
