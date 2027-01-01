import { describe, expect, it } from 'vitest';
import { filesFor } from '../../scripts/page-parts';

const chunk = (fileName: string, component: string | null, imports: string[] = [], isEntry = false) =>
  ({ type: 'chunk' as const, fileName, imports, isEntry, facadeModuleId: isEntry ? '/app/web/index.html' : null,
    modules: component ? { [`/app/web/src/components/${component}.tsx`]: {} } : {} });
const build = Object.fromEntries([
  chunk('assets/index.js', null, ['assets/react.js'], true), chunk('assets/react.js', null),
  chunk('assets/Programs.js', 'Programs', ['assets/index.js', 'assets/thumbs.js', 'assets/react.js']),
  chunk('assets/thumbs.js', null, ['assets/muscles.js']), chunk('assets/muscles.js', null)
].map(part => [part.fileName, part]));

describe('the code a page is opened with', () => {
  it('is its own file and what that needs, without what the app brings anyway', () => {
    expect(filesFor(['Programs'], build)).toEqual(['assets/Programs.js', 'assets/thumbs.js', 'assets/muscles.js']);
  });

  it('brings the styles that come with that code', () => {
    const styled = { ...build, 'assets/Programs.js': { ...build['assets/Programs.js'], viteMetadata: { importedCss: new Set(['assets/Programs.css', 'assets/index.css']) } },
      'assets/index.js': { ...build['assets/index.js'], viteMetadata: { importedCss: new Set(['assets/index.css']) } } };
    expect(filesFor(['Programs'], styled)).toEqual(['assets/Programs.js', 'assets/Programs.css', 'assets/thumbs.js', 'assets/muscles.js']);
  });

  it('stops the build when a page is no longer where it was', () => {
    expect(() => filesFor(['Exercises'], build)).toThrow('Exercises');
  });
});
