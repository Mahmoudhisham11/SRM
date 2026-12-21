"use client";

import { EMPTY_SUB_CONFIG, subFromStored, subToStored, type SubConfig } from "@/lib/dues/subcontractors";
import { useSharedSettings } from "./useSharedSettings";

/**
 * The Subcontractors Dues lists (project → Payment, the highlighted invoices),
 * shared by everyone through Firestore (srmVoiceLog/shared/settings/subcontractorDues).
 */
const SPEC = { docId: "subcontractorDues", localKey: "srm-voice-log:subcontractor-dues-config:v1", toStored: subToStored, fromStored: subFromStored };

export function useSubcontractorConfig() {
  const { value, source, problem, demo, ready, save } = useSharedSettings<SubConfig>(SPEC);
  return { config: value, source, problem, demo, ready, save, empty: EMPTY_SUB_CONFIG };
}
