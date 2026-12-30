import { useEffect, type RefObject } from 'react';

const FOOTER = ':scope > .modal-actions, :scope > .dialog-form > .modal-actions';

/// Tells a dialog's stylesheet where its pinned header and footer end. Sticky content and the scrollbar's
/// track keep clear of them, and their hairlines run on through the strip the scrollbar stands in, which
/// belongs to the dialog and which neither of them can reach (surfaces.css). With no scrollbar the strip
/// has no width and nothing is drawn. A dialog that brings its own header lays out its own edges.
export function useDialogEdges(ref: RefObject<HTMLDialogElement | null>, headless: boolean) {
  useEffect(() => {
    const dialog = ref.current;
    const header = dialog?.querySelector<HTMLElement>(':scope > header');
    if (!dialog || !header || typeof ResizeObserver === 'undefined') return;
    let footer: HTMLElement | null = null;
    // The exact layout height: offsetHeight rounds to a whole pixel, which can leave a slit of
    // scrolling rows between the header and what pins under it. The border box is unaffected by
    // the open and close transforms.
    const heights = new Map<Element, number>();
    const heightOf = (element: HTMLElement) => heights.get(element) ?? element.offsetHeight;
    const publish = (name: string, value: number) => {
      if (dialog.style.getPropertyValue(name) !== `${value}px`) dialog.style.setProperty(name, `${value}px`);
    };

    // A phone sheet's handle stands above the header and scrolls away first.
    const followHeader = () => {
      const top = Math.max(0, Math.round(header.offsetTop - dialog.scrollTop));
      publish('--modal-header-line', top + heightOf(header) - 1);
    };
    const measure = () => {
      publish('--modal-header-height', heightOf(header));
      // A phone hides a footer that holds only Done, and then there is no line to continue.
      const footerHeight = footer ? heightOf(footer) : 0;
      if (footerHeight > 0) publish('--modal-footer-height', footerHeight);
      else dialog.style.removeProperty('--modal-footer-height');
      publish('--modal-gutter', Math.max(0, dialog.offsetWidth - dialog.clientWidth - 2 * dialog.clientLeft));
      followHeader();
    };

    const sizes = new ResizeObserver(entries => {
      for (const { target, borderBoxSize } of entries) {
        if (target !== dialog && borderBoxSize?.[0]) heights.set(target, borderBoxSize[0].blockSize);
      }
      measure();
    });
    // The footer can arrive with the content, after the dialog itself.
    const findFooter = () => {
      const found = dialog.querySelector<HTMLElement>(FOOTER);
      if (found === footer) return;
      if (footer) { sizes.unobserve(footer); heights.delete(footer); }
      footer = found;
      if (footer) sizes.observe(footer, { box: 'border-box' });
      measure();
    };
    const children = new MutationObserver(findFooter);
    children.observe(dialog, { childList: true });
    // The content box narrows when the scrollbar appears, which the border box would not say.
    sizes.observe(dialog);
    sizes.observe(header, { box: 'border-box' });
    measure();
    findFooter();
    dialog.addEventListener('scroll', followHeader, { passive: true });
    return () => {
      children.disconnect();
      sizes.disconnect();
      dialog.removeEventListener('scroll', followHeader);
    };
  }, [ref, headless]);
}
