/// Plain-language headlines for import review codes. The server's message stays the explanation.
const TITLES: Record<string, string> = {
  program_week_gap: 'Weeks are missing',
  phase_week_gap: 'Weeks are missing from a phase',
  week_day_overflow: 'A week has too many days',
  day_without_exercises: 'A workout has no exercises',
  exercise_without_sets: 'An exercise has no sets',
  working_set_instruction_conflict: 'The note and the set count disagree',
  effort_instruction_conflict: 'The effort instructions disagree',
  rep_technique_conflict: 'The rep target and technique disagree'
};

export function importIssueTitle(code: string, message: string): string {
  return TITLES[code] ?? fallbackTitle(message);
}

/// The first sentence of an unknown issue's message is its best headline.
function fallbackTitle(message: string): string {
  const sentence = message.split(/(?<=\.)\s/)[0]?.trim() ?? '';
  return sentence.length > 0 && sentence.length <= 90 ? sentence.replace(/\.$/, '') : 'Check this item';
}
