export type FinishPlanUpdateInput = {
  scope: 'block' | 'program' | 'selected'; selected?: Record<string, string[]>; changesHash: string; programRevision: number; dayRevisions: Record<string, number>;
};
export type FinishPlanEdit = { name: string; changes?: string[]; occurrences?: number | null };

export type FinishPlanPreview = Omit<FinishPlanUpdateInput, 'scope'> & {
  options?: { key: string; label: string; targets: { id: string; label: string; repeat: boolean; skipped: boolean }[] }[];
  edits: FinishPlanEdit[]; counts: { block: number; program: number }; changes: string[];
};
