const loads = new Map<string, Promise<void>>();

/** Native stylesheet loading preserves specificity and prevents late CSS from overriding
 * index/layout rules. Links retain alphabetical feature ordering on every navigation path. */
export function loadFeatureStyle(url: string, name: string): Promise<void> {
  const existing = loads.get(name);
  if (existing) return existing;
  const load = new Promise<void>((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = url; link.dataset.featureStyle = name;
    link.onload = () => resolve();
    link.onerror = () => { link.remove(); loads.delete(name); reject(new Error('This view could not load its styles. Reconnect and retry.')); };
    const before = [...document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style[data-vite-dev-id]')]
      .find(element => !element.dataset.featureStyle || element.dataset.featureStyle.localeCompare(name) > 0);
    document.head.insertBefore(link, before ?? null);
  });
  loads.set(name, load);
  return load;
}

/// Resolves once the styles of every page and pop-up beyond the first screen are on the page. A build
/// joins them into one sheet (scripts/feature-css.ts) and names it in the document; in development each
/// component brings its own file, and there is nothing to wait for here.
export function featureStylesReady(): Promise<void> {
  const sheet = typeof document === 'undefined' ? null : document.querySelector<HTMLLinkElement>('link[data-feature-sheet]');
  return sheet ? loadFeatureStyle(sheet.href, 'features.css') : Promise.resolve();
}
