/**
 * Reads the ERP subcontractors report and writes the team's
 * «Subcontractors Dues» sheet (see subcontractors.ts) with exceljs, laid out
 * like the team's Analysis: row 1 SUBTOTAL of Amount To Pay, row 2 headers
 * (Times New Roman 10 bold, grey; Payment, Work Description and Due Date
 * shaded), data from row 3 (Calibri 10), panes frozen at K3, AutoFilter,
 * zoom 80 %.
 */
import type ExcelJS from "exceljs";
import type { Cell } from "./statusReport";
import { sheetRows } from "./statusReportXlsx";
import {
  DUE_DAYS,
  SUB_HEADERS,
  SubFormatError,
  buildSubDues,
  learnSubConfig,
  subLayout,
  type SubColumn,
  type Highlight,
  type SubConfig,
  type SubLearnResult,
  type SubLearnRow,
  type SubResult,
} from "./subcontractors";

export const ACCOUNTING_FMT = '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)';
const DATE_FMT = "d-mmm-yy";
const theme = (t: number, tint: number): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { theme: t, tint } as unknown as ExcelJS.Color });
const rgb = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const GREY = rgb("FFBFBFBF");
const WHITE = rgb("FFFFFFFF");
const HEAD_FONT: Partial<ExcelJS.Font> = { name: "Times New Roman", size: 10, bold: true };
const DATA_FONT: Partial<ExcelJS.Font> = { name: "Calibri", size: 10, color: { argb: "FF000000" } };

const col = (h: SubColumn) => String.fromCharCode(65 + SUB_HEADERS.indexOf(h));
const WIDTHS: Record<string, number> = {
  A: 5.78, B: 24.33, C: 10.33, D: 33.78, E: 8.78, F: 5.44, G: 9.89, H: 13.78, I: 20.44, J: 23.78, K: 12.89,
  L: 15.89, M: 11, N: 11, O: 15.55, P: 12.55, Q: 18.33, R: 19.33, S: 16.33, T: 18.11, U: 62.55,
};
const DATE_COLS: SubColumn[] = ["Cut off date", "Work volume till date", "Last Approval Date", "Posting Date", "Due Date", "Check Date"];
const MONEY_COLS: SubColumn[] = ["Check Amount", "Invoice paid amount", "Amount To Pay"];
const HEAD_FILL: Partial<Record<SubColumn, ExcelJS.Fill>> = {
  Payment: theme(9, 0.7999816888943144),
  "Work Description": theme(7, 0.7999816888943144),
  "Due Date": theme(8, 0.5999938962981048),
};
const FIRST = 3;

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

const isoToDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const addDays = (iso: string, days: number) => {
  const d = isoToDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};

function writeSheet(wb: ExcelJS.Workbook, res: SubResult) {
  const ws = wb.addWorksheet("Subcontractors Dues");
  ws.views = [{ state: "frozen", xSplit: 10, ySplit: 2, topLeftCell: "K3", zoomScale: 80, zoomScaleNormal: 80 } as ExcelJS.WorksheetView];
  for (const [c, w] of Object.entries(WIDTHS)) ws.getColumn(c).width = w;
  const last = Math.max(FIRST - 1 + res.rows.length, FIRST);
  const T = col("Amount To Pay");

  const total = ws.getCell(`${T}1`);
  total.value = { formula: `SUBTOTAL(9,${T}${FIRST}:${T}${last})`, result: res.total };
  total.numFmt = ACCOUNTING_FMT;
  total.alignment = { horizontal: "left" };

  const header = ws.getRow(2);
  header.height = 12;
  SUB_HEADERS.forEach((h, i) => {
    const cell = header.getCell(i + 1);
    cell.value = h;
    cell.font = HEAD_FONT;
    cell.fill = HEAD_FILL[h] ?? GREY;
    cell.alignment = { horizontal: h === "Work Description" ? "right" : "center", vertical: "middle" };
  });

  const posting = col("Posting Date");
  res.rows.forEach((r, i) => {
    const n = FIRST + i;
    const row = ws.getRow(n);
    SUB_HEADERS.forEach((h, j) => {
      const cell = row.getCell(j + 1);
      cell.value =
        h === "Due Date"
          ? r.posting
            ? { formula: `${posting}${n}+${DUE_DAYS}`, result: addDays(r.posting, DUE_DAYS) }
            : null
          : plain(r.values[h]);
      cell.font = DATA_FONT;
      cell.alignment = { horizontal: h === "Work Description" ? "right" : "left" };
      if (DATE_COLS.includes(h)) cell.numFmt = DATE_FMT;
      else if (MONEY_COLS.includes(h)) cell.numFmt = ACCOUNTING_FMT;
      else if (h === "Check No" && typeof cell.value === "number") cell.numFmt = "0";
      if (r.highlight?.columns.includes(h)) cell.fill = rgb(r.highlight.color);
      else if (h !== "ملاحظات") cell.fill = WHITE;
    });
  });
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: Math.max(FIRST - 1 + res.rows.length, 2), column: SUB_HEADERS.length } };
}

export interface GeneratedSubDues {
  result: SubResult;
  blob: Blob;
}

async function loadWorkbook(data: ArrayBuffer): Promise<ExcelJS.Workbook> {
  const Excel = await loadExcel();
  const wb = new Excel.Workbook();
  await wb.xlsx.load(data);
  return wb;
}

/** Read the ERP report (or a previous Analysis) and write the edited sheet. */
export async function generateSubDues(data: ArrayBuffer, config: SubConfig): Promise<GeneratedSubDues> {
  const src = await loadWorkbook(data);
  const result = buildSubDues(src.worksheets.map((ws) => ({ name: ws.name, rows: sheetRows(ws) })), config);
  const Excel = await loadExcel();
  const wb = new Excel.Workbook();
  wb.calcProperties = { fullCalcOnLoad: true };
  writeSheet(wb, result);
  const buf = await wb.xlsx.writeBuffer();
  return { result, blob: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }) };
}

/** The solid colour of a cell (ARGB), unless it's white or none. */
function highlightOf(cell: ExcelJS.Cell): string | undefined {
  const fill = cell.fill as ExcelJS.FillPattern | undefined;
  if (!fill || fill.type !== "pattern" || fill.pattern !== "solid") return undefined;
  const argb = fill.fgColor?.argb?.toUpperCase();
  if (!argb || !/^[0-9A-F]{8}$/.test(argb) || argb === "FFFFFFFF") return undefined;
  return argb;
}

/** The row's highlighted cells: the most common non-white solid colour, and the columns that have it. */
function highlightsOf(row: ExcelJS.Row, colOf: (h: SubColumn) => number | undefined): Highlight | undefined {
  const found = new Map<string, SubColumn[]>();
  for (const h of SUB_HEADERS) {
    const i = colOf(h);
    if (i === undefined) continue;
    const color = highlightOf(row.getCell(i + 1));
    if (color) found.set(color, [...(found.get(color) ?? []), h]);
  }
  const top = [...found.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  return top ? { color: top[0], columns: top[1] } : undefined;
}

/** Learn each project's Payment and the highlighted invoices from the team's last Analysis. */
export async function learnFromSubFile(data: ArrayBuffer, base: SubConfig, fileName?: string): Promise<SubLearnResult> {
  const wb = await loadWorkbook(data);
  for (const ws of wb.worksheets) {
    const rows = sheetRows(ws);
    const layout = subLayout(rows);
    if (!layout || layout.col("Payment") === undefined) continue;
    const at = (cells: Cell[], h: SubColumn) => {
      const i = layout.col(h);
      return i === undefined ? null : cells[i];
    };
    const learnRows: SubLearnRow[] = [];
    for (let r = layout.headerRow + 1; r < rows.length; r++) {
      const cells = rows[r] ?? [];
      if (!cellText(at(cells, "Invoice No")) && !cellText(at(cells, "Subcontractor Name"))) continue;
      learnRows.push({
        project: at(cells, "Project Name"),
        payment: at(cells, "Payment"),
        invoice: at(cells, "Invoice No"),
        checkNo: at(cells, "Check No"),
        highlight: highlightsOf(ws.getRow(r + 1), layout.col),
      });
    }
    return learnSubConfig(learnRows, base, fileName);
  }
  throw new SubFormatError(["Payment"]);
}

const cellText = (v: Cell) => (v == null ? "" : String(plain(v) ?? "").trim());
