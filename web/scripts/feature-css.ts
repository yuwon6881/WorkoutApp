import { readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { preprocessCSS, transformWithEsbuild, type Plugin, type ResolvedConfig } from 'vite';

// These styles participate in the first screen and load with it. All the other feature styles are
// joined into one sheet, linked before the shell stylesheet, which keeps the feature-before-index/layout
// cascade. One sheet, because a page used to wait for each of its twenty-odd files in turn, and every
// file that arrived had the whole document's styles worked out again.
const critical = new Set(['BottomNav.css', 'SideNav.css', 'Dashboard.css', 'History.css', 'ProgressPanels.css',
  'TrainingCalendar.css', 'TrainingCalendarLayout.css', 'NextWorkoutHero.css', 'MuscleThumb.css',
  // Imported by App.tsx, so they are part of the shell's own sheet.
  'NextWorkoutPlan.css', 'ProgramWeekCompletion.css', 'RenderWindow.css', 'ViewSkeleton.css', 'WorkoutFigure.css']);

const isFeatureStyle = (path: string) => path.includes('/src/components/') && !path.includes('/ui/') && !critical.has(basename(path));

/** Every feature style in the order their separate links had: by file name. */
function featureFiles(root: string): string[] {
  const components = resolve(root, 'src/components');
  return readdirSync(components, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.css'))
    .map(name => resolve(components, name).replaceAll('\\', '/'))
    .filter(isFeatureStyle)
    .sort((left, right) => basename(left).localeCompare(basename(right)));
}

export function featureCss(): Plugin {
  let production = false;
  let resolvedConfig: ResolvedConfig | null = null;
  const prefix = '\0workout-feature-css:';
  return {
    name: 'workout-ordered-feature-css',
    enforce: 'pre',
    configResolved(config) { production = config.command === 'build'; resolvedConfig = config; },
    async buildStart() {
      if (!production || !resolvedConfig) return;
      const config = resolvedConfig;
      // These files skip Vite's CSS pipeline, so its PostCSS pass (hover queries) runs here.
      const styles = await Promise.all(featureFiles(config.root).map(async path => {
        this.addWatchFile(path);
        const { code } = await preprocessCSS(readFileSync(path, 'utf8'), path, config);
        return (await transformWithEsbuild(code, path, { loader: 'css', minify: true })).code;
      }));
      this.emitFile({ type: 'asset', name: 'features.css', source: styles.join('') });
    },
    resolveId(source, importer) {
      if (!importer || !source.endsWith('.css')) return;
      const path = resolve(importer.split('?')[0], '..', source).replaceAll('\\', '/');
      if (!isFeatureStyle(path)) return;
      return prefix + path + '.js';
    },
    load(id) {
      if (!id.startsWith(prefix)) return;
      // The joined sheet is waited for beside the code (app/lazyViews.ts). Waiting in here would keep a
      // sheet that failed once as the module's own failure, which only a reload clears.
      if (production) return `import { featureStylesReady } from '/src/lib/featureStyles.ts'; featureStylesReady().catch(() => undefined);`;
      const path = id.slice(prefix.length, -3);
      const url = `${path.slice(path.lastIndexOf('/src/components/'))}?direct`;
      return `import { loadFeatureStyle } from '/src/lib/featureStyles.ts'; await loadFeatureStyle(${JSON.stringify(url)}, ${JSON.stringify(basename(path))});`;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, context) {
        const file = Object.keys(context.bundle ?? {}).find(name => /(?:^|\/)features-[\w-]+\.css$/.test(name));
        if (!file) return [];
        // Fetched once the page has nothing better to do, and found here by lib/featureStyles.ts.
        return [{ tag: 'link', attrs: { rel: 'prefetch', as: 'style', href: `/${file}`, 'data-feature-sheet': '' }, injectTo: 'head' }];
      }
    }
  };
}
