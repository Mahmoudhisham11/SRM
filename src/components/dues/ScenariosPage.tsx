"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { BookOpenCheck, CircleAlert, Download, FileSpreadsheet, ListChecks, LoaderCircle, ShieldCheck, X } from "lucide-react";
import { DesktopHeader, TopBar } from "@/components/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui";
import { useI18n } from "@/lib/i18n/useI18n";
import { todayISO, formatDMY } from "@/lib/dates";
import { downloadBlob } from "@/lib/export/exportRows";
import { useVendors } from "@/hooks/useCollections";
import { useDuesConfig } from "@/hooks/useDuesConfig";
import { useScenarioConfig } from "@/hooks/useScenarioConfig";
import type { SharedProblem } from "@/hooks/useSharedSettings";
import { BUCKETS, NeedAnalysisListsError, ScenarioFormatError, best, defaultCutoff, medium, paidIn, pdcSheetName, projectKey, scenarioFileName, scenarioFromStored, scenarioToStored, worst, type Bucket, type ScenarioConfig, type ScenarioResult } from "@/lib/dues/scenarios";
import { fromStored, toStored } from "@/lib/dues/configStore";
import { DuesTabs } from "./DuesTabs";

const fmtMoney = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Upload = { name: string; data: ArrayBuffer };
type Stage = { kind: "idle" } | { kind: "working" } | { kind: "done"; result: ScenarioResult; blob: Blob } | { kind: "error"; message: string };

/**
 * Payment Scenarios: upload any of the team's workbooks (the ERP export, an
 * Analysis, a monthly payment file or the scenarios model) and download the
 * «Dues YTD» workbook with the Standalone / MV1.1 / Facility / Cash columns and
 * the Worst / Medium / Best scenarios. Processed in the browser only; it's
 * rebuilt by itself whenever the lists or the date change.
 */
export function ScenariosPage() {
  const { t } = useI18n();
  const { notify, errorText } = useToast();
  const { config, source, problem, demo, ready, save, empty } = useScenarioConfig();
  const analysis = useDuesConfig();
  const vendors = useVendors();
  const input = useRef<HTMLInputElement>(null);
  const learnInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Upload | null>(null);
  const [cutoff, setCutoff] = useState(() => defaultCutoff(todayISO()));
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [learning, setLearning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const runId = useRef(0);

  // Material of each vendor in the app (by vendor number).
  const vendorMaterials = useMemo(() => {
    const out: Record<string, string> = {};
    for (const v of vendors.data) if (v.code && v.material) out[v.code.trim()] = v.material.trim();
    return out;
  }, [vendors.data]);

  const readError = useCallback(
    (e: unknown) =>
      e instanceof NeedAnalysisListsError
        ? t("scen.err.needAnalysis")
        : e instanceof ScenarioFormatError
          ? t("scen.err.columns", { cols: e.missing.join("، ") })
          : t("dues.err.read", { reason: errorText(e) }),
    [t, errorText],
  );

  // Everything the file depends on is settled: the shared lists (not a cached copy) and the vendors.
  const settled = ready && analysis.ready && !vendors.loading;
  // Stable while the content is the same (snapshots hand over new objects).
  const cfgKey = JSON.stringify(scenarioToStored(config ?? empty));
  const cfg = useMemo(() => scenarioFromStored(JSON.parse(cfgKey)) ?? empty, [cfgKey, empty]);
  const analysisKey = analysis.config ? JSON.stringify(toStored(analysis.config)) : "";
  const analysisConfig = useMemo(() => (analysisKey ? fromStored(JSON.parse(analysisKey)) : null), [analysisKey]);
  const materialsKey = JSON.stringify(vendorMaterials);

  // Build (and rebuild whenever the file, the date or a list changes).
  useEffect(() => {
    if (!file || !settled || !/^\d{4}-\d{2}-\d{2}$/.test(cutoff)) return;
    const id = ++runId.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStage({ kind: "working" });
    (async () => {
      await new Promise((r) => setTimeout(r, 30)); // let the spinner paint
      try {
        const { generateScenarios } = await import("@/lib/dues/scenariosXlsx");
        const out = await generateScenarios(file.data.slice(0), { cutoff, config: cfg, analysisConfig, vendorMaterials: JSON.parse(materialsKey) });
        if (id === runId.current) setStage({ kind: "done", result: out.result, blob: out.blob });
      } catch (e) {
        if (id === runId.current) setStage({ kind: "error", message: readError(e) });
      }
    })();
  }, [file, cutoff, cfg, analysisConfig, materialsKey, settled, readError]);

  async function pick(f: File | undefined) {
    if (!f) return;
    if (input.current) input.current.value = "";
    if (!/\.xlsx$/i.test(f.name)) return notify(t("dues.err.type"), "error");
    setFile({ name: f.name, data: await f.arrayBuffer() });
  }

  async function learn(f: File | undefined) {
    if (!f) return;
    if (learnInput.current) learnInput.current.value = "";
    if (!/\.xlsx$/i.test(f.name)) return notify(t("dues.err.type"), "error");
    setLearning(true);
    try {
      const { learnFromScenarioFile } = await import("@/lib/dues/scenariosXlsx");
      const res = await learnFromScenarioFile(await f.arrayBuffer(), cfg, f.name);
      await save(res.config);
      notify(t("scen.learned", { projects: res.projects, materials: res.materials }), "success");
    } catch (e) {
      notify(readError(e), "error");
    } finally {
      setLearning(false);
    }
  }

  const working = stage.kind === "working" || (!!file && !settled);

  return (
    <div className="flex flex-col gap-5">
      <TopBar title={t("nav.dues")} />
      <DesktopHeader title={t("dues.title")} />
      <DuesTabs />
      <p className="max-w-2xl text-sm text-ink-2">{t("scen.intro")}</p>

      <ListsCard config={config} source={source} demo={demo} problem={problem} learning={learning} onLearn={() => learnInput.current?.click()} onChange={save} />
      <input ref={learnInput} type="file" accept=".xlsx" className="hidden" onChange={(e) => learn(e.target.files?.[0])} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div>
          <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <button
            type="button"
            disabled={working}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void pick(e.dataTransfer.files?.[0]);
            }}
            className={`flex h-full min-h-44 w-full flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border-2 border-dashed px-4 py-8 text-center transition disabled:opacity-70 ${
              dragging ? "border-berry bg-surface-pink" : "border-line-strong bg-surface hover:border-berry-soft"
            }`}
          >
            {working ? <LoaderCircle className="h-9 w-9 animate-spin text-berry" aria-hidden /> : <FileSpreadsheet className="h-9 w-9 text-berry" aria-hidden />}
            <span className="max-w-full break-all font-bold [overflow-wrap:anywhere]">{working ? t("scen.working") : file ? file.name : t("scen.pick")}</span>
            <span className="text-xs text-ink-3">{file && !working ? t("dues.pickAnother") : t("scen.pickHint")}</span>
          </button>
        </div>

        <div className="card flex flex-col gap-3 p-5">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-bold">{t("scen.cutoff")}</span>
            <input type="date" value={cutoff} onChange={(e) => e.target.value && setCutoff(e.target.value)} className="h-12 rounded-2xl border border-line-strong bg-surface px-4 text-base" />
          </label>
          <p className="text-xs text-ink-3">{t("scen.cutoffHint")}</p>
          <p className="flex items-start gap-2 text-xs text-ink-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-closed" aria-hidden />
            {t("dues.private")}
          </p>
        </div>
      </div>

      {stage.kind === "error" && <Notice>{stage.message}</Notice>}
      {stage.kind === "done" && (
        <Result result={stage.result} config={cfg} onDownload={() => downloadBlob(stage.blob, scenarioFileName(todayISO()))} onChange={save} />
      )}
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-2xl bg-danger-bg p-4 text-sm text-danger">
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {children}
    </p>
  );
}

/** The team's lists: which payment column each project goes to, and the vendors' Material. */
function ListsCard({
  config,
  source,
  demo,
  problem,
  learning,
  onLearn,
  onChange,
}: {
  config: ScenarioConfig | null;
  source: string;
  demo: boolean;
  problem: SharedProblem;
  learning: boolean;
  onLearn: () => void;
  onChange: (c: ScenarioConfig) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (source === "loading") return null;

  const projects = config ? Object.entries(config.projects).sort((a, b) => a[0].localeCompare(b[0])) : [];
  if (!config || projects.length === 0) {
    return (
      <section className="card flex flex-col gap-3 border-open/40 p-5 sm:flex-row sm:items-center">
        <BookOpenCheck className="h-8 w-8 shrink-0 text-open" aria-hidden />
        <div className="flex-1">
          <p className="font-bold">{t("dues.lists.firstTitle")}</p>
          <p className="mt-1 text-sm text-ink-2">{t("scen.lists.firstBody")}</p>
        </div>
        <Button onClick={onLearn} disabled={learning}>
          {learning ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />}
          {learning ? t("dues.lists.learning") : t("scen.lists.learn")}
        </Button>
      </section>
    );
  }

  const count = (b: Bucket) => projects.filter(([, x]) => x === b).length;
  const setBucket = (project: string, bucket: Bucket) => onChange({ ...config, projects: { ...config.projects, [project]: bucket } });
  const remove = (project: string) => {
    const next = { ...config.projects };
    delete next[project];
    onChange({ ...config, projects: next });
  };

  return (
    <section className="card flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <ListChecks className="h-6 w-6 text-berry" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-bold">{t("scen.lists.title")}</p>
          <p className="truncate text-xs text-ink-3">
            {config.learnedFrom ? t("dues.lists.from", { file: config.learnedFrom, date: config.learnedAt ? formatDMY(new Date(config.learnedAt).toISOString().slice(0, 10)) : "" }) : ""}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onLearn} disabled={learning}>
          {learning ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />}
          {learning ? t("dues.lists.learning") : t("scen.lists.update")}
        </Button>
      </div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex flex-wrap gap-2 text-start text-xs font-semibold">
        {BUCKETS.map((b) => (
          <Chip key={b}>
            {b}: {count(b)}
          </Chip>
        ))}
        <Chip>{t("scen.lists.materials", { n: Object.keys(config.materials).length })}</Chip>
        <span className="self-center text-berry underline">{open ? t("dues.lists.hide") : t("dues.lists.show")}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 text-sm">
          <p className="text-xs text-ink-3">{t("scen.lists.projectsHint")}</p>
          <ul className="flex max-h-96 flex-col gap-1.5 overflow-y-auto">
            {projects.map(([project, bucket]) => (
              <li key={project} className="flex items-center gap-2 border-b border-line py-1.5 last:border-0">
                <span className="min-w-0 flex-1 truncate" dir="ltr" style={{ textAlign: "start" }}>
                  {project || t("scen.noProject")}
                </span>
                <select
                  value={bucket}
                  onChange={(e) => setBucket(project, e.target.value as Bucket)}
                  aria-label={project || t("scen.noProject")}
                  className="h-9 rounded-xl border border-line-strong bg-surface px-2 text-sm"
                >
                  {BUCKETS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => remove(project)} aria-label={t("dues.lists.remove", { name: project || t("scen.noProject") })} className="rounded-full p-1 text-ink-3 hover:bg-danger-bg hover:text-danger">
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!demo && problem?.kind === "rules" && <p className="rounded-xl bg-open-bg px-3 py-2 text-xs text-ink">{t("dues.lists.deviceOnly")}</p>}
      {!demo && problem?.kind === "other" && <p className="rounded-xl bg-open-bg px-3 py-2 text-xs text-ink">{t("dues.lists.syncError", { code: problem.code })}</p>}
      {!demo && !problem && source === "shared" && (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-closed">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
          {t("dues.lists.shared")}
        </p>
      )}
    </section>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="rounded-full bg-surface-pink px-2.5 py-1 text-berry">{children}</span>;
}

const KIND_KEY = { model: "scen.kind.model", payment: "scen.kind.payment", analysis: "scen.kind.analysis", erp: "scen.kind.erp", list: "scen.kind.list" } as const;

function Result({ result, config, onDownload, onChange }: { result: ScenarioResult; config: ScenarioConfig; onDownload: () => void; onChange: (c: ScenarioConfig) => void }) {
  const { t } = useI18n();
  const totals = useMemo(() => {
    const by = Object.fromEntries(BUCKETS.map((b) => [b, { rows: 0, amount: 0 }])) as Record<Bucket, { rows: number; amount: number }>;
    let w = 0;
    let m = 0;
    let b = 0;
    for (const r of result.rows) {
      for (const k of BUCKETS) {
        const v = r.amounts[k];
        if (v) {
          by[k].rows++;
          by[k].amount += v;
        }
      }
      w += worst(r);
      m += medium(r);
      b += best(r);
    }
    // How many vendors each scenario pays (the names on the sheet).
    const vendors = ([1, 2, 3] as const).map((n) => new Set(result.rows.filter((r) => paidIn(r, n)).map((r) => r.vendor || r.vendorName.trim())).size);
    const sumOf = (rows: ScenarioResult["rows"]) => rows.reduce((s, r) => s + best(r), 0);
    return { by, scenarios: [w, m, b], vendors, pdc: sumOf(result.pdc), inSafe: sumOf(result.inSafe) };
  }, [result]);
  const place = (project: string, bucket: Bucket) => {
    // Keep one spelling per project.
    const existing = Object.keys(config.projects).find((p) => projectKey(p) === projectKey(project)) ?? project;
    onChange({ ...config, projects: { ...config.projects, [existing]: bucket } });
  };
  const s = result.skipped;
  const skippedTotal = s.paid + s.later + s.debit;

  return (
    <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={onDownload}>
          <Download className="h-5 w-5" />
          {t("scen.download")}
        </Button>
        <p className="text-xs text-ink-3">{t("scen.readFrom", { sheet: result.sheetName, kind: t(KIND_KEY[result.kind]) })}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {BUCKETS.map((b) => (
          <div key={b} className="card p-4">
            <p className="text-xs font-bold text-ink-3" dir="ltr" style={{ textAlign: "start" }}>
              {b}
            </p>
            <p className="text-2xl font-bold tabular-nums">{totals.by[b].rows.toLocaleString("en-US")}</p>
            <p className="truncate text-xs tabular-nums text-ink-3" dir="ltr" style={{ textAlign: "start" }}>
              {fmtMoney(totals.by[b].amount)}
            </p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(["scen.worst", "scen.medium", "scen.best"] as const).map((k, i) => (
          <div key={k} className={`card p-4 ${i === 2 ? "!border-transparent !bg-surface-pink" : ""}`}>
            <p className="text-xs font-bold text-ink-3">{t(k)}</p>
            <p className={`truncate text-xl font-bold tabular-nums ${i === 2 ? "text-berry" : ""}`} dir="ltr" style={{ textAlign: "start" }}>
              {fmtMoney(totals.scenarios[i])}
            </p>
            <p className="text-xs text-ink-3">{t("scen.vendors", { n: totals.vendors[i].toLocaleString("en-US") })}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-ink-3">
        {t("scen.rowsSummary", { n: result.rows.length.toLocaleString("en-US"), date: formatDMY(result.cutoff) })}
        {skippedTotal > 0 && ` · ${t("scen.skipped", { paid: s.paid, later: s.later, debit: s.debit })}`}
        {result.noMaterial > 0 && ` · ${t("scen.noMaterial", { n: result.noMaterial })}`}
      </p>
      <p className="text-xs text-ink-3">
        <span dir="ltr">{pdcSheetName(result.cutoff)}</span>: {t("scen.pdcSummary", { n: result.pdc.length.toLocaleString("en-US"), amount: fmtMoney(totals.pdc) })}
        {" · "}
        <span dir="ltr">In_Safe</span>: {t("scen.inSafeSummary", { n: result.inSafe.length.toLocaleString("en-US"), amount: fmtMoney(totals.inSafe) })}
      </p>

      {result.newProjects.length > 0 && (
        <div className="card flex flex-col gap-2 border-open/40 p-4">
          <p className="text-sm font-bold">{t("scen.newProjects", { n: result.newProjects.length })}</p>
          <p className="text-xs text-ink-3">{t("scen.newProjectsBody")}</p>
          <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
            {result.newProjects.map((p) => (
              <li key={p.project} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate" dir="ltr" style={{ textAlign: "start" }}>
                  {p.project || t("scen.noProject")}
                </span>
                <span className="ltr-nums text-xs text-ink-3">
                  {t("dues.rows", { n: p.rows })} · {fmtMoney(p.amount)}
                </span>
                {BUCKETS.map((b) => (
                  <Button key={b} size="sm" variant={b === "Cash" ? "ghost" : "outline"} onClick={() => place(p.project, b)}>
                    {b}
                  </Button>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </motion.section>
  );
}
