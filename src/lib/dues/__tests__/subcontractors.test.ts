import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  DEFAULT_PAYMENT,
  EMPTY_SUB_CONFIG,
  SUB_HEADERS,
  SubFormatError,
  buildSubDues,
  dateFromFileName,
  learnSubConfig,
  subFileName,
  subFromStored,
  subRowKey,
  subToStored,
  type SubConfig,
  type SubSheet,
} from "../subcontractors";
import { generateSubDues, learnFromSubFile } from "../subcontractorsXlsx";
import { sheetRows } from "../statusReportXlsx";

// Synthetic, anonymized data only.
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TILL_HEAD = [
  "Company Name", "Project Name", "Subcontractor Name", "Contract Number", "Certificate Num", "Vat", "VAt Flag", "Cut off date",
  "Work volume till date", "Invoice No", "Work Description", "Current Work", "Last Approval Date", "Posting Date", "Check No",
  "Check Date", "Check Status", "Check Amount", "Invoice paid amount", "Amount To Pay", "ملاحظات",
];

type Line = { org?: string; project: string; sub: string; inv: string; posting: string; check?: string; checkAmt?: number | null; paid?: number | null; pay: number; note?: string };
const tillRow = (l: Line) => [
  l.org ?? "Dar Al Mimar Group Co", l.project, l.sub, "C-1", 1, 14, "Y", d("2026-10-01"), 1000, l.inv, "Works", 500, d("2026-10-10"),
  d(l.posting), l.check ?? null, null, null, l.checkAmt ?? null, l.paid ?? null, l.pay, l.note ?? null,
];
/** The ERP layout: a title block, a SUBTOTAL row, headers in row 11. */
const till = (lines: Line[]): SubSheet => ({
  name: "DM_MST_Payment_Certificate_Wit_",
  rows: [["Subcontractors Dues"], [], [], [], [], [], [], [], [], [], TILL_HEAD, ...lines.map(tillRow), [null, null, null]],
});

const LINES: Line[] = [
  { project: "Project Alpha", sub: "Sub A", inv: "INV-3", posting: "2026-11-05", pay: 300 },
  { org: "Curve Developments", project: "Project Beta", sub: "Sub B", inv: "INV-1", posting: "2026-09-01", check: "777", checkAmt: 50, paid: 50, pay: 100 },
  { project: "Project Gamma", sub: "Sub C", inv: "INV-2", posting: "2026-11-05", pay: 200.25 },
  { project: "Project Alpha", sub: "Sub D", inv: "INV-4", posting: "2026-10-15", pay: 400, note: "keep" },
];
const CONFIG: SubConfig = {
  version: 1,
  payments: { "Project Alpha": "Facility", "project beta": "Curve External" },
  highlights: { [subRowKey("INV-4", null)]: { color: "FFFFFF00", columns: ["Subcontractor Name", "Amount To Pay"] } },
};

describe("buildSubDues", () => {
  it("finds the header under the title block and makes the team's edits", () => {
    const res = buildSubDues([{ name: "Final", rows: [["x"]] }, till(LINES)], CONFIG);
    expect(res.sheetName).toBe("DM_MST_Payment_Certificate_Wit_");
    expect(res.rows).toHaveLength(4);
    // Sorted by Posting Date; the two on 2026-11-05 keep the ERP order.
    expect(res.rows.map((r) => r.values["Invoice No"])).toEqual(["INV-1", "INV-4", "INV-3", "INV-2"]);
    const [beta, alpha4, alpha3, gamma] = res.rows;
    expect(beta.values["Company Name"]).toBe("Curve");
    expect(alpha4.values["Company Name"]).toBe("DMC");
    // Payment: from the list (any spelling), else Cash and reported as new.
    expect(beta.values.Payment).toBe("Curve External");
    expect(alpha3.values.Payment).toBe("Facility");
    expect(alpha3.paymentFrom).toBe("project");
    expect(gamma.values.Payment).toBe(DEFAULT_PAYMENT);
    expect(gamma.paymentFrom).toBe("default");
    expect(res.newProjects).toEqual([{ project: "Project Gamma", rows: 1, amount: 200.25 }]);
    // Empty amounts → 0; filled ones kept.
    expect(alpha3.values["Check Amount"]).toBe(0);
    expect(alpha3.values["Invoice paid amount"]).toBe(0);
    expect(beta.values["Check Amount"]).toBe(50);
    // Vat columns dropped.
    expect(Object.keys(alpha3.values)).not.toContain("Vat");
    expect(alpha4.values["ملاحظات"]).toBe("keep");
    expect(alpha4.highlight?.columns).toEqual(["Subcontractor Name", "Amount To Pay"]);
    expect(res.highlighted).toBe(1);
    expect(res.total).toBe(1000.25);
    expect(res.byPayment.find((p) => p.payment === "Facility")).toEqual({ payment: "Facility", rows: 2, amount: 700 });
  });

  it("keeps a Payment that is already in the file", () => {
    const head = [...TILL_HEAD.slice(0, 2), "Payment", ...TILL_HEAD.slice(2)];
    const row = tillRow(LINES[0]);
    const res = buildSubDues([{ name: "S", rows: [head, [...row.slice(0, 2), "Sodic June", ...row.slice(2)]] }], CONFIG);
    expect(res.rows[0].values.Payment).toBe("Sodic June");
    expect(res.rows[0].paymentFrom).toBe("file");
  });

  it("names the missing columns", () => {
    expect(() => buildSubDues([{ name: "S", rows: [["Company Name", "Project Name"]] }], CONFIG)).toThrow(SubFormatError);
  });
});

describe("learnSubConfig", () => {
  it("takes each project's most common Payment and the highlighted invoices", () => {
    const res = learnSubConfig(
      [
        { project: "Project Alpha", payment: "Cash", invoice: "A1", checkNo: null },
        { project: "Project Alpha", payment: "Facility", invoice: "A2", checkNo: null },
        { project: "Project Alpha", payment: "Facility", invoice: "A3", checkNo: 5, highlight: { color: "FFFFFF00", columns: ["Invoice No"] } },
        { project: "project beta", payment: "Facility2", invoice: "B1", checkNo: null },
      ],
      { ...EMPTY_SUB_CONFIG, payments: { "Project Beta": "Cash" }, highlights: { "OLD|": { color: "FFFF0000", columns: ["Payment"] } } },
      "an.xlsx",
    );
    expect(res.config.payments).toEqual({ "Project Alpha": "Facility", "Project Beta": "Facility2" });
    expect(res.config.highlights).toEqual({ "A3|5": { color: "FFFFFF00", columns: ["Invoice No"] } });
    expect(res.projects).toBe(2);
    expect(res.config.learnedFrom).toBe("an.xlsx");
  });
});

describe("stored form", () => {
  it("round-trips without nested arrays or undefined values", () => {
    const stored = subToStored(CONFIG);
    const json = JSON.stringify(stored);
    expect(json).not.toContain("undefined");
    for (const v of Object.values(stored)) if (Array.isArray(v)) for (const item of v) expect(Array.isArray(item)).toBe(false);
    expect(subFromStored(JSON.parse(json))).toEqual(CONFIG);
  });

  it("drops bad entries", () => {
    const back = subFromStored({
      version: 1,
      projectList: [{ project: "P", payment: "" }, { project: 3, payment: "Cash" }],
      highlightList: [{ key: "k", color: "yellow", columns: ["Payment"] }, { key: "k2", color: "ffffff00", columns: ["Nope", "Payment"] }],
    });
    expect(back).toEqual({ version: 1, payments: {}, highlights: { k2: { color: "FFFFFF00", columns: ["Payment"] } } });
    expect(subFromStored(null)).toBeNull();
  });
});

describe("file names", () => {
  it("reads the date from the ERP file name and names the output", () => {
    expect(dateFromFileName("Subcontractors_Dues_Dmc__Curve_Till_12-12-2026_.xlsx")).toBe("2026-12-12");
    expect(dateFromFileName("dues.xlsx")).toBeNull();
    expect(subFileName("2026-12-03")).toBe("Subcontractors_Dues_Dmc__Curve_Analysis_03_12_2026.xlsx");
  });
});

async function tillWorkbook(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("DM_MST_Payment_Certificate_Wit_");
  for (const row of till(LINES).rows) ws.addRow(row);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

describe("generateSubDues / learnFromSubFile", () => {
  it("writes the Analysis layout and learns it back", async () => {
    const { result, blob } = await generateSubDues(await tillWorkbook(), CONFIG);
    expect(result.rows).toHaveLength(4);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.worksheets[0];
    const rows = sheetRows(ws);
    expect(rows[1]).toEqual([...SUB_HEADERS]);
    // Totals on top; Due Date is a formula on Posting Date.
    expect((ws.getCell("T1").value as ExcelJS.CellFormulaValue).formula).toBe("SUBTOTAL(9,T3:T6)");
    const due = ws.getCell("N3").value as ExcelJS.CellFormulaValue;
    expect(due.formula).toBe("M3+60");
    expect(due.result).toEqual(d("2026-10-31"));
    expect(ws.getCell("C3").value).toBe("Curve External");
    // INV-4 (row 4): only the learned cells are yellow.
    const fill = (a: string) => ((ws.getCell(a).fill as ExcelJS.FillPattern | undefined)?.fgColor as { argb?: string } | undefined)?.argb;
    expect(fill("D4")).toBe("FFFFFF00");
    expect(fill("T4")).toBe("FFFFFF00");
    expect(fill("B4")).not.toBe("FFFFFF00");

    const learned = await learnFromSubFile(await blob.arrayBuffer(), EMPTY_SUB_CONFIG, "out.xlsx");
    expect(learned.config.payments).toEqual({ "Project Beta": "Curve External", "Project Alpha": "Facility", "Project Gamma": "Cash" });
    expect(learned.config.highlights).toEqual(CONFIG.highlights);
  });
});
