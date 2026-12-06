"use client";

import { EMPTY_SCENARIO_CONFIG, scenarioFromStored, scenarioToStored, type ScenarioConfig } from "@/lib/dues/scenarios";
import { useSharedSettings } from "./useSharedSettings";

/**
 * The Payment Scenarios lists (project → payment column, vendor → Material),
 * shared by everyone through Firestore (srmVoiceLog/shared/settings/paymentScenarios).
 */
const SPEC = { docId: "paymentScenarios", localKey: "srm-voice-log:payment-scenarios-config:v1", toStored: scenarioToStored, fromStored: scenarioFromStored };

export function useScenarioConfig() {
  const { value, source, problem, demo, ready, save } = useSharedSettings<ScenarioConfig>(SPEC);
  return { config: value, source, problem, demo, ready, save, empty: EMPTY_SCENARIO_CONFIG };
}
