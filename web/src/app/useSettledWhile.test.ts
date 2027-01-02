import { describe, expect, it } from 'vitest';
import { alike } from './useSettledWhile';

describe('whether a covered page has anything to catch up with', () => {
  const data = { name: 'a' };

  it('is no when a new object holds the same things', () => {
    expect(alike({ data, ready: true }, { data, ready: true })).toBe(true);
  });

  it('is yes when one of them changed, came or went', () => {
    expect(alike({ data, ready: true }, { data: { ...data }, ready: true })).toBe(false);
    expect(alike<{ data: object; ready?: boolean }>({ data }, { data, ready: true })).toBe(false);
  });
});
