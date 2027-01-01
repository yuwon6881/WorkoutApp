import { createElement, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';

/// Code fetched apart from the app's own: a page, or a pop-up. React's own lazy components suspend, and
/// React then keeps whatever replaces a placeholder back until that placeholder has stood for 300 ms.
/// So a page whose code was already here still opened on a placeholder, and a pop-up opened a third of a
/// second late. A part is drawn in the same frame when its code is here, and otherwise as it arrives.
export class CodePart<M> {
  private module: M | undefined;
  private flight: Promise<M> | null = null;
  private failedUrl: URL | undefined;
  private attempt = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly fetchModule: () => Promise<M>,
    private readonly importAgain: (href: string) => Promise<unknown> = href => import(/* @vite-ignore */ href)) {}

  /** The code, once it is here. */
  read = (): M | undefined => this.module;

  load(): Promise<M> {
    if (this.module) return Promise.resolve(this.module);
    this.flight ??= this.fetchOnce().then(module => {
      this.module = module;
      for (const listener of this.listeners) listener();
      return module;
    }).finally(() => { this.flight = null; });
    return this.flight;
  }

  /// Browser module maps also remember failed downloads. A retry of the same built module uses a new URL
  /// identity, while normal navigation still uses Vite's preload and static asset cache.
  private async fetchOnce(): Promise<M> {
    if (this.failedUrl) {
      this.failedUrl.searchParams.set('retry', String(++this.attempt));
      return await this.importAgain(this.failedUrl.href) as M;
    }
    try {
      return await this.fetchModule();
    } catch (error) {
      const script = error instanceof Error && typeof location !== 'undefined'
        ? error.message.match(/dynamically imported module:\s*(\S+\.js)(?:[?#]\S*)?$/i)?.[1] : undefined;
      if (script) {
        const url = new URL(script, location.href);
        if (url.origin === location.origin && /^\/assets\/[^/]+\.js$/.test(url.pathname)) this.failedUrl = url;
      }
      throw error;
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
}

/// The component a part holds, with `placeholder` in its place until its code is here. A failure is
/// thrown to the nearest error boundary, as a lazy component's is, and the next opening asks again.
export function partComponent<M, P extends object>(part: CodePart<M>, pick: (module: M) => ComponentType<P>) {
  return function Part({ placeholder = null, ...props }: P & { placeholder?: ReactNode }) {
    const module = useSyncExternalStore(part.subscribe, part.read, part.read);
    const [failure, setFailure] = useState<{ error: unknown } | null>(null);
    useEffect(() => {
      if (part.read()) return;
      let here = true;
      part.load().catch((error: unknown) => { if (here) setFailure({ error }); });
      return () => { here = false; };
    }, []);
    if (module) return createElement(pick(module), props as unknown as P);
    if (failure) throw failure.error;
    return placeholder;
  };
}
