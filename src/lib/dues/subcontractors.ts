/**
 * Subcontractors Dues (DMC, Curve).
 *
 * Input: the ERP report «DM MST Payment Certificate With Cheque Status» (the
 * «Subcontractors_Dues_Dmc__Curve_Till_…» workbook: a title block, then a
 * header row with Company Name · Project Name · Subcontractor Name · … · Amount
 * To Pay · ملاحظات). Output: the team's «Subcontractors_Dues_Dmc__Curve_Analysis»
 * sheet, with the edits the team makes by hand every time:
 *   • Company Name shortened (Dar Al Mimar … → DMC, Curve … → Curve);
 *   • a «Payment» column after Project Name (each project always has the same
 *     one — Cash, Facility, … — learned from the team's last Analysis);
 *   • Vat and VAt Flag dropped;
 *   • «Due Date» = Posting Date + 60 days (a formula) after Posting Date;
 *   • empty Check Amount and Invoice paid amount written as 0;
 *   • rows sorted by Posting Date (ties keep the ERP's order);
 *   • the invoices the team highlighted last time highlighted again.
 *
 * Project and invoice lists are business data: they live in the app
 * (Firestore), never in the code.
 */
import { cellISODate, cellNumber, cellString, type Cell } from "./statusReport";
import { shortOrg } from "./analysis";

export interface SubConfig {
  version: 1;
  /** Project name (as written in the files) → Payment label. */
  payments: Record<string, string>;
  /** Invoice key (see subRowKey) → the cells the team highlighted and in which colour. */
  highlights: Record<string, Highlight>;
  learnedFrom?: string;
  learnedAt?: number;
}

export interface Highlight {
  /** ARGB, e.g. FFFFFF00 (yellow). */
  color: string;
  /** The highlighted columns, by header. */
  columns: SubColumn[];
}

export const EMPTY_SUB_CONFIG: SubConfig = { version: 1, payments: {}, highlights: {} };

/** Days from Posting Date to Due Date. */
export const DUE_DAYS = 60;
/** The Payment of a project nobody has placed yet. */
export const DEFAULT_PAYMENT = "Cash";

export class SubFormatError extends Error {
  constructor(readonly missing: string[]) {
    super(`Missing column(s): ${missing.join(", ")}`);
  }
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** How projects are matched: spacing and case don't matter. */
export const projectKey = (s: string) => norm(s);
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** The output columns, in order. */
export const SUB_HEADERS = [
  "Company Name", "Project Name", "Payment", "Subcontractor Name", "Contract Number", "Certificate Num", "Cut off date",
  "Work volume till date", "Invoice No", "Work Description", "Current Work", "Last Approval Date", "Posting Date",
  "Due Date", "Check No", "Check Date", "Check Status", "Check Amount", "Invoice paid amount", "Amount To Pay", "ملاحظات",
] as const;
export type SubColumn = (typeof SUB_HEADERS)[number];

/** Columns read from the input (everything but the ones the app makes). */
const READ: SubColumn[] = SUB_HEADERS.filter((h) => h !== "Due Date");
const REQUIRED: SubColumn[] = ["Project Name", "Subcontractor Name", "Invoice No", "Posting Date", "Amount To Pay"];
/** Empty → 0, like the team's sheet. */
const ZERO_IF_EMPTY: SubColumn[] = ["Check Amount", "Invoice paid amount"];

export interface SubSheet {
  name: string;
  rows: Cell[][];
}

interface Layout {
  headerRow: number;
  index: Map<string, number>;
}

/** The header row: the first of the top 30 rows with the required columns. */
function findLayout(rows: Cell[][]): Layout | null {
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const index = new Map<string, number>();
    (rows[r] ?? []).forEach((c, i) => {
      const k = norm(cellString(c));
      if (k && !index.has(k)) index.set(k, i);
    });
    if (REQUIRED.every((h) => index.has(norm(h)))) return { headerRow: r, index };
  }
  return null;
}

const isBlank = (v: Cell) => v == null || cellString(v).trim() === "";

function dataRowCount(rows: Cell[][], l: Layout): number {
  const inv = l.index.get(norm("Invoice No"))!;
  const sub = l.index.get(norm("Subcontractor Name"))!;
  let n = 0;
  for (let r = l.headerRow + 1; r < rows.length; r++) if (!isBlank(rows[r]?.[inv]) || !isBlank(rows[r]?.[sub])) n++;
  return n;
}

/** The sheet with the dues: the biggest one with the required columns. */
export function pickSubSheet(sheets: SubSheet[]): { sheet: SubSheet; layout: Layout } {
  let best: { sheet: SubSheet; layout: Layout; size: number } | null = null;
  for (const sheet of sheets) {
    const layout = findLayout(sheet.rows);
    if (!layout) continue;
    const size = dataRowCount(sheet.rows, layout);
    if (size && (!best || size > best.size)) best = { sheet, layout, size };
  }
  if (!best) throw new SubFormatError(REQUIRED);
  return best;
}

/** Which invoice a row is: Invoice No + Check No (a certificate paid by two cheques is two rows). */
export function subRowKey(invoice: Cell, checkNo: Cell): string {
  return `${cellString(invoice).trim()}|${cellString(checkNo).trim()}`;
}

export interface SubRow {
  /** Position in the input (ties in Posting Date keep this order). */
  index: number;
  values: Record<Exclude<SubColumn, "Due Date">, Cell>;
  /** ISO Posting Date, "" when missing. */
  posting: string;
  paymentFrom: "file" | "project" | "default";
  /** The cells the team highlighted for this invoice last time, if any. */
  highlight?: Highlight;
}

export interface SubResult {
  rows: SubRow[];
  sheetName: string;
  /** Projects not on the list yet (their rows got DEFAULT_PAYMENT). */
  newProjects: Array<{ project: string; rows: number; amount: number }>;
  /** Total Amount To Pay. */
  total: number;
  /** Rows per Payment label. */
  byPayment: Array<{ payment: string; rows: number; amount: number }>;
  highlighted: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const amount = (v: Cell) => {
  const n = cellNumber(v);
  return Number.isFinite(n) ? n : 0;
};

export function buildSubDues(sheets: SubSheet[], config: SubConfig): SubResult {
  const { sheet, layout } = pickSubSheet(sheets);
  const payments = new Map(Object.entries(config.payments).map(([p, x]) => [projectKey(p), x]));
  const at = (cells: Cell[], h: SubColumn): Cell => {
    const i = layout.index.get(norm(h));
    return i === undefined ? null : cells[i];
  };
  const out: SubRow[] = [];
  const fresh = new Map<string, { project: string; rows: number; amount: number }>();

  for (let r = layout.headerRow + 1; r < sheet.rows.length; r++) {
    const cells = sheet.rows[r] ?? [];
    if (isBlank(at(cells, "Invoice No")) && isBlank(at(cells, "Subcontractor Name"))) continue; // blank lines and totals

    const values = {} as SubRow["values"];
    for (const h of READ) values[h as Exclude<SubColumn, "Due Date">] = at(cells, h);
    values["Company Name"] = shortOrg(values["Company Name"]);
    for (const h of ZERO_IF_EMPTY) if (isBlank(values[h as Exclude<SubColumn, "Due Date">])) values[h as Exclude<SubColumn, "Due Date">] = 0;

    const project = clean(cellString(values["Project Name"]));
    let paymentFrom: SubRow["paymentFrom"] = "file";
    const own = clean(cellString(values.Payment));
    if (!own) {
      const known = payments.get(projectKey(project));
      if (known) {
        values.Payment = known;
        paymentFrom = "project";
      } else {
        values.Payment = DEFAULT_PAYMENT;
        paymentFrom = "default";
        const e = fresh.get(projectKey(project)) ?? { project, rows: 0, amount: 0 };
        e.rows++;
        e.amount = round2(e.amount + amount(values["Amount To Pay"]));
        fresh.set(projectKey(project), e);
      }
    } else values.Payment = own;

    out.push({
      index: r,
      values,
      posting: cellISODate(values["Posting Date"]) ?? "",
      paymentFrom,
      highlight: config.highlights[subRowKey(values["Invoice No"], values["Check No"])],
    });
  }

  // By Posting Date; ties keep the ERP's order; no date last.
  out.sort((a, b) => (a.posting === b.posting ? a.index - b.index : !a.posting ? 1 : !b.posting ? -1 : a.posting < b.posting ? -1 : 1));

  const by = new Map<string, { payment: string; rows: number; amount: number }>();
  for (const row of out) {
    const p = cellString(row.values.Payment);
    const e = by.get(p) ?? { payment: p, rows: 0, amount: 0 };
    e.rows++;
    e.amount = round2(e.amount + amount(row.values["Amount To Pay"]));
    by.set(p, e);
  }
  return {
    rows: out,
    sheetName: sheet.name,
    newProjects: [...fresh.values()].sort((a, b) => b.amount - a.amount),
    total: round2(out.reduce((s, row) => s + amount(row.values["Amount To Pay"]), 0)),
    byPayment: [...by.values()].sort((a, b) => b.rows - a.rows),
    highlighted: out.filter((row) => row.highlight).length,
  };
}

// ---------------------------------------------------------------------------
// Learning from the team's last Analysis

export interface SubLearnRow {
  project: Cell;
  payment: Cell;
  invoice: Cell;
  checkNo: Cell;
  /** The row's highlighted cells, if any. */
  highlight?: Highlight;
}

export interface SubLearnResult {
  config: SubConfig;
  projects: number;
  highlights: number;
}

/** Each project's Payment (the most common one in its rows) and the highlighted invoices. */
export function learnSubConfig(rows: SubLearnRow[], base: SubConfig, fileName?: string): SubLearnResult {
  const votes = new Map<string, { name: string; count: Map<string, number> }>();
  const highlights: Record<string, Highlight> = {};
  for (const r of rows) {
    const payment = clean(cellString(r.payment));
    if (payment) {
      const name = clean(cellString(r.project));
      const v = votes.get(projectKey(name)) ?? { name, count: new Map<string, number>() };
      v.count.set(payment, (v.count.get(payment) ?? 0) + 1);
      votes.set(projectKey(name), v);
    }
    if (r.highlight && !isBlank(r.invoice)) highlights[subRowKey(r.invoice, r.checkNo)] = r.highlight;
  }
  if (!votes.size) throw new SubFormatError(["Payment"]);
  const existing = new Map(Object.keys(base.payments).map((p) => [projectKey(p), p]));
  const payments: Record<string, string> = { ...base.payments };
  for (const [key, { name, count }] of votes) payments[existing.get(key) ?? name] = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  // The highlights are the last Analysis' own: they replace the old ones.
  return {
    config: { version: 1, payments, highlights, learnedFrom: fileName, learnedAt: Date.now() },
    projects: votes.size,
    highlights: Object.keys(highlights).length,
  };
}

/** The input's layout, for reading the Analysis' own cells (fills) in the xlsx layer. */
export function subLayout(rows: Cell[][]): { headerRow: number; col: (h: SubColumn) => number | undefined } | null {
  const l = findLayout(rows);
  if (!l) return null;
  return { headerRow: l.headerRow, col: (h) => l.index.get(norm(h)) };
}

// ---------------------------------------------------------------------------
// Stored form (Firestore: srmVoiceLog/shared/settings/subcontractorDues)

export interface StoredSubConfig {
  version: 1;
  projectList: Array<{ project: string; payment: string }>;
  highlightList: Array<{ key: string; color: string; columns: string[] }>;
  learnedFrom?: string;
  learnedAt?: number;
}

/** Project names and invoice numbers can hold «.», «/» …, so they're list items, not field names. */
export function subToStored(c: SubConfig): StoredSubConfig {
  const out: StoredSubConfig = {
    version: 1,
    projectList: Object.entries(c.payments).map(([project, payment]) => ({ project, payment })),
    highlightList: Object.entries(c.highlights).map(([key, h]) => ({ key, color: h.color, columns: [...h.columns] })),
  };
  if (c.learnedFrom) out.learnedFrom = c.learnedFrom;
  if (c.learnedAt) out.learnedAt = c.learnedAt;
  return out;
}

export function subFromStored(s: unknown): SubConfig | null {
  const v = s as Partial<StoredSubConfig> | null;
  if (!v || !Array.isArray(v.projectList)) return null;
  const payments: Record<string, string> = {};
  for (const item of v.projectList) {
    const { project, payment } = (item ?? {}) as { project?: unknown; payment?: unknown };
    if (typeof project === "string" && typeof payment === "string" && payment.trim()) payments[project] = payment;
  }
  const highlights: Record<string, Highlight> = {};
  for (const item of Array.isArray(v.highlightList) ? v.highlightList : []) {
    const { key, color, columns } = (item ?? {}) as { key?: unknown; color?: unknown; columns?: unknown };
    if (typeof key !== "string" || typeof color !== "string" || !/^[0-9A-F]{8}$/i.test(color)) continue;
    const cols = (Array.isArray(columns) ? columns : []).filter((c): c is SubColumn => SUB_HEADERS.includes(c as SubColumn));
    if (cols.length) highlights[key] = { color: color.toUpperCase(), columns: cols };
  }
  const out: SubConfig = { version: 1, payments, highlights };
  if (typeof v.learnedFrom === "string") out.learnedFrom = v.learnedFrom;
  if (typeof v.learnedAt === "number") out.learnedAt = v.learnedAt;
  return out;
}

/** «…_Till_12-12-2026_.xlsx» → 2026-12-12 (the date in the ERP file's name), else null. */
export function dateFromFileName(name: string): string | null {
  const m = /(\d{1,2})[-_.](\d{1,2})[-_.](\d{4})/.exec(name);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** «Subcontractors_Dues_Dmc__Curve_Analysis_12_12_2026.xlsx» */
export function subFileName(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `Subcontractors_Dues_Dmc__Curve_Analysis_${d}_${m}_${y}.xlsx`;
}
