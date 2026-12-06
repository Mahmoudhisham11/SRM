import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  EMPTY_SCENARIO_CONFIG,
  NeedAnalysisListsError,
  ScenarioFormatError,
  best,
  bucketFromLabel,
  buildScenarios,
  defaultCutoff,
  learnScenarioConfig,
  medium,
  pickInputSheet,
  scenarioFileName,
  scenarioFromStored,
  scenarioSheetName,
  scenarioToStored,
  worst,
  type InputSheet,
  type ScenarioConfig,
} from "../scenarios";
import { EMPTY_CONFIG } from "../analysis";
import { generateScenarios, HEADERS } from "../scenariosXlsx";
import { sheetRows } from "../statusReportXlsx";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const CUT = "2027-01-31";

const MODEL_HEAD = ["Org Name", "Project Name", "Vendor Number", "Vendor Name", "Material", "Invoice Type", "Invoice Num", "Po Number", "Term Name", "Due Date", "Check Status", "Standalone", "MV1.1", "Facility", "Cash", "Scenario 1", "Sceario 2", "Scenario 3", "Description", "Check Status Date", "Doc Sequence Value"];
const PAY_HEAD = ["Doc Sequence Value", "Org", "Project Name", "Vendor Number", "Vendor Name", "Material", "Invoice Type", "Vendor Site Code", "Invoice Num", "Po Number", "Term Name", "Due Date", "Invoice Amount", "Applied Amount", "Amount Remaining", "Payment", "Description", "Check Status"];
const ERP_HEAD = ["Doc Sequence Value", "Vendor Number", "Vendor Name", "Invoice Type", "Vendor Site Code", "Invoice Num", "Po Number", "Invoice Amount", "Description", "Check Status", "Term Name", "Due Date", "Org Id", "Applied Amount", "Amount Remaining", "Org Name", "Project Name"];

/** A model-shaped sheet: blank row 1, totals row 2, header row 3. */
function modelSheet(rows: unknown[][]): InputSheet {
  return { name: "Dues YTD31_01_2027", rows: [[], [], MODEL_HEAD, ...rows] };
}
const mrow = (o: { org?: string; project?: string; vendor?: number; name?: string; material?: string; inv: string; due: string; status?: string; col: "L" | "M" | "N" | "O"; amount: number; doc: number }) => {
  const r: unknown[] = [o.org ?? "DMC", o.project ?? "P-A", o.vendor ?? 100, o.name ?? "Vendor A", o.material ?? "Concrete", "STANDARD", o.inv, "1", "Immediate", d(o.due), o.status ?? null, null, null, null, null, null, null, null, "desc", null, o.doc];
  r[{ L: 11, M: 12, N: 13, O: 14 }[o.col]] = o.amount;
  return r;
};

function paySheet(name: string, rows: unknown[][]): InputSheet {
  return { name, rows: [[null, null, "=SUBTOTAL"], PAY_HEAD, ...rows] };
}
const prow = (o: { doc?: number | null; project?: string; vendor?: number | null; name?: string; material?: string | null; type?: string; inv?: string | null; due: string; amount: number; applied?: number; payment?: string | null; status?: unknown }) => [
  o.doc === undefined ? 1 : o.doc, "Curve", o.project ?? "P-A", o.vendor === undefined ? 200 : o.vendor, o.name ?? "Vendor B", o.material === undefined ? "Cement" : o.material, o.type ?? "STANDARD", "Supplier",
  o.inv === undefined ? "I-1" : o.inv, "9", "Immediate", d(o.due), o.amount, o.applied ?? 0, { formula: "M3-N3" }, o.payment === undefined ? "Cash" : o.payment, "desc", o.status === undefined ? 0 : o.status,
];

describe("helpers", () => {
  it("reads the payment labels of the monthly files", () => {
    expect(bucketFromLabel("Cash")).toBe("Cash");
    expect(bucketFromLabel("CashHold")).toBe("Cash");
    expect(bucketFromLabel("CashRelease")).toBe("Cash");
    expect(bucketFromLabel("Cash/CN")).toBe("Cash");
    expect(bucketFromLabel("PDC")).toBe("Cash");
    expect(bucketFromLabel("MV1.1")).toBe("MV1.1");
    expect(bucketFromLabel("MV 1.1")).toBe("MV1.1");
    expect(bucketFromLabel("Facility")).toBe("Facility");
    expect(bucketFromLabel("Standalone-East")).toBe("Standalone");
    expect(bucketFromLabel("Standalone-West")).toBe("Standalone");
    expect(bucketFromLabel("Paid")).toBe("paid");
    expect(bucketFromLabel("included in Aug Cash")).toBe("paid");
    expect(bucketFromLabel("")).toBeNull();
    expect(bucketFromLabel("something else")).toBeNull();
  });
  it("defaults to the end of next month", () => {
    expect(defaultCutoff("2026-12-06")).toBe("2027-01-31");
    expect(defaultCutoff("2027-01-31")).toBe("2027-02-28");
    expect(defaultCutoff("2028-01-10")).toBe("2028-02-29");
    expect(defaultCutoff("2026-11-24")).toBe("2026-12-31");
  });
  it("names the sheet and the file after the cutoff", () => {
    expect(scenarioSheetName("2027-01-31")).toBe("Dues YTD31_01_2027");
    expect(scenarioFileName("2027-01-31")).toBe("Supplier_Payment_Scenarios_31_01_2027.xlsx");
  });
  it("scenarios: worst drops Under_Signature and MV1.1, medium drops Under_Signature, best keeps all", () => {
    const base = { index: 0, org: "DMC", project: "", vendor: "", vendorName: "", material: "", type: "STANDARD", invoice: "", po: "", term: "", due: "", bucketFrom: "file" as const, description: "", statusDate: null, docSeq: 1 };
    const cash = { ...base, underSignature: false, amounts: { Cash: 100 } };
    const mv = { ...base, underSignature: false, amounts: { "MV1.1": 50 } };
    const us = { ...base, underSignature: true, amounts: { Facility: 30 } };
    expect([worst(cash), medium(cash), best(cash)]).toEqual([100, 100, 100]);
    expect([worst(mv), medium(mv), best(mv)]).toEqual([0, 50, 50]);
    expect([worst(us), medium(us), best(us)]).toEqual([0, 0, 30]);
  });
});

describe("which sheet is read", () => {
  const erp: InputSheet = { name: "DM AP Order To Pay", rows: [[], [], ERP_HEAD, [1, "5", "X", "STANDARD", "Supplier", "A", "", 10, "", "", "", d("2026-12-01"), 81, 0, 10, "Curve Co", "P"]] };
  const filtered: InputSheet = { name: "Filtered", rows: [[], ERP_HEAD.filter((h) => h !== "Org Id"), [1, "5", "X", "STANDARD", "Supplier", "A", "", 10, "", "", "", d("2026-12-01"), 0, 10, "Curve", "P"]] };
  it("prefers the model, then a Payment sheet (the biggest), then Filtered, then the ERP export", () => {
    const pay1 = paySheet("Draft", [prow({ due: "2026-12-01", amount: 1 })]);
    const pay2 = paySheet("Dues", [prow({ due: "2026-12-01", amount: 1 }), prow({ doc: 2, inv: "I-2", due: "2026-12-02", amount: 2 })]);
    const model = modelSheet([mrow({ inv: "A", due: "2026-12-01", col: "O", amount: 5, doc: 1 })]);
    expect(pickInputSheet([erp, filtered, pay1, pay2, model]).kind).toBe("model");
    expect(pickInputSheet([erp, filtered, pay1, pay2]).sheet.name).toBe("Dues");
    expect(pickInputSheet([erp, filtered]).kind).toBe("analysis");
    expect(pickInputSheet([erp]).kind).toBe("erp");
  });
  it("explains what's missing when no sheet fits", () => {
    expect(() => pickInputSheet([{ name: "Summary", rows: [["Row Labels", "Cash"], ["Concrete", 5]] }])).toThrow(ScenarioFormatError);
  });
  it("needs the Analysis lists for the raw ERP export", () => {
    expect(() => buildScenarios([erp], { cutoff: CUT, config: EMPTY_SCENARIO_CONFIG, analysisConfig: null })).toThrow(NeedAnalysisListsError);
    const res = buildScenarios([erp], { cutoff: CUT, config: EMPTY_SCENARIO_CONFIG, analysisConfig: EMPTY_CONFIG });
    expect(res.kind).toBe("erp");
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].org).toBe("Curve");
  });
});

describe("building the scenarios", () => {
  it("keeps a model as it is (columns, amounts, order by due date)", () => {
    const res = buildScenarios(
      [modelSheet([
        mrow({ inv: "B", due: "2026-12-05", col: "M", amount: 20, doc: 2 }),
        mrow({ inv: "A", due: "2026-11-01", col: "L", amount: 10.555, doc: 1, status: "UNDER_SIGNATURE" }),
        mrow({ inv: "C", due: "2026-12-05", col: "O", amount: 30, doc: 3 }),
      ])],
      { cutoff: CUT, config: EMPTY_SCENARIO_CONFIG, analysisConfig: null },
    );
    expect(res.kind).toBe("model");
    expect(res.rows.map((r) => r.invoice)).toEqual(["A", "B", "C"]);
    expect(res.rows.map((r) => r.amounts)).toEqual([{ Standalone: 10.56 }, { "MV1.1": 20 }, { Cash: 30 }]);
    expect(res.rows[0].underSignature).toBe(true);
    expect(res.rows[1].vendor).toBe("100");
    expect(res.newProjects).toEqual([]);
  });

  it("filters a payment file: open status, not DEBIT, has an amount, due by the cutoff", () => {
    const res = buildScenarios(
      [paySheet("Dues", [
        prow({ doc: 1, inv: "keep", due: "2026-10-01", amount: 100, payment: "CashHold" }),
        prow({ doc: 2, inv: "us", due: "2026-10-02", amount: 50, payment: "Facility", status: "UNDER_SIGNATURE" }),
        prow({ doc: 3, inv: "delivered", due: "2026-10-03", amount: 70, status: "DELIVERED" }),
        prow({ doc: 4, inv: "safe", due: "2026-10-03", amount: 70, status: "IN_SAFE" }),
        prow({ doc: 5, inv: "na", due: "2026-10-04", amount: 5, status: { error: "#N/A" } }),
        prow({ doc: 6, inv: "debit", due: "2026-10-04", amount: -5, type: "DEBIT" }),
        prow({ doc: 7, inv: "later", due: "2027-02-01", amount: 9 }),
        prow({ doc: 8, inv: "zero", due: "2026-10-04", amount: 9, applied: 9 }),
        prow({ doc: 9, inv: "paid", due: "2026-10-04", amount: 9, payment: "Paid" }),
        prow({ doc: 10, inv: "partly", due: "2026-10-05", amount: 100, applied: 40, payment: "Standalone-CBD" }),
        prow({ doc: 11, inv: "mv", due: "2026-10-06", amount: 8, payment: "MV 1.1" }),
        // hand-written sums under the list, and a subtotal line
        [null, null, null, null, null, null, null, null, null, null, null, null, 12345.6],
        [null, null, null, null, "Grand Total", null, null, null, null, null, null, null, 999],
      ])],
      { cutoff: CUT, config: EMPTY_SCENARIO_CONFIG, analysisConfig: null },
    );
    expect(res.kind).toBe("payment");
    expect(res.rows.map((r) => r.invoice)).toEqual(["keep", "us", "na", "partly", "mv"]);
    expect(res.rows.map((r) => r.amounts)).toEqual([{ Cash: 100 }, { Facility: 50 }, { Cash: 5 }, { Standalone: 60 }, { "MV1.1": 8 }]);
    expect(res.skipped).toEqual({ paid: 3, later: 1, zero: 1, debit: 1, notFiltered: 0 });
  });

  it("puts rows by project when the file doesn't say, and Cash for new projects", () => {
    const config: ScenarioConfig = { version: 1, projects: { "Site-Alpha  Phase 1.1": "MV1.1", "": "Cash" }, materials: { "300": "Steel" } };
    const res = buildScenarios(
      [{ name: "Filtered", rows: [[], ERP_HEAD.filter((h) => h !== "Org Id"),
        [1, "300", "V", "STANDARD", "Supplier", "A", "", 10, "", "", "", d("2026-12-01"), 0, 10, "DMC", "site-alpha phase 1.1"],
        [2, "301", "W", "STANDARD", "Supplier", "B", "", 20, "", "", "", d("2026-12-02"), 0, 20, "DMC", "New Project"],
        [3, "302", "X", "STANDARD", "Supplier", "C", "", 30, "", " ", "", d("2026-12-03"), 0, 30, "DMC", ""],
        [4, "301", "W", "STANDARD", "Supplier", "D", "", 5, "", "", "", d("2026-12-04"), 0, 5, "DMC", "New Project"],
      ]}],
      { cutoff: CUT, config, analysisConfig: null, vendorMaterials: { "302": "Wood", "300": "ignored" } },
    );
    expect(res.kind).toBe("analysis");
    expect(res.rows.map((r) => [r.amounts, r.bucketFrom])).toEqual([
      [{ "MV1.1": 10 }, "project"],
      [{ Cash: 20 }, "default"],
      [{ Cash: 30 }, "project"],
      [{ Cash: 5 }, "default"],
    ]);
    expect(res.newProjects).toEqual([{ project: "New Project", rows: 2, amount: 25 }]);
    // Material: the list first, then the app's vendors.
    expect(res.rows.map((r) => r.material)).toEqual(["Steel", "", "Wood", ""]);
    expect(res.noMaterial).toBe(2);
  });

  it("a file's own Material wins", () => {
    const res = buildScenarios([paySheet("Dues", [prow({ due: "2026-12-01", amount: 1, material: "  Mechanical " })])], {
      cutoff: CUT,
      config: { version: 1, projects: {}, materials: { "200": "Other" } },
      analysisConfig: null,
    });
    expect(res.rows[0].material).toBe("Mechanical");
  });
});

describe("learning the lists", () => {
  it("learns each project's column (majority) and each vendor's Material, on top of what's there", () => {
    const model = modelSheet([
      mrow({ project: "P1", inv: "1", due: "2026-12-01", col: "M", amount: 1, doc: 1, vendor: 7, material: "Steel" }),
      mrow({ project: "P1", inv: "2", due: "2026-12-01", col: "M", amount: 1, doc: 2, vendor: 7, material: "Steel" }),
      mrow({ project: "P1", inv: "3", due: "2026-12-01", col: "O", amount: 1, doc: 3, vendor: 8, material: "Wood" }),
      mrow({ project: "P2", inv: "4", due: "2026-12-01", col: "N", amount: 1, doc: 4 }),
    ]);
    const pay = paySheet("Dues", [prow({ project: "P3", due: "2026-12-01", amount: 1, payment: "Standalone-North" }), prow({ project: "p2", due: "2026-12-01", amount: 1, payment: "Paid" })]);
    const base: ScenarioConfig = { version: 1, projects: { Old: "Facility", P2: "Cash" }, materials: { "9": "Glass" } };
    const res = learnScenarioConfig([model, pay], base, "model.xlsx");
    expect(res.config.projects).toEqual({ Old: "Facility", P1: "MV1.1", P2: "Facility", P3: "Standalone" });
    expect(res.config.materials).toEqual({ "9": "Glass", "7": "Steel", "8": "Wood", "100": "Concrete", "200": "Cement" });
    expect(res.config.learnedFrom).toBe("model.xlsx");
    expect(res.sheetName).toBe("Dues YTD31_01_2027");
  });
  it("needs a file with payment columns, a Payment column or a Material column", () => {
    const erp: InputSheet = { name: "DM AP", rows: [ERP_HEAD, [1, "5", "X", "STANDARD"]] };
    expect(() => learnScenarioConfig([erp], EMPTY_SCENARIO_CONFIG)).toThrow(ScenarioFormatError);
  });
});

describe("stored lists", () => {
  const cfg: ScenarioConfig = { version: 1, projects: { "Site-Alpha Phase 1.1-B": "MV1.1", "Site/Beta. PKG 1,2": "Standalone", "": "Cash" }, materials: { "9001": "Sand", "9005": "Cement" }, learnedFrom: "m.xlsx", learnedAt: 5 };
  /** Firestore rejects arrays inside arrays and `undefined` values. */
  function firestoreSafe(v: unknown, inArray = false): boolean {
    if (v === undefined) return false;
    if (Array.isArray(v)) return !inArray && v.every((x) => firestoreSafe(x, true));
    if (v && typeof v === "object") return Object.values(v).every((x) => firestoreSafe(x, false));
    return true;
  }
  it("can be saved by Firestore and round-trips", () => {
    expect(firestoreSafe(scenarioToStored(cfg))).toBe(true);
    expect(firestoreSafe(scenarioToStored({ ...cfg, learnedFrom: undefined, learnedAt: undefined }))).toBe(true);
    expect(scenarioFromStored(JSON.parse(JSON.stringify(scenarioToStored(cfg))))).toEqual(cfg);
  });
  it("ignores bad entries", () => {
    expect(scenarioFromStored({ projectList: [{ project: "A", bucket: "Nope" }, { project: "B", bucket: "Cash" }, null], materialList: "x" })).toEqual({ version: 1, projects: { B: "Cash" }, materials: {} });
    expect(scenarioFromStored(null)).toBeNull();
    expect(scenarioFromStored({})).toBeNull();
  });
});

describe("the workbook", () => {
  async function xlsx(sheets: InputSheet[]): Promise<ArrayBuffer> {
    const wb = new ExcelJS.Workbook();
    for (const s of sheets) {
      const ws = wb.addWorksheet(s.name);
      s.rows.forEach((r, i) => r.forEach((v, j) => v != null && (ws.getCell(i + 1, j + 1).value = v as ExcelJS.CellValue)));
    }
    return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  }

  it("is laid out like the model, with live scenario formulas and a Summary", async () => {
    const data = await xlsx([
      paySheet("Dues", [
        prow({ doc: 100000001, inv: "A", vendor: 9001, material: "Concrete", due: "2026-12-01", amount: 100, payment: "Cash" }),
        prow({ doc: 100000002, inv: "B", vendor: 9002, material: "Concrete", due: "2026-11-01", amount: 40, payment: "MV1.1", status: "UNDER_SIGNATURE" }),
        prow({ doc: 100000003, inv: "C", vendor: 9003, material: "Steel*", due: "2026-11-15", amount: 25.5, payment: "MV1.1" }),
        prow({ doc: 100000004, inv: "D", vendor: 9004, material: null, due: "2026-11-20", amount: 7, payment: "Standalone-CBD" }),
      ]),
    ]);
    const out = await generateScenarios(data, { cutoff: CUT, config: EMPTY_SCENARIO_CONFIG, analysisConfig: null });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await out.blob.arrayBuffer());
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Dues YTD31_01_2027", "Summary"]);
    const ws = wb.worksheets[0];
    expect(sheetRows(ws)[2]).toEqual([...HEADERS]);
    expect(ws.views[0]).toMatchObject({ state: "frozen", xSplit: 4, ySplit: 3, zoomScale: 90 });
    expect(ws.autoFilter).toBeTruthy();

    // Sorted by due date: B (Nov 1), C, D, A.
    expect([4, 5, 6, 7].map((r) => ws.getCell(`G${r}`).value)).toEqual(["B", "C", "D", "A"]);
    expect(ws.getCell("C4").value).toBe(9002);
    expect(ws.getCell("U4").value).toBe(100000002);
    expect(ws.getCell("K4").value).toBe("UNDER_SIGNATURE");
    expect(ws.getCell("M4").value).toBe(40);
    expect(ws.getCell("L6").value).toBe(7);
    expect(ws.getCell("O7").value).toBe(100);
    expect((ws.getCell("J4").value as Date).toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(ws.getCell("J4").numFmt).toBe("d-mmm-yy");
    expect(ws.getCell("O7").numFmt.replace(/\\/g, "")).toBe("#,##0.00_ ;[Red]-#,##0.00 ");

    // (exceljs reads a cached 0 back as no result; the file does hold <v>0</v>.)
    const f = (a: string) => {
      const v = ws.getCell(a).value as { formula: string; result?: number };
      return { formula: v.formula, result: v.result ?? 0 };
    };
    expect(f("P4")).toEqual({ formula: 'IF(K4="UNDER_SIGNATURE",0,SUM(L4,N4,O4))', result: 0 });
    expect(f("Q5")).toEqual({ formula: 'IF(K5="UNDER_SIGNATURE",0,SUM(L5:O5))', result: 25.5 });
    expect(f("R4")).toEqual({ formula: "SUM(L4:O4)", result: 40 });
    expect(f("M2")).toEqual({ formula: "SUBTOTAL(9,M4:M7)", result: 65.5 });
    expect(f("P1").result).toBe(107);
    expect(f("Q1").result).toBe(132.5);
    expect(f("R1").result).toBe(172.5);
    expect(String(ws.getCell("P2").value)).toMatch(/^Worst/);

    const sum = wb.getWorksheet("Summary")!;
    const rows = sheetRows(sum);
    expect(rows[3].slice(0, 9)).toEqual(["Material", "Standalone", "MV1.1", "Facility", "Cash", "Total", "Scenario 1 (Worst)", "Scenario 2 (Medium)", "Scenario 3 (Best)"]);
    expect(rows[4][0]).toBe("Concrete");
    const concreteCash = sum.getCell("E5").value as { formula: string; result: number };
    expect(concreteCash.formula).toBe(`SUMIFS('Dues YTD31_01_2027'!$O$4:$O$7,'Dues YTD31_01_2027'!$E$4:$E$7,"=Concrete")`);
    expect(concreteCash.result).toBe(100);
    // Wildcards are escaped; a blank Material matches empty cells.
    expect((sum.getCell("C6").value as { formula: string }).formula).toContain('"=Steel~*"');
    expect(rows[6][0]).toBe("(blank)");
    expect((sum.getCell("B7").value as { formula: string; result: number })).toMatchObject({ result: 7 });
    expect((sum.getCell("B7").value as { formula: string }).formula).toContain(',"")');
    expect((sum.getCell("F8").value as { result: number }).result).toBe(172.5);
    expect(sum.getCell("A8").value).toBe("Grand Total");
  });
});
