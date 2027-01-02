import type { Plugin, Rule } from 'postcss';

const HOVER_QUERY = '(hover: hover)';

/// A touch screen keeps `:hover` applied to whatever was last tapped, so a tab, card or button
/// stays lit after the finger lifts. Every `:hover` selector is therefore moved into a
/// `@media (hover: hover)` block placed straight after its rule, which keeps the cascade order
/// while phones and the Android WebView never match it. Selectors written inside a hover query
/// already are left alone, and a rule mixing hover and non-hover selectors is split in two; so is
/// `:is(:hover, :active)`, whose press belongs on a touch screen even though its hover does not.
export function hoverMedia(): Plugin {
  return {
    postcssPlugin: 'workout-hover-media',
    Rule(rule, { AtRule }) {
      if (!rule.selector.includes(':hover') || insideHoverQuery(rule) || insideKeyframes(rule)) return;
      const selectors = rule.selectors.flatMap(separateHover);
      const hovering = selectors.filter(selector => selector.includes(':hover'));
      const others = selectors.filter(selector => !selector.includes(':hover'));
      const query = new AtRule({ name: 'media', params: HOVER_QUERY });
      query.append(rule.clone({ selectors: hovering }));
      rule.after(query);
      if (others.length) rule.selectors = others;
      else rule.remove();
    }
  };
}
hoverMedia.postcss = true;

/// `a:is(:hover, :active) b` as `a:is(:hover) b` and `a:is(:active) b`. Only lists whose choices all weigh
/// the same are taken apart (one class, attribute or pseudo-class each), so no rule changes its place in the cascade.
export function separateHover(selector: string): string[] {
  const list = /:(is|where)\(([^()]*:hover[^()]*)\)/.exec(selector);
  if (!list) return [selector];
  const choices = list[2].split(',').map(choice => choice.trim());
  const hovering = choices.filter(choice => choice.includes(':hover'));
  const others = choices.filter(choice => !choice.includes(':hover'));
  if (!others.length || !choices.every(choice => /^(\.|:|\[)[^\s.:#[>+~]+$/.test(choice))) return [selector];
  const withChoices = (kept: string[]) => selector.replace(list[0], () => `:${list[1]}(${kept.join(', ')})`);
  return [withChoices(hovering), withChoices(others)];
}

function insideHoverQuery(rule: Rule): boolean {
  for (let parent: Rule['parent'] | undefined = rule.parent; parent; parent = parent.parent as Rule['parent'] | undefined) {
    if (parent.type === 'atrule' && 'name' in parent && parent.name === 'media'
      && /hover:\s*hover/.test(String((parent as { params?: string }).params))) return true;
  }
  return false;
}

function insideKeyframes(rule: Rule): boolean {
  const parent = rule.parent;
  return Boolean(parent && parent.type === 'atrule' && 'name' in parent && String(parent.name).endsWith('keyframes'));
}
