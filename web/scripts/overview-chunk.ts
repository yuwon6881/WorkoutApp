type ModuleInfo = { isEntry: boolean; importedIds: readonly string[] } | null;
type Graph = { getModuleIds: () => IterableIterator<string>; getModuleInfo: (id: string) => ModuleInfo };

/** Overview is drawn with these three, all fetched together as the app opens. */
const OVERVIEW = ['Dashboard', 'TrainingCalendar', 'WorkoutHistory'];

function reached(graph: Graph, from: string[], without: ReadonlySet<string> = new Set()): Set<string> {
  const found = new Set<string>();
  const next = [...from];
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (found.has(id) || without.has(id)) continue;
    found.add(id);
    next.push(...(graph.getModuleInfo(id)?.importedIds ?? []));
  }
  return found;
}

/// Everything Overview needs beyond the app's own first file, kept in one file. Split by who else uses
/// what, it came in thirty, many of a single icon, and a phone asked for them a handful at a time.
export function overviewModules(graph: Graph): Set<string> {
  const ids = [...graph.getModuleIds()];
  const first = reached(graph, ids.filter(id => graph.getModuleInfo(id)?.isEntry));
  return reached(graph, ids.filter(id => OVERVIEW.some(name => id.replaceAll('\\', '/').endsWith(`/src/components/${name}.tsx`))), first);
}
