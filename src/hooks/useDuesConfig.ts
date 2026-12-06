"use client";

import { EMPTY_CONFIG, type AnalysisConfig } from "@/lib/dues/analysis";
import { fromStored, toStored } from "@/lib/dues/configStore";
import { useSharedSettings } from "./useSharedSettings";

export type { SharedProblem, SettingsSource as ConfigSource } from "./useSharedSettings";

/**
 * The Analysis lists (fixed / excluded / Masader vendors + per-invoice
 * decisions), shared by everyone through Firestore
 * (srmVoiceLog/shared/settings/duesAnalysis): upload them once on any device
 * and every other device gets them. A copy is kept on the device so the page
 * also works offline.
 */
const SPEC = { docId: "duesAnalysis", localKey: "srm-voice-log:dues-analysis-config:v1", toStored, fromStored };

export function useDuesConfig() {
  const { value, source, problem, demo, ready, save } = useSharedSettings<AnalysisConfig>(SPEC);
  return { config: value, source, problem, demo, ready, save, empty: EMPTY_CONFIG };
}
