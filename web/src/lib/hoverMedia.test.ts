import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import { hoverMedia } from '../../scripts/hover-media';

const css = (source: string) => postcss([hoverMedia()]).process(source, { from: undefined }).css.replace(/\s*([{}])\s*/g, ' $1 ').replace(/\s+/g, ' ').trim();

describe('hover styles on a touch screen', () => {
  it('keeps a press that shares its list with a hover', () => {
    expect(css('.go:is(:hover, :active) svg { color: red }'))
      .toBe('.go:is(:active) svg { color: red } @media (hover: hover) { .go:is(:hover) svg { color: red } }');
    expect(css('.menu:where(:hover, .open, [aria-expanded="true"]) { color: red }'))
      .toBe('.menu:where(.open, [aria-expanded="true"]) { color: red } @media (hover: hover) { .menu:where(:hover) { color: red } }');
  });

  it('leaves a list whole when taking it apart would change which rule wins', () => {
    expect(css('.go:is(:hover, .row .open) { color: red }')).toBe('@media (hover: hover) { .go:is(:hover, .row .open) { color: red } }');
  });

  it('splits a plain selector list and leaves a hover query alone', () => {
    expect(css('.a:hover, .a.on { color: red }')).toBe('.a.on { color: red } @media (hover: hover) { .a:hover { color: red } }');
    expect(css('@media (hover: hover) { .a:hover { color: red } }')).toBe('@media (hover: hover) { .a:hover { color: red } }');
  });
});
