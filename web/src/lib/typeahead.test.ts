import { describe, expect, it } from 'vitest';
import { createTypeahead, isTypedKey, typeaheadMatch } from './typeahead';

const muscles = ['Back', 'Biceps', 'Calves', 'Chest', 'Core', 'Glutes'];

describe('typeaheadMatch', () => {
  it('jumps to the entry a word starts, ignoring case', () => {
    expect(typeaheadMatch(muscles, 'ch', 0)).toBe(3);
    expect(typeaheadMatch(muscles, 'GL', -1)).toBe(5);
  });

  it('stays on the entry it already matches while the word grows', () => {
    expect(typeaheadMatch(muscles, 'co', 4)).toBe(4);
  });

  it('walks through the entries of one letter pressed again', () => {
    expect(typeaheadMatch(muscles, 'c', -1)).toBe(2);
    expect(typeaheadMatch(muscles, 'cc', 2)).toBe(3);
    expect(typeaheadMatch(muscles, 'ccc', 3)).toBe(4);
    expect(typeaheadMatch(muscles, 'cccc', 4)).toBe(2);
  });

  it('prefers an entry that really starts with the doubled letter', () => {
    expect(typeaheadMatch(['10 s', '110 s', '11 s'], '11', 0)).toBe(1);
  });

  it('reports nothing when no entry matches', () => {
    expect(typeaheadMatch(muscles, 'x', 0)).toBe(-1);
    expect(typeaheadMatch([], 'c', 0)).toBe(-1);
  });
});

describe('createTypeahead', () => {
  it('joins quick letters into a word and starts over after a pause', () => {
    let time = 0;
    const typed = createTypeahead(() => time);
    expect(typed.typing()).toBe(false);
    expect(typed.push('c')).toBe('c');
    time = 300;
    expect(typed.typing()).toBe(true);
    expect(typed.push('h')).toBe('ch');
    time = 1200;
    expect(typed.typing()).toBe(false);
    expect(typed.push('b')).toBe('b');
  });

  it('forgets the last word when a list opens again', () => {
    const typed = createTypeahead(() => 0);
    typed.push('c');
    typed.clear();
    expect(typed.typing()).toBe(false);
    expect(typed.push('b')).toBe('b');
  });
});

describe('isTypedKey', () => {
  const press = (key: string, held = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...held });
  it('tells letters from commands', () => {
    expect(isTypedKey(press('c'))).toBe(true);
    expect(isTypedKey(press('ArrowDown'))).toBe(false);
    expect(isTypedKey(press('c', { ctrlKey: true }))).toBe(false);
  });
});
