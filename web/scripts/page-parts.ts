import type { Plugin } from 'vite';

type Part = { type: 'chunk' | 'asset'; fileName: string; isEntry?: boolean; facadeModuleId?: string | null; modules?: object; imports?: string[];
  viteMetadata?: { importedCss: ReadonlySet<string> } };
type Parts = Record<string, Part>;

/** The page each address opens on, and the code it is drawn with. Overview's has parts of its own. A
    workout left open is drawn over whichever page that is, so its code is fetched before the page's. */
const PAGES: Record<string, string[]> = {
  '/': ['Dashboard', 'TrainingCalendar', 'WorkoutHistory'],
  '/workouts': ['Programs'],
  '/muscles': ['MuscleBalanceView'],
  '/exercises': ['Exercises'],
  '/settings': ['Settings'],
  workout: ['WorkoutSheet', 'WorkoutRecoveryBoundary']
};

/** A component's own file and everything it needs that the app's first file does not already bring, styles included. */
export function filesFor(components: string[], parts: Parts): string[] {
  const chunks = Object.values(parts).filter(part => part.type === 'chunk');
  const here = new Set<string>();
  const entry = chunks.find(part => part.isEntry && part.facadeModuleId?.endsWith('/index.html'));
  const take = (fileName: string, into: Set<string>) => {
    if (into.has(fileName) || here.has(fileName)) return;
    into.add(fileName);
    for (const sheet of parts[fileName]?.viteMetadata?.importedCss ?? []) if (!here.has(sheet)) into.add(sheet);
    for (const needed of parts[fileName]?.imports ?? []) take(needed, into);
  };
  if (entry) { const first = new Set<string>(); take(entry.fileName, first); first.forEach(name => here.add(name)); }
  const files = new Set<string>();
  for (const component of components) {
    const chunk = chunks.find(part => Object.keys(part.modules ?? {}).some(id => id.replaceAll('\\', '/').endsWith(`/src/components/${component}.tsx`)));
    if (!chunk) throw new Error(`The build has no ${component}, whose code page-parts.ts fetches ahead.`);
    take(chunk.fileName, files);
  }
  return [...files];
}

// A page's code was asked for only once the app's own had arrived and run, a second later on a slow line.
// The links wait in a <template>, where they do nothing, and public/boot-shell.js puts those of the page
// being opened into the document while the app's own code is still on its way.
export function pageParts(): Plugin {
  return {
    name: 'workout-page-parts',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        if (!context.bundle) return html;
        const parts = context.bundle as unknown as Parts;
        const sheet = Object.keys(parts).find(name => /(?:^|\/)features-[\w-]+\.css$/.test(name));
        const groups = Object.entries(PAGES).map(([path, components]) => {
          // Asked for exactly as the import will ask, or the browser fetches each a second time.
          const links = filesFor(components, parts).map(file => `<link ${file.endsWith('.css') ? 'rel="preload" as="style"' : 'rel="modulepreload"'} crossorigin href="/${file}">`);
          // Overview's styles are its own; every other page also waits for the joined sheet.
          if (sheet && path !== '/') links.unshift(`<link rel="preload" as="style" href="/${sheet}">`);
          return `<div data-page="${path}">${links.join('')}</div>`;
        });
        return html.replace('<div id="root">', `<template id="boot-parts">${groups.join('')}</template><div id="root">`);
      }
    }
  };
}
