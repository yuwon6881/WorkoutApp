/// The app sends only "selected": the exact rows the review offered. "block" and "program" can
/// remain in finishes queued by an older build; the server finishes those without changing the program.
export type FinishPlanUpdateInput = {
  scope: 'selected' | 'block' | 'program'; selected?: Record<string, string[]>; changesHash: string; programRevision: number; dayRevisions: Record<string, number>;
};
export type FinishPlanEdit = { name: string; changes?: string[]; occurrences?: number | null };

/// `change` names the target's current and proposed value; `reason` says why a skipped row stays.
export type FinishPlanTarget = {
  id: string; label: string; repeat: boolean; skipped: boolean;
  change?: string | null; reason?: string | null;
  week?: number | null; workout?: string | null;
};
export type FinishPlanOption = { key: string; label: string; targets: FinishPlanTarget[]; source?: string | null; excluded?: string[] | null };

export type FinishPlanPreview = Omit<FinishPlanUpdateInput, 'scope'> & {
  options?: FinishPlanOption[];
  edits: FinishPlanEdit[]; counts: { block: number; program: number }; changes: string[];
};
