import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchDevice } from '../types';

// Minimal React hook harness: state is kept by call order and the load effect runs once.
const states: unknown[] = [];
let cursor = 0;
let load: (() => void) | null = null;
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: <T>(initial: T) => {
    const index = cursor++;
    if (!(index in states)) states[index] = initial;
    return [states[index] as T, (next: T | ((previous: T) => T)) => {
      states[index] = typeof next === 'function' ? (next as (previous: T) => T)(states[index] as T) : next;
    }] as const;
  },
  useCallback: <T>(callback: T) => callback,
  useEffect: (run: () => void) => { load ??= run; }
}));
const api = vi.hoisted(() => ({ watchDevices: vi.fn(), approveWatchPairing: vi.fn(), revokeWatchDevice: vi.fn() }));
vi.mock('../lib/api', () => ({ api }));

const { WatchPairingSettings } = await import('./WatchPairingSettings');

const NONE = 'No watches connected yet.';
const watch = { id: 'w1', deviceId: 'd1', deviceName: 'Pixel Watch' } as WatchDevice;
const settle = () => new Promise(resolve => setTimeout(resolve));

function show() {
  cursor = 0;
  const tree = WatchPairingSettings({ accountId: 'me', notify: () => undefined });
  const text: string[] = [];
  const presses: Record<string, () => void> = {};
  const read = (node: ReactNode): void => {
    if (typeof node === 'string') text.push(node.trim());
    else if (Array.isArray(node)) node.forEach(read);
    else if (node && typeof node === 'object' && 'props' in node) {
      const props = node.props as { children?: ReactNode; onClick?: () => void };
      if (typeof props.children === 'string' && props.onClick) presses[props.children] = props.onClick;
      read(props.children);
    }
  };
  read(tree);
  return { text, presses };
}

beforeEach(() => { states.length = 0; load = null; vi.resetAllMocks(); });

describe('connected watches in Settings', () => {
  it('says there are none only once that is known', async () => {
    api.watchDevices.mockResolvedValue([]);
    expect(show().text).not.toContain(NONE);
    load?.();
    await settle();
    expect(show().text).toContain(NONE);
  });

  it('drops a disconnected watch even when the list cannot be read again', async () => {
    api.watchDevices.mockResolvedValueOnce([watch]).mockRejectedValue(new Error('Offline'));
    show();
    load?.();
    await settle();
    const listed = show();
    expect(listed.text).toContain('Pixel Watch');

    api.revokeWatchDevice.mockResolvedValue(undefined);
    listed.presses.Disconnect();
    await settle();

    expect(api.revokeWatchDevice).toHaveBeenCalledWith('w1');
    expect(show().text).not.toContain('Pixel Watch');
  });
});
