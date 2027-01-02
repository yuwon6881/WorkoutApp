/// Android's text size setting enlarges every font the app draws and none of its widths, so a number in
/// a fixed field would be cut off. This measures how much larger text is drawn here and hands it to the
/// stylesheets as --text-scale, for the few large figures whose place cannot grow with them.
export function publishTextScale(page: Document = document) {
  const probe = page.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;font-size:100px';
  page.body.append(probe);
  const scale = Number.parseFloat(getComputedStyle(probe).fontSize) / 100;
  probe.remove();
  if (scale > 1.01) page.documentElement.style.setProperty('--text-scale', String(Math.min(2, Math.round(scale * 100) / 100)));
}
