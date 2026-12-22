import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { preprocessCSS, transformWithEsbuild, type Plugin, type ResolvedConfig } from 'vite';

// These styles participate in the first screen. Optional feature links are inserted before
// the shell stylesheet, preserving the existing feature-before-index/layout cascade.
const critical = new Set(['BottomNav.css', 'SideNav.css', 'Dashboard.css', 'History.css', 'ProgressPanels.css',
  'TrainingCalendar.css', 'TrainingCalendarLayout.css', 'NextWorkoutHero.css', 'MuscleThumb.css']);

export function featureCss(): Plugin {
  let production = false;
  let resolvedConfig: ResolvedConfig | null = null;
  const prefix = '\0workout-feature-css:';
  return {
    name: 'workout-ordered-feature-css',
    enforce: 'pre',
    configResolved(config) { production = config.command === 'build'; resolvedConfig = config; },
    resolveId(source, importer) {
      if (!importer || !source.endsWith('.css')) return;
      const path = resolve(importer.split('?')[0], '..', source).replaceAll('\\', '/');
      if (!path.includes('/src/components/') || path.includes('/ui/') || critical.has(basename(path))) return;
      return prefix + path + '.js';
    },
    async load(id) {
      if (!id.startsWith(prefix)) return;
      const path = id.slice(prefix.length, -3);
      const name = basename(path);
      let url: string;
      if (production) {
        // These files skip Vite's CSS pipeline, so its PostCSS pass (hover queries) runs here.
        const source = readFileSync(path, 'utf8');
        const processed = resolvedConfig ? (await preprocessCSS(source, path, resolvedConfig)).code : source;
        const css = await transformWithEsbuild(processed, path, { loader: 'css', minify: true });
        const reference = this.emitFile({ type: 'asset', name, source: css.code });
        url = `import.meta.ROLLUP_FILE_URL_${reference}`;
      } else url = JSON.stringify(`${path.slice(path.lastIndexOf('/src/components/'))}?direct`);
      return `import { loadFeatureStyle } from '/src/lib/featureStyles.ts'; await loadFeatureStyle(${url}, ${JSON.stringify(name)});`;
    }
  };
}
