"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { BookOpenCheck, CircleAlert, Download, FileSpreadsheet, Highlighter, ListChecks, LoaderCircle, ShieldCheck, X } from "lucide-react";
import { DesktopHeader, TopBar } from "@/components/AppShell";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui";
import { useI18n } from "@/lib/i18n/useI18n";
import { todayISO, formatDMY } from "@/lib/dates";
import { downloadBlob } from "@/lib/export/exportRows";
import { useSubcontractorConfig } from "@/hooks/useSubcontractorConfig";
import type { SharedProblem } from "@/hooks/useSharedSettings";
import { DEFAULT_PAYMENT, SubFormatError, dateFromFileName, projectKey, subFileName, subFromStored, subToStored, type SubConfig, type SubResult } from "@/lib/dues/subcontractors";
import { DuesTabs } from "./DuesTabs";

const fmtMoney = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Upload = { name: string; data: ArrayBuffer };
type Stage = { kind: "idle" } | { kind: "working" } | { kind: "done"; result: SubResult; blob: Blob } | { kind: "error"; message: string };

/** The Payment labels on the list (most used first), so new projects can be placed with one tap. */
function paymentLabels(config: SubConfig): string[] {
  const count = new Map<string, number>();
  for (const p of Object.values(config.payments)) count.set(p, (count.get(p) ?? 0) + 1);
  if (!count.has(DEFAULT_PAYMENT)) count.set(DEFAULT_PAYMENT, 0);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p]) => p);
}

/**
 * Subcontractors Dues: upload the ERP report «Subcontractors_Dues_Dmc__Curve_Till_…»
 * and download it with the team's usual edits made (see lib/dues/subcontractors.ts).
 * Processed in the browser only; rebuilt by itself whenever the lists change.
 */
export function SubcontractorsPage() {
  const { t } = useI18n();
  const { notify, errorText } = useToast();
  const { config, source, problem, demo, ready, save, empty } = useSubcontractorConfig();
  const input = useRef<HTMLInputElement>(null);
  const learnInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Upload | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [learning, setLearning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const runId = useRef(0);

  const readError = useCallback(
    (e: unknown) => (e instanceof SubFormatError ? t("sub.err.columns", { cols: e.missing.join("، ") }) : t("dues.err.read", { reason: errorText(e) })),
    [t, errorText],
  );

  // Stable while the content is the same (snapshots hand over new objects).
  const cfgKey = JSON.stringify(subToStored(config ?? empty));
  const cfg = useMemo(() => subFromStored(JSON.parse(cfgKey)) ?? empty, [cfgKey, empty]);

  // Build (and rebuild whenever the file or the lists change).
  useEffect(() => {
    if (!file || !ready) return;
    const id = ++runId.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStage({ kind: "working" });
    (async () => {
      await new Promise((r) => setTimeout(r, 30)); // let the spinner paint
      try {
        const { generateSubDues } = await import("@/lib/dues/subcontractorsXlsx");
        const out = await generateSubDues(file.data.slice(0), cfg);
        if (id === runId.current) setStage({ kind: "done", result: out.result, blob: out.blob });
      } catch (e) {
        if (id === runId.current) setStage({ kind: "error", message: readError(e) });
      }
    })();
  }, [file, cfg, ready, readError]);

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
      const { learnFromSubFile } = await import("@/lib/dues/subcontractorsXlsx");
      const res = await learnFromSubFile(await f.arrayBuffer(), cfg, f.name);
      await save(res.config);
      notify(t("sub.learned", { projects: res.projects, highlights: res.highlights }), "success");
    } catch (e) {
      notify(readError(e), "error");
    } finally {
      setLearning(false);
    }
  }

  const working = stage.kind === "working" || (!!file && !ready);
  const outName = subFileName((file && dateFromFileName(file.name)) || todayISO());

  return (
    <div className="flex flex-col gap-5">
      <TopBar title={t("nav.dues")} />
      <DesktopHeader title={t("dues.title")} />
      <DuesTabs />
      <p className="max-w-2xl text-sm text-ink-2">{t("sub.intro")}</p>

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
            <span className="max-w-full break-all font-bold [overflow-wrap:anywhere]">{working ? t("sub.working") : file ? file.name : t("sub.pick")}</span>
            <span className="text-xs text-ink-3">{file && !working ? t("dues.pickAnother") : t("sub.pickHint")}</span>
          </button>
        </div>

        <div className="card flex flex-col gap-2 p-5 text-sm">
          <p className="font-bold">{t("sub.edits.title")}</p>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-xs text-ink-2">
            {(["sub.edits.company", "sub.edits.payment", "sub.edits.vat", "sub.edits.due", "sub.edits.zero", "sub.edits.sort", "sub.edits.highlight"] as const).map((k) => (
              <li key={k}>{t(k)}</li>
            ))}
          </ul>
          <p className="mt-1 flex items-start gap-2 text-xs text-ink-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-closed" aria-hidden />
            {t("dues.private")}
          </p>
        </div>
      </div>

      {stage.kind === "error" && <Notice>{stage.message}</Notice>}
      {stage.kind === "done" && <Result result={stage.result} config={cfg} onDownload={() => downloadBlob(stage.blob, outName)} onChange={save} />}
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

function Chip({ children }: { children: ReactNode }) {
  return <span className="rounded-full bg-surface-pink px-2.5 py-1 text-berry">{children}</span>;
}

/** The team's lists: each project's Payment, and the invoices highlighted last time. */
function ListsCard({
  config,
  source,
  demo,
  problem,
  learning,
  onLearn,
  onChange,
}: {
  config: SubConfig | null;
  source: string;
  demo: boolean;
  problem: SharedProblem;
  learning: boolean;
  onLearn: () => void;
  onChange: (c: SubConfig) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (source === "loading") return null;

  const projects = config ? Object.entries(config.payments).sort((a, b) => a[0].localeCompare(b[0])) : [];
  if (!config || projects.length === 0) {
    return (
      <section className="card flex flex-col gap-3 border-open/40 p-5 sm:flex-row sm:items-center">
        <BookOpenCheck className="h-8 w-8 shrink-0 text-open" aria-hidden />
        <div className="flex-1">
          <p className="font-bold">{t("dues.lists.firstTitle")}</p>
          <p className="mt-1 text-sm text-ink-2">{t("sub.lists.firstBody")}</p>
        </div>
        <Button onClick={onLearn} disabled={learning}>
          {learning ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />}
          {learning ? t("dues.lists.learning") : t("sub.lists.learn")}
        </Button>
      </section>
    );
  }

  const labels = paymentLabels(config);
  const count = (p: string) => projects.filter(([, x]) => x === p).length;
  const setPayment = (project: string, payment: string) => onChange({ ...config, payments: { ...config.payments, [project]: payment } });
  const remove = (project: string) => {
    const next = { ...config.payments };
    delete next[project];
    onChange({ ...config, payments: next });
  };

  return (
    <section className="card flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <ListChecks className="h-6 w-6 text-berry" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-bold">{t("sub.lists.title")}</p>
          <p className="truncate text-xs text-ink-3">
            {config.learnedFrom ? t("dues.lists.from", { file: config.learnedFrom, date: config.learnedAt ? formatDMY(new Date(config.learnedAt).toISOString().slice(0, 10)) : "" }) : ""}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onLearn} disabled={learning}>
          {learning ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />}
          {learning ? t("dues.lists.learning") : t("sub.lists.update")}
        </Button>
      </div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex flex-wrap gap-2 text-start text-xs font-semibold">
        {labels.filter((p) => count(p) > 0).map((p) => (
          <Chip key={p}>
            {p}: {count(p)}
          </Chip>
        ))}
        <Chip>{t("sub.lists.highlights", { n: Object.keys(config.highlights).length })}</Chip>
        <span className="self-center text-berry underline">{open ? t("dues.lists.hide") : t("dues.lists.show")}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 text-sm">
          <p className="text-xs text-ink-3">{t("sub.lists.projectsHint")}</p>
          <ul className="flex max-h-96 flex-col gap-1.5 overflow-y-auto">
            {projects.map(([project, payment]) => (
              <li key={project} className="flex items-center gap-2 border-b border-line py-1.5 last:border-0">
                <span className="min-w-0 flex-1 truncate" dir="ltr" style={{ textAlign: "start" }}>
                  {project || t("sub.noProject")}
                </span>
                <select
                  value={payment}
                  onChange={(e) => setPayment(project, e.target.value)}
                  aria-label={project || t("sub.noProject")}
                  className="h-9 max-w-40 rounded-xl border border-line-strong bg-surface px-2 text-sm"
                >
                  {labels.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => remove(project)} aria-label={t("dues.lists.remove", { name: project || t("sub.noProject") })} className="rounded-full p-1 text-ink-3 hover:bg-danger-bg hover:text-danger">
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

function Result({ result, config, onDownload, onChange }: { result: SubResult; config: SubConfig; onDownload: () => void; onChange: (c: SubConfig) => void }) {
  const { t } = useI18n();
  const labels = paymentLabels(config);
  const place = (project: string, payment: string) => {
    // Keep one spelling per project.
    const existing = Object.keys(config.payments).find((p) => projectKey(p) === projectKey(project)) ?? project;
    onChange({ ...config, payments: { ...config.payments, [existing]: payment } });
  };

  return (
    <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={onDownload}>
          <Download className="h-5 w-5" />
          {t("sub.download")}
        </Button>
        <p className="text-xs text-ink-3">{t("sub.readFrom", { sheet: result.sheetName })}</p>
      </div>

      <div className="card !border-transparent !bg-surface-pink p-4">
        <p className="text-xs font-bold text-ink-3">{t("sub.total", { n: result.rows.length.toLocaleString("en-US") })}</p>
        <p className="truncate text-2xl font-bold tabular-nums text-berry" dir="ltr" style={{ textAlign: "start" }}>
          {fmtMoney(result.total)}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {result.byPayment.map((p) => (
          <div key={p.payment} className="card p-4">
            <p className="truncate text-xs font-bold text-ink-3" dir="ltr" style={{ textAlign: "start" }}>
              {p.payment}
            </p>
            <p className="text-2xl font-bold tabular-nums">{p.rows.toLocaleString("en-US")}</p>
            <p className="truncate text-xs tabular-nums text-ink-3" dir="ltr" style={{ textAlign: "start" }}>
              {fmtMoney(p.amount)}
            </p>
          </div>
        ))}
      </div>
      {result.highlighted > 0 && (
        <p className="flex items-center gap-2 text-xs text-ink-3">
          <Highlighter className="h-4 w-4 shrink-0 text-open" aria-hidden />
          {t("sub.highlighted", { n: result.highlighted })}
        </p>
      )}

      {result.newProjects.length > 0 && (
        <div className="card flex flex-col gap-2 border-open/40 p-4">
          <p className="text-sm font-bold">{t("sub.newProjects", { n: result.newProjects.length })}</p>
          <p className="text-xs text-ink-3">{t("sub.newProjectsBody", { payment: DEFAULT_PAYMENT })}</p>
          <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
            {result.newProjects.map((p) => (
              <li key={p.project} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate" dir="ltr" style={{ textAlign: "start" }}>
                  {p.project || t("sub.noProject")}
                </span>
                <span className="ltr-nums text-xs text-ink-3">
                  {t("dues.rows", { n: p.rows })} · {fmtMoney(p.amount)}
                </span>
                {labels.map((label) => (
                  <Button key={label} size="sm" variant={label === DEFAULT_PAYMENT ? "ghost" : "outline"} onClick={() => place(p.project, label)}>
                    {label}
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
