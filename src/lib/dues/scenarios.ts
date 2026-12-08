/**
 * Supplier Payment Scenarios (DMC, Curve).
 *
 * Output, like the team's «Supplier_Payment_Scenarios_Dues_report»:
 *   «Filtered» — every open invoice due up to a cutoff date, its amount in one
 *     of four payment columns (Standalone · Cash · MV1.1 · Facility), and under
 *     each scenario the name of the vendor when that scenario pays it:
 *       Scenario 1 — Worst:  Under_Signature and MV1.1 will not be paid
 *       Scenario 2 — Medium: Under_Signature will not be paid, MV1.1 will be paid
 *       Scenario 3 — Best:   Under_Signature and MV1.1 will be paid
 *   «PDC <Mon>-<Mon><YYYY>» — deferred cheques due in the 3 months after the cutoff.
 *   «In_Safe» — invoices whose cheque is written and waiting (Check Status IN_SAFE).
 *
 * Input: any of the team's workbooks —
 *   • the scenarios model itself (amounts already in the four columns),
 *   • a monthly payment file with a «Payment» column (Cash / CashHold /
 *     Facility / MV1.1 / Standalone-… / PDC …),
 *   • a Supplier Invoices Analysis workbook (its «Filtered» sheet),
 *   • the raw ERP export «DM AP Order To Pay» (split with the Analysis lists
 *     first, then its Filtered rows are used).
 *
 * A row is kept when its Check Status is empty or UNDER_SIGNATURE, it isn't a
 * DEBIT, it has an amount, and it's due on or before the cutoff (or, for a
 * deferred cheque, in the PDC window); IN_SAFE rows go to In_Safe. The payment
 * column comes from the file when it says so, otherwise from the project
 * (each project belongs to one column — learned from the team's files), and
 * Cash for a project nobody has placed yet. Material comes from the file, the
 * learned vendor list, or the app's vendors.
 *
 * Project and vendor lists are business data: they live in the app (Firestore),
 * never in the code.
 */
import { cellISODate, cellNumber, cellString, type Cell } from "./statusReport";
import { buildAnalysis, shortOrg, type AnalysisConfig } from "./analysis";

export const BUCKETS = ["Standalone", "MV1.1", "Facility", "Cash"] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface ScenarioConfig {
  version: 1;
  /** Project name (as written in the files) → payment column. "" = no project. */
  projects: Record<string, Bucket>;
  /** Vendor number → Material. */
  materials: Record<string, string>;
  learnedFrom?: string;
  learnedAt?: number;
}

export const EMPTY_SCENARIO_CONFIG: ScenarioConfig = { version: 1, projects: {}, materials: {} };

export class ScenarioFormatError extends Error {
  constructor(readonly missing: string[]) {
    super(`Missing column(s): ${missing.join(", ")}`);
  }
}
/** The file is the raw ERP export, and the Analysis lists aren't set up yet. */
export class NeedAnalysisListsError extends Error {
  constructor() {
    super("The Analysis lists are needed to split the ERP export");
  }
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** How projects are matched: spacing and case don't matter. */
export const projectKey = (s: string) => norm(s);
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Text of a cell, with Excel errors (#N/A …) read as empty. */
function text(v: Cell): string {
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as { error?: unknown; result?: unknown };
    if ("error" in o) return "";
    if ("result" in o && o.result && typeof o.result === "object" && "error" in (o.result as object)) return "";
  }
  const s = cellString(v);
  return /^#(N\/A|VALUE!|REF!|NAME\?|DIV\/0!|NUM!|NULL!)$/.test(s.trim()) ? "" : s;
}

function num(v: Cell): number {
  const n = cellNumber(v);
  return Number.isFinite(n) ? n : 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** «Cash», «CashHold», «PDC», «MV 1.1», «Standalone-CBD» … → column; «Paid» → paid; unknown → null. */
export function bucketFromLabel(label: string): Bucket | "paid" | null {
  const s = norm(label);
  if (!s) return null;
  if (/^standalone/.test(s)) return "Standalone";
  if (/^mv ?1(\.1)?\b/.test(s)) return "MV1.1";
  if (/^facilit/.test(s)) return "Facility";
  if (/\bpaid\b|^included\b/.test(s)) return "paid";
  if (/^(cash|pdc)/.test(s)) return "Cash";
  return null;
}

/** Last day of next month (the usual horizon: 06-12-2026 → 31-01-2027). */
export function defaultCutoff(todayIso: string): string {
  const [y, m] = todayIso.split("-").map(Number); // m is 1-based
  const last = new Date(Date.UTC(y, m + 1, 0)); // day 0 of the month after next = last day of next month
  return last.toISOString().slice(0, 10);
}

/** Last day of the 3rd month after the cutoff's (31-01-2027 → 30-04-2027): the end of the PDC window. */
export function pdcEnd(cutoff: string): string {
  const [y, m] = cutoff.split("-").map(Number); // m is 1-based
  return new Date(Date.UTC(y, m + 3, 0)).toISOString().slice(0, 10);
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** «PDC Feb-Apr2027» (or «PDC Dec2026-Feb2027» across a new year): the day after the cutoff to pdcEnd. */
export function pdcSheetName(cutoff: string): string {
  const start = new Date(`${cutoff}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() + 1);
  const [ey, em] = pdcEnd(cutoff).split("-").map(Number);
  const sy = start.getUTCFullYear();
  const sm = MON[start.getUTCMonth()];
  return sy === ey ? `PDC ${sm}-${MON[em - 1]}${ey}` : `PDC ${sm}${sy}-${MON[em - 1]}${ey}`;
}

/** «Supplier_Payment_Scenarios_Dues_report_06_12_2026.xlsx» (the day it's made). */
export function scenarioFileName(reportDate: string): string {
  const [y, m, d] = reportDate.split("-");
  return `Supplier_Payment_Scenarios_Dues_report_${d}_${m}_${y}.xlsx`;
}

// ---------------------------------------------------------------------------
// Reading the input

type Kind = "model" | "payment" | "analysis" | "erp" | "list";

interface Cols {
  headerRow: number;
  index: Map<string, number>;
}

const ALIASES: Record<string, string[]> = {
  org: ["Org Name", "Org"],
  project: ["Project Name"],
  vendor: ["Vendor Number"],
  vendorName: ["Vendor Name"],
  material: ["Material"],
  type: ["Invoice Type"],
  invoice: ["Invoice Num"],
  po: ["Po Number"],
  term: ["Term Name"],
  due: ["Due Date"],
  status: ["Check Status"],
  amount: ["Invoice Amount"],
  applied: ["Applied Amount"],
  remaining: ["Amount Remaining"],
  payment: ["Payment"],
  description: ["Description"],
  statusDate: ["Check Status Date"],
  docSeq: ["Doc Sequence Value"],
  siteCode: ["Vendor Site Code"],
  lastApproval: ["Last Approval Date"],
  receivingDate: ["Payment Receiving Date"],
  checkDocSeq: ["Check Doc Seq"],
  checkDate: ["Check Date"],
  checkAmount: ["Check Amount"],
  lookup: ["Status Lookup Code"],
  userName: ["User Name"],
  glDate: ["Gl Date"],
};
type Field = keyof typeof ALIASES;
/** Columns only the In_Safe sheet shows. */
const SAFE_FIELDS = ["siteCode", "lastApproval", "amount", "applied", "receivingDate", "checkDocSeq", "checkDate", "checkAmount", "lookup", "userName", "glDate"] as const;
export type SafeField = (typeof SAFE_FIELDS)[number];

const BUCKET_HEADERS: Record<Bucket, string[]> = {
  Standalone: ["standalone"],
  "MV1.1": ["mv1.1", "mv 1.1"],
  Facility: ["facility"],
  Cash: ["cash"],
};

/** The header row: the first of the top 20 rows with Vendor Number, Invoice Num and Due Date. */
function findCols(rows: Cell[][]): Cols | null {
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const index = new Map<string, number>();
    (rows[r] ?? []).forEach((c, i) => {
      const k = norm(text(c));
      if (k && !index.has(k)) index.set(k, i);
    });
    if (index.has("vendor number") && index.has("invoice num") && index.has("due date")) return { headerRow: r, index };
  }
  return null;
}

function col(cols: Cols, field: Field): number | undefined {
  for (const name of ALIASES[field]) {
    const i = cols.index.get(norm(name));
    if (i !== undefined) return i;
  }
  return undefined;
}

function bucketCols(cols: Cols): Record<Bucket, number> | null {
  const out = {} as Record<Bucket, number>;
  for (const b of BUCKETS) {
    const i = BUCKET_HEADERS[b].map((h) => cols.index.get(h)).find((x) => x !== undefined);
    if (i === undefined) return null;
    out[b] = i;
  }
  return out;
}

function dataRows(rows: Cell[][], cols: Cols): number {
  let n = 0;
  const v = cols.index.get("vendor number")!;
  const inv = cols.index.get("invoice num")!;
  for (let r = cols.headerRow + 1; r < rows.length; r++) if (text(rows[r]?.[v]).trim() || text(rows[r]?.[inv]).trim()) n++;
  return n;
}

export interface InputSheet {
  name: string;
  rows: Cell[][];
}

interface Picked {
  sheet: InputSheet;
  cols: Cols;
  kind: Kind;
}

/**
 * Which sheet to read, in this order: the scenarios model; a payment file's
 * sheet with a «Payment» column (the biggest); an Analysis «Filtered» sheet;
 * the raw ERP export; any other invoice list (the biggest).
 */
export function pickInputSheet(sheets: InputSheet[]): Picked {
  const candidates: Array<Picked & { size: number }> = [];
  for (const sheet of sheets) {
    const cols = findCols(sheet.rows);
    if (!cols) continue;
    const size = dataRows(sheet.rows, cols);
    if (!size) continue;
    let kind: Kind;
    if (bucketCols(cols)) kind = "model";
    else if (col(cols, "payment") !== undefined) kind = "payment";
    else if (norm(sheet.name) === "filtered") kind = "analysis";
    else if (cols.index.has("org id") || /order to pay|^original$/i.test(sheet.name.trim())) kind = "erp";
    else kind = "list";
    candidates.push({ sheet, cols, kind, size });
  }
  const order: Kind[] = ["model", "payment", "analysis", "erp", "list"];
  // A PDC / In_Safe sheet is read alongside the main one, never instead of it.
  candidates.sort((a, b) => Number(isSideSheet(a.sheet.name)) - Number(isSideSheet(b.sheet.name)) || order.indexOf(a.kind) - order.indexOf(b.kind) || b.size - a.size);
  if (!candidates.length) throw new ScenarioFormatError(["Vendor Number", "Invoice Num", "Due Date"]);
  return candidates[0];
}

// ---------------------------------------------------------------------------
// Building the scenarios

export interface ScenarioRow {
  /** Position in the input (keeps the order stable for equal due dates). */
  index: number;
  org: Cell;
  project: string;
  vendor: string;
  vendorName: string;
  material: string;
  type: string;
  invoice: Cell;
  po: Cell;
  term: Cell;
  /** ISO due date, "" when missing. */
  due: string;
  /** "" · "UNDER_SIGNATURE" · "IN_SAFE" */
  status: string;
  underSignature: boolean;
  /** Amount per payment column (normally just one). */
  amounts: Partial<Record<Bucket, number>>;
  /** The payment column the row is in (the biggest one when it's split). */
  payment: Bucket;
  /** Where the payment column came from. */
  bucketFrom: "file" | "project" | "default";
  description: Cell;
  statusDate: Cell;
  docSeq: Cell;
  /** The cheque columns (shown on the In_Safe sheet; empty when the file doesn't have them). */
  safe: Record<SafeField, Cell>;
}

export type InputKind = Kind;

export interface ScenarioResult {
  /** Open invoices due up to the cutoff (the «Filtered» sheet with the scenarios). */
  rows: ScenarioRow[];
  /** Deferred cheques due in the 3 months after the cutoff (the «PDC …» sheet). */
  pdc: ScenarioRow[];
  /** Cheques written and waiting in the safe (Check Status IN_SAFE). */
  inSafe: ScenarioRow[];
  cutoff: string;
  /** Last day of the PDC window. */
  pdcEnd: string;
  kind: InputKind;
  sheetName: string;
  /** Rows of the input that aren't in any sheet, and why. */
  skipped: { paid: number; later: number; debit: number; notFiltered: number };
  /** Projects not on the list yet (their rows went to Cash). */
  newProjects: Array<{ project: string; rows: number; amount: number }>;
  /** Rows with no Material from the file, the list or the vendors. */
  noMaterial: number;
}

export interface ScenarioOptions {
  cutoff: string;
  config: ScenarioConfig;
  /** Needed only when the file is the raw ERP export. */
  analysisConfig: AnalysisConfig | null;
  /** Vendor number → Material from the app's vendors. */
  vendorMaterials?: Record<string, string>;
}

export const rowTotal = (r: ScenarioRow) => round2(BUCKETS.reduce((s, b) => s + (r.amounts[b] ?? 0), 0));
const hasMV = (r: ScenarioRow) => (r.amounts["MV1.1"] ?? 0) !== 0;
/** Scenario 1 (worst): nothing under signature, nothing from MV1.1. */
export const worst = (r: ScenarioRow) => (r.underSignature ? 0 : round2(rowTotal(r) - (r.amounts["MV1.1"] ?? 0)));
/** Scenario 2 (medium): nothing under signature. */
export const medium = (r: ScenarioRow) => (r.underSignature ? 0 : rowTotal(r));
/** Scenario 3 (best): everything. */
export const best = (r: ScenarioRow) => rowTotal(r);
/** Is the vendor paid in this scenario? (1 = Worst, 2 = Medium, 3 = Best) — the names on the sheet. */
export const paidIn = (r: ScenarioRow, scenario: 1 | 2 | 3) =>
  scenario === 3 ? true : scenario === 2 ? !r.underSignature : !r.underSignature && !hasMV(r);

/** «100% by deffered cheque 90 Days», «… deferred cheque …» */
export const isDeferredCheque = (term: string) => /def+er+ed/i.test(term);

const byDue = (a: ScenarioRow, b: ScenarioRow) => (a.due === b.due ? a.index - b.index : !a.due ? 1 : !b.due ? -1 : a.due < b.due ? -1 : 1);

const vendorKey = (v: Cell) => text(v).trim().replace(/\.0+$/, "");

/** The model, the payment file or the Analysis' «Filtered» sheet comes with these; they're read too. */
const isSideSheet = (name: string) => /^pdc\b|^in[ _-]?safe$/i.test(name.trim());

export function buildScenarios(sheets: InputSheet[], opts: ScenarioOptions): ScenarioResult {
  const picked = pickInputSheet(sheets);
  const { cutoff, config } = opts;
  const lastPdc = pdcEnd(cutoff);
  const projectBuckets = new Map(Object.entries(config.projects).map(([p, b]) => [projectKey(p), b]));
  const skipped = { paid: 0, later: 0, debit: 0, notFiltered: 0 };
  const dues: ScenarioRow[] = [];
  const pdc: ScenarioRow[] = [];
  const inSafe: ScenarioRow[] = [];
  const fresh = new Map<string, { project: string; rows: number; amount: number }>();
  const seen = new Set<string>();
  let noMaterial = 0;
  let order = 0;

  const take = (rows: Cell[][], cols: Cols, indices: number[], buckets: Record<Bucket, number> | null) => {
    const at = (cells: Cell[], field: Field): Cell => {
      const i = col(cols, field);
      return i === undefined ? null : cells[i];
    };
    for (const r of indices) {
      const cells = rows[r] ?? [];
      if (!cells.some((c) => text(c).trim() !== "")) continue;
      const vendorName = text(at(cells, "vendorName"));
      const invoice = at(cells, "invoice");
      const docSeq = at(cells, "docSeq");
      // Subtotal lines («… Total», «Grand Total») and hand-written sums under the list.
      if (!text(invoice).trim() && !text(docSeq).trim() && /\btotal$/i.test(clean(vendorName || text(at(cells, "org"))))) continue;
      if (![invoice, docSeq, at(cells, "vendor"), at(cells, "vendorName"), at(cells, "project")].some((c) => text(c).trim() !== "")) continue;

      const type = text(at(cells, "type")).trim().toUpperCase();
      if (type === "DEBIT") {
        skipped.debit++;
        continue;
      }
      const rawStatus = text(at(cells, "status")).trim().toUpperCase();
      const status = rawStatus === "0" ? "" : rawStatus;
      const underSignature = status === "UNDER_SIGNATURE";
      const safe = status === "IN_SAFE";
      if (!(status === "" || underSignature || safe)) {
        skipped.paid++;
        continue;
      }

      // Amount and payment column.
      const amounts: Partial<Record<Bucket, number>> = {};
      let bucketFrom: ScenarioRow["bucketFrom"] = "file";
      const project = clean(text(at(cells, "project")));
      if (buckets) {
        for (const b of BUCKETS) {
          const v = round2(num(cells[buckets[b]]));
          if (v) amounts[b] = v;
        }
      }
      if (!Object.keys(amounts).length) {
        const invoiceAmount = at(cells, "amount");
        const amount =
          text(invoiceAmount).trim() !== ""
            ? round2(num(invoiceAmount) - num(at(cells, "applied")))
            : round2(num(at(cells, "remaining")));
        let label = bucketFromLabel(text(at(cells, "payment")));
        if (label === "paid") {
          if (!safe) {
            skipped.paid++;
            continue;
          }
          label = null;
        }
        let bucket: Bucket;
        if (label) bucket = label;
        else if (projectBuckets.has(projectKey(project))) {
          bucket = projectBuckets.get(projectKey(project))!;
          bucketFrom = "project";
        } else {
          bucket = "Cash";
          bucketFrom = "default";
        }
        amounts[bucket] = amount;
      }
      // A zero amount (e.g. a closed advance) stays, like in the team's report.
      const total = round2(BUCKETS.reduce((s, b) => s + (amounts[b] ?? 0), 0));

      const due = cellISODate(at(cells, "due")) ?? "";
      const term = at(cells, "term");
      let list: ScenarioRow[];
      if (safe) list = inSafe;
      else if (!due || due <= cutoff) list = dues;
      else if (due <= lastPdc && isDeferredCheque(text(term))) list = pdc;
      else {
        skipped.later++;
        continue;
      }

      // The same invoice on two sheets of the file (e.g. the model and its PDC sheet) counts once.
      const vendor = vendorKey(at(cells, "vendor"));
      const key = [text(docSeq).trim(), text(invoice).trim(), vendor, total].join("|");
      if (seen.has(key)) continue;
      seen.add(key);

      if (bucketFrom === "default") {
        const e = fresh.get(projectKey(project)) ?? { project, rows: 0, amount: 0 };
        e.rows++;
        e.amount = round2(e.amount + total);
        fresh.set(projectKey(project), e);
      }

      // The file's own spelling is kept as is (the team filters on it).
      const fileMaterial = text(at(cells, "material"));
      const material = (clean(fileMaterial) ? fileMaterial : "") || config.materials[vendor] || opts.vendorMaterials?.[vendor] || "";
      if (!clean(material)) noMaterial++;
      const payment = BUCKETS.reduce((a, b) => (Math.abs(amounts[b] ?? 0) > Math.abs(amounts[a] ?? 0) ? b : a), BUCKETS.find((b) => amounts[b] !== undefined) ?? "Cash");

      list.push({
        index: order++,
        org: shortOrg(at(cells, "org")),
        project,
        vendor,
        vendorName,
        material,
        type,
        invoice,
        po: at(cells, "po"),
        term,
        due,
        status,
        underSignature,
        amounts,
        payment,
        bucketFrom,
        description: at(cells, "description"),
        statusDate: at(cells, "statusDate"),
        docSeq,
        safe: Object.fromEntries(SAFE_FIELDS.map((f) => [f, at(cells, f)])) as Record<SafeField, Cell>,
      });
    }
  };

  // The rows to read: for the raw ERP export, only what the Analysis puts in Filtered.
  const rows = picked.sheet.rows;
  if (picked.kind === "erp") {
    if (!opts.analysisConfig) throw new NeedAnalysisListsError();
    const analysis = buildAnalysis(rows, opts.analysisConfig);
    const indices = analysis.sheets.Filtered.map((r) => r.index);
    skipped.notFiltered = analysis.totalRows - indices.length;
    take(rows, { headerRow: analysis.cols.headerRow, index: new Map([...analysis.cols.index]) }, indices, null);
  } else {
    const all = (n: number, from: number) => Array.from({ length: Math.max(n - from, 0) }, (_, i) => from + i);
    take(rows, picked.cols, all(rows.length, picked.cols.headerRow + 1), picked.kind === "model" ? bucketCols(picked.cols) : null);
    // Its PDC / In_Safe sheets (e.g. this app's own file uploaded again).
    for (const sheet of sheets) {
      if (sheet === picked.sheet || !isSideSheet(sheet.name)) continue;
      const cols = findCols(sheet.rows);
      if (cols) take(sheet.rows, cols, all(sheet.rows.length, cols.headerRow + 1), bucketCols(cols));
    }
  }

  dues.sort(byDue);
  pdc.sort(byDue);
  inSafe.sort(byDue);
  return {
    rows: dues,
    pdc,
    inSafe,
    cutoff,
    pdcEnd: lastPdc,
    kind: picked.kind,
    sheetName: picked.sheet.name,
    skipped,
    newProjects: [...fresh.values()].sort((a, b) => b.amount - a.amount),
    noMaterial,
  };
}

// ---------------------------------------------------------------------------
// Learning the project and Material lists from the team's files

export interface ScenarioLearnResult {
  config: ScenarioConfig;
  /** How many projects / vendors the file taught. */
  projects: number;
  materials: number;
  sheetName: string;
}

/**
 * Learn project → payment column and vendor → Material from a scenarios
 * model or a payment file, on top of `base` (what the file says wins).
 * A project's column is the one most of its rows are in.
 */
export function learnScenarioConfig(sheets: InputSheet[], base: ScenarioConfig, fileName?: string): ScenarioLearnResult {
  const usable = sheets
    .map((sheet) => ({ sheet, cols: findCols(sheet.rows) }))
    .filter((x): x is { sheet: InputSheet; cols: Cols } => !!x.cols && (!!bucketCols(x.cols) || col(x.cols, "payment") !== undefined || col(x.cols, "material") !== undefined));
  if (!usable.length) throw new ScenarioFormatError(["Standalone / MV1.1 / Facility / Cash", "Payment", "Material"]);
  // The model first, then payment sheets (biggest first) — every sheet teaches.
  usable.sort((a, b) => Number(!!bucketCols(b.cols)) - Number(!!bucketCols(a.cols)) || dataRows(b.sheet.rows, b.cols) - dataRows(a.sheet.rows, a.cols));

  const votes = new Map<string, { name: string; count: Map<Bucket, number> }>();
  const materials = new Map<string, Map<string, number>>();
  for (const { sheet, cols } of usable) {
    const buckets = bucketCols(cols);
    const payment = col(cols, "payment");
    const at = (cells: Cell[], field: Field): Cell => {
      const i = col(cols, field);
      return i === undefined ? null : cells[i];
    };
    for (let r = cols.headerRow + 1; r < sheet.rows.length; r++) {
      const cells = sheet.rows[r] ?? [];
      const vendor = vendorKey(at(cells, "vendor"));
      const invoice = text(at(cells, "invoice")).trim();
      if (!vendor && !invoice) continue;
      let bucket: Bucket | null = null;
      if (buckets) {
        let bestAbs = 0;
        for (const b of BUCKETS) {
          const v = Math.abs(num(cells[buckets[b]]));
          if (v > bestAbs) {
            bestAbs = v;
            bucket = b;
          }
        }
      } else if (payment !== undefined) {
        const label = bucketFromLabel(text(cells[payment]));
        bucket = label === "paid" ? null : label;
      }
      if (bucket) {
        const project = clean(text(at(cells, "project")));
        const key = projectKey(project);
        const v = votes.get(key) ?? { name: project, count: new Map<Bucket, number>() };
        v.count.set(bucket, (v.count.get(bucket) ?? 0) + 1);
        votes.set(key, v);
      }
      const material = clean(text(at(cells, "material")));
      if (vendor && material && material !== "0") {
        const m = materials.get(vendor) ?? new Map<string, number>();
        m.set(material, (m.get(material) ?? 0) + 1);
        materials.set(vendor, m);
      }
    }
  }

  const projects: Record<string, Bucket> = {};
  // Keep the existing spelling of a project already on the list.
  const existing = new Map(Object.keys(base.projects).map((p) => [projectKey(p), p]));
  for (const [p, b] of Object.entries(base.projects)) projects[p] = b;
  for (const [key, { name, count }] of votes) {
    const top = [...count.entries()].sort((a, b) => b[1] - a[1] || BUCKETS.indexOf(a[0]) - BUCKETS.indexOf(b[0]))[0][0];
    projects[existing.get(key) ?? name] = top;
  }
  const learnedMaterials: Record<string, string> = { ...base.materials };
  for (const [vendor, m] of materials) learnedMaterials[vendor] = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];

  return {
    config: { version: 1, projects, materials: learnedMaterials, learnedFrom: fileName, learnedAt: Date.now() },
    projects: votes.size,
    materials: materials.size,
    sheetName: usable[0].sheet.name,
  };
}

// ---------------------------------------------------------------------------
// Stored form (Firestore: srmVoiceLog/shared/settings/paymentScenarios)

export interface StoredScenarioConfig {
  version: 1;
  projectList: Array<{ project: string; bucket: Bucket }>;
  materialList: Array<{ vendor: string; material: string }>;
  learnedFrom?: string;
  learnedAt?: number;
}

/** Project names and vendor numbers can hold «.», «/» …, so they're list items, not field names. */
export function scenarioToStored(c: ScenarioConfig): StoredScenarioConfig {
  const out: StoredScenarioConfig = {
    version: 1,
    projectList: Object.entries(c.projects).map(([project, bucket]) => ({ project, bucket })),
    materialList: Object.entries(c.materials).map(([vendor, material]) => ({ vendor, material })),
  };
  if (c.learnedFrom) out.learnedFrom = c.learnedFrom;
  if (c.learnedAt) out.learnedAt = c.learnedAt;
  return out;
}

export function scenarioFromStored(s: unknown): ScenarioConfig | null {
  const v = s as Partial<StoredScenarioConfig> | null;
  if (!v || !Array.isArray(v.projectList)) return null;
  const projects: Record<string, Bucket> = {};
  for (const item of v.projectList) {
    const { project, bucket } = (item ?? {}) as { project?: unknown; bucket?: unknown };
    if (typeof project === "string" && BUCKETS.includes(bucket as Bucket)) projects[project] = bucket as Bucket;
  }
  const materials: Record<string, string> = {};
  for (const item of Array.isArray(v.materialList) ? v.materialList : []) {
    const { vendor, material } = (item ?? {}) as { vendor?: unknown; material?: unknown };
    if (typeof vendor === "string" && typeof material === "string") materials[vendor] = material;
  }
  const out: ScenarioConfig = { version: 1, projects, materials };
  if (typeof v.learnedFrom === "string") out.learnedFrom = v.learnedFrom;
  if (typeof v.learnedAt === "number") out.learnedAt = v.learnedAt;
  return out;
}
