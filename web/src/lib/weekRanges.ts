/// Week numbers as a lifter reads them: "Week 3", "Weeks 1–4", "Weeks 1, 3 and 5–7".
export function formatWeeks(weeks: Iterable<number>): string {
  const ordered = [...new Set(weeks)].sort((left, right) => left - right);
  const runs: string[] = [];
  for (let start = 0; start < ordered.length;) {
    let end = start;
    while (ordered[end + 1] === ordered[end] + 1) end++;
    if (end - start >= 2) runs.push(`${ordered[start]}–${ordered[end]}`);
    else runs.push(...ordered.slice(start, end + 1).map(String));
    start = end + 1;
  }
  const list = runs.length > 1 ? `${runs.slice(0, -1).join(', ')} and ${runs.at(-1)}` : runs[0] ?? '';
  return `${ordered.length === 1 ? 'Week' : 'Weeks'} ${list}`;
}
