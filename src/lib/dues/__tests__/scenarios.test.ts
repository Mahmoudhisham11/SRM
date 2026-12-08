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
  isDeferredCheque,
  learnScenarioConfig,
  medium,
  paidIn,
  pdcEnd,
  pdcSheetName,
  pickInputSheet,
  scenarioFileName,
  scenarioFromStored,
  scenarioToStored,
  worst,
  type InputSheet,
  type ScenarioConfig,
  type ScenarioRow,
} from "../scenarios";
import { EMPTY_CONFIG } from "../analysis";
import { FILTERED_HEADERS, IN_SAFE_HEADERS, PDC_HEADERS, generateScenarios } from "../scenariosXlsx";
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
const prow = (o: { doc?: number | null; project?: string; vendor?: number | null; name?: string; material?: string | null; type?: string; inv?: string | null; term?: string; due: string; amount: number; applied?: number; payment?: string | null; status?: unknown }) => [
  o.doc === undefined ? 1 : o.doc, "Curve", o.project ?? "P-A", o.vendor === undefined ? 200 : o.vendor, o.name ?? "Vendor B", o.material === undefined ? "Cement" : o.material, o.type ?? "STANDARD", "Supplier",
  o.inv === undefined ? "I-1" : o.inv, "9", o.term ?? "Immediate", d(o.due), o.amount, o.applied ?? 0, { formula: "M3-N3" }, o.payment === undefined ? "Cash" : o.payment, "desc", o.status === undefined ? 0 : o.status,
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
  it("names the file after the day it's made, and the PDC sheet after its 3 months", () => {
    expect(scenarioFileName("2026-12-06")).toBe("Supplier_Payment_Scenarios_Dues_report_06_12_2026.xlsx");
    expect(pdcEnd("2027-01-31")).toBe("2027-04-30");
    expect(pdcEnd("2026-11-30")).toBe("2027-02-28");
    expect(pdcSheetName("2027-01-31")).toBe("PDC Feb-Apr2027");
    expect(pdcSheetName("2026-11-30")).toBe("PDC Dec2026-Feb2027");
    expect(pdcSheetName("2027-01-15")).toBe("PDC Jan-Apr2027");
  });
  it("knows a deferred cheque (both spellings)", () => {
    expect(isDeferredCheque("100% by deffered cheque 90 Days")).toBe(true);
    expect(isDeferredCheque("35% Adv LG, 65% deferred cheque 90 days")).toBe(true);
    expect(isDeferredCheque("100% 60 Days Upon Material and Invoice Receipt")).toBe(false);
  });
  it("scenarios: worst drops Under_Signature and MV1.1, medium drops Under_Signature, best keeps all", () => {
    const safe = {} as ScenarioRow["safe"];
    const base = { index: 0, org: "DMC", project: "", vendor: "", vendorName: "", material: "", type: "STANDARD", invoice: "", po: "", term: "", due: "", bucketFrom: "file" as const, description: "", statusDate: null, docSeq: 1, safe };
    const cash: ScenarioRow = { ...base, status: "", underSignature: false, amounts: { Cash: 100 }, payment: "Cash" };
    const mv: ScenarioRow = { ...base, status: "", underSignature: false, amounts: { "MV1.1": 50 }, payment: "MV1.1" };
    const us: ScenarioRow = { ...base, status: "UNDER_SIGNATURE", underSignature: true, amounts: { Facility: 30 }, payment: "Facility" };
    expect([worst(cash), medium(cash), best(cash)]).toEqual([100, 100, 100]);
    expect([worst(mv), medium(mv), best(mv)]).toEqual([0, 50, 50]);
    expect([worst(us), medium(us), best(us)]).toEqual([0, 0, 30]);
    // Whose name goes under each scenario.
    expect(([1, 2, 3] as const).map((n) => paidIn(cash, n))).toEqual([true, true, true]);
    expect(([1, 2, 3] as const).map((n) => paidIn(mv, n))).toEqual([false, true, true]);
    expect(([1, 2, 3] as const).map((n) => paidIn(us, n))).toEqual([false, false, true]);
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

  it("sorts a payment file: open → Filtered, deferred cheques due soon → PDC, IN_SAFE → In_Safe", () => {
    const res = buildScenarios(
      [paySheet("Dues", [
        prow({ doc: 1, inv: "keep", due: "2026-10-01", amount: 100, payment: "CashHold" }),
        prow({ doc: 2, inv: "us", due: "2026-10-02", amount: 50, payment: "Facility", status: "UNDER_SIGNATURE" }),
        prow({ doc: 3, inv: "delivered", due: "2026-10-03", amount: 70, status: "DELIVERED" }),
        prow({ doc: 4, inv: "safe", due: "2026-10-03", amount: 70, status: "IN_SAFE" }),
        prow({ doc: 5, inv: "na", due: "2026-10-04", amount: 5, status: { error: "#N/A" } }),
        prow({ doc: 6, inv: "debit", due: "2026-10-04", amount: -5, type: "DEBIT" }),
        prow({ doc: 7, inv: "later", due: "2027-02-01", amount: 9 }),
        prow({ doc: 12, inv: "pdc", due: "2027-04-30", amount: 12, term: "100% by deffered cheque 90 Days", payment: "Facility" }),
        prow({ doc: 13, inv: "pdc-too-late", due: "2027-05-01", amount: 13, term: "100% by deferred cheque 150 Days" }),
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
    // A zero amount stays (like the team's report).
    expect(res.rows.map((r) => r.invoice)).toEqual(["keep", "us", "na", "zero", "partly", "mv"]);
    expect(res.rows.map((r) => r.amounts)).toEqual([{ Cash: 100 }, { Facility: 50 }, { Cash: 5 }, { Cash: 0 }, { Standalone: 60 }, { "MV1.1": 8 }]);
    expect(res.rows.map((r) => r.payment)).toEqual(["Cash", "Facility", "Cash", "Cash", "Standalone", "MV1.1"]);
    expect(res.pdc.map((r) => [r.invoice, r.amounts])).toEqual([["pdc", { Facility: 12 }]]);
    expect(res.pdcEnd).toBe("2027-04-30");
    expect(res.inSafe.map((r) => [r.invoice, r.status, r.amounts])).toEqual([["safe", "IN_SAFE", { Cash: 70 }]]);
    expect(res.skipped).toEqual({ paid: 2, later: 2, debit: 1, notFiltered: 0 });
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
    expect(res.rows[0].material).toBe("  Mechanical ");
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

  const pay = () =>
    xlsx([
      paySheet("Dues", [
        prow({ doc: 100000001, inv: "A", vendor: 9001, name: "Vendor One", material: "Concrete", due: "2026-12-01", amount: 100, payment: "Cash" }),
        prow({ doc: 100000002, inv: "B", vendor: 9002, name: "Vendor Two", material: "Concrete", due: "2026-11-01", amount: 40, payment: "MV1.1", status: "UNDER_SIGNATURE" }),
        prow({ doc: 100000003, inv: "C", vendor: 9003, name: "Vendor Three", material: "Steel", due: "2026-11-15", amount: 25.5, payment: "MV1.1" }),
        prow({ doc: 100000004, inv: "D", vendor: 9004, name: "Vendor Four", material: null, due: "2026-11-20", amount: 7, payment: "Standalone-CBD" }),
        prow({ doc: 100000005, inv: "E", vendor: 9005, name: "Vendor Five", due: "2027-03-01", amount: 300, term: "100% by deffered cheque 90 Days", payment: "Facility" }),
        prow({ doc: 100000006, inv: "F", vendor: 9006, name: "Vendor Six", due: "2026-10-01", amount: 90, applied: 10, payment: "Cash", status: "IN_SAFE" }),
      ]),
    ]);

  async function open(blob: Blob) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    return wb;
  }
  // (exceljs reads a cached 0 or "" back as no result; the file does hold them.)
  const f = (ws: ExcelJS.Worksheet, a: string) => {
    const v = ws.getCell(a).value as { formula: string; result?: unknown };
    return { formula: v.formula, result: v.result ?? "" };
  };

  it("has the report's three sheets, laid out like it", async () => {
    const out = await generateScenarios(await pay(), { cutoff: CUT, config: EMPTY_SCENARIO_CONFIG, analysisConfig: null });
    const wb = await open(out.blob);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Filtered", "PDC Feb-Apr2027", "In_Safe"]);
    const ws = wb.getWorksheet("Filtered")!;
    const heads = sheetRows(ws)[1];
    expect(heads.slice(0, 17)).toEqual(FILTERED_HEADERS.slice(0, 17).map((h) => h ?? undefined));
    expect(heads.slice(20)).toEqual(FILTERED_HEADERS.slice(20).map((h) => h ?? undefined));
    // Each scenario's header says what it pays.
    expect(String(heads[17])).toMatch(/^Scenario 1\nWorst/);
    expect(String(heads[18])).toMatch(/^Sceario 2\nMedium/);
    expect(String(heads[19])).toMatch(/^Scenario 3\nBest/);
    expect(ws.views[0]).toMatchObject({ state: "frozen", xSplit: 11, ySplit: 2, topLeftCell: "L3", zoomScale: 90 });
    expect(ws.autoFilter).toBeTruthy();

    // Sorted by due date: B (Nov 1), C, D, A.
    expect([3, 4, 5, 6].map((r) => ws.getCell(`G${r}`).value)).toEqual(["B", "C", "D", "A"]);
    expect(ws.getCell("C3").value).toBe(9002);
    expect(ws.getCell("Y3").value).toBe(100000002);
    expect(ws.getCell("P3").value).toBe("UNDER_SIGNATURE");
    expect(ws.getCell("K3").value).toBe(40);
    // The payment column shows Amount Remaining, the others 0; Payment says which.
    expect(f(ws, "N3")).toEqual({ formula: "K3", result: 40 });
    expect(ws.getCell("L3").value).toBe(0);
    expect(ws.getCell("V3").value).toBe("MV1.1");
    expect(f(ws, "L5")).toEqual({ formula: "K5", result: 7 });
    expect(ws.getCell("V5").value).toBe("Standalone");
    expect(f(ws, "M6")).toEqual({ formula: "K6", result: 100 });
    expect((ws.getCell("J3").value as Date).toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(ws.getCell("J3").numFmt).toBe("d-mmm-yy");

    // What each scenario pays on the row.
    const pays = (r: number) => ["R", "S", "T"].map((c) => f(ws, `${c}${r}`).result || 0);
    expect(pays(3)).toEqual([0, 0, 40]); // under signature
    expect(pays(4)).toEqual([0, 25.5, 25.5]); // MV1.1
    expect(pays(5)).toEqual([7, 7, 7]);
    expect(f(ws, "R3").formula).toBe('IF(P3="UNDER_SIGNATURE",0,SUM(L3,M3,O3))');
    expect(f(ws, "S3").formula).toBe('IF(P3="UNDER_SIGNATURE",0,SUM(L3:O3))');
    expect(f(ws, "T3").formula).toBe("SUM(L3:O3)");

    // Each scenario's total above it.
    expect(f(ws, "R1")).toEqual({ formula: "SUBTOTAL(9,R3:R6)", result: 107 });
    expect(f(ws, "S1").result).toBe(132.5);
    expect(f(ws, "T1").result).toBe(172.5);

    // Totals on row 1 follow the filter.
    expect(f(ws, "K1")).toEqual({ formula: "SUBTOTAL(9,K3:K6)", result: 172.5 });
    expect(f(ws, "N1").result).toBe(65.5);

    const pdc = wb.getWorksheet("PDC Feb-Apr2027")!;
    expect(sheetRows(pdc)[1]).toEqual(PDC_HEADERS.map((h) => h ?? undefined));
    expect(sheetRows(pdc)[2].slice(0, 16)).toEqual(["Curve", "P-A", "Facility", 9005, "Vendor Five", "Cement", "STANDARD", "E", "9", "100% by deffered cheque 90 Days", expect.any(Date), 300, undefined, undefined, undefined, 300]);
    expect(f(pdc, "L1").result).toBe(300);

    const safe = wb.getWorksheet("In_Safe")!;
    expect(sheetRows(safe)[1]).toEqual([...IN_SAFE_HEADERS]);
    const row = sheetRows(safe)[2];
    expect([row[2], row[4], row[13], row[14], row[15], row[17]]).toEqual(["Cash", "Vendor Six", 90, 10, 80, "IN_SAFE"]);
    expect(safe.views[0]).toMatchObject({ state: "frozen", xSplit: 6, ySplit: 2, topLeftCell: "G3" });
  });

  it("reads its own file back the same (with the PDC and In_Safe sheets)", async () => {
    const opts = { cutoff: CUT, config: EMPTY_SCENARIO_CONFIG, analysisConfig: null };
    const first = await generateScenarios(await pay(), opts);
    const again = await generateScenarios(await first.blob.arrayBuffer(), opts);
    expect(again.result.kind).toBe("model");
    expect(again.result.sheetName).toBe("Filtered");
    const view = (r: (typeof first.result.rows)[number]) => [r.invoice, r.amounts, r.status, r.vendorName];
    expect(again.result.rows.map(view)).toEqual(first.result.rows.map(view));
    expect(again.result.pdc.map(view)).toEqual(first.result.pdc.map(view));
    expect(again.result.inSafe.map(view)).toEqual(first.result.inSafe.map(view));
  });
});
