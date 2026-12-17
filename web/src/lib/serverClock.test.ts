import { afterEach, describe, expect, it } from 'vitest';
import { noteServerTime, resetServerClock, toDeviceTime, toServerTime } from './serverClock';

afterEach(resetServerClock);

describe('serverClock', () => {
  it('changes nothing until the server has answered', () => {
    noteServerTime(null, 0, 10);
    noteServerTime('yesterday', 0, 10);
    expect(toServerTime(5_000)).toBe(5_000);
  });

  it('measures a device clock running behind, leaving out the time the server worked', () => {
    // The device is 1,200 ms behind; 40 ms each way and 300 ms of work on the server.
    noteServerTime('11240 11540', 10_000, 10_380);
    expect(toServerTime(20_000)).toBe(21_200);
    expect(toDeviceTime(21_200)).toBe(20_000);
  });

  it('keeps the quickest answer and ignores slow ones', () => {
    noteServerTime('11010 11010', 10_000, 10_020);
    noteServerTime('13000 13000', 12_000, 12_500);
    expect(toServerTime(0)).toBe(1_000);
    noteServerTime('99999 99999', 13_000, 16_000);
    expect(toServerTime(0)).toBe(1_000);
  });

  it('measures again once the device clock was changed or the measurement is old', () => {
    noteServerTime('11010 11010', 10_000, 10_020);
    noteServerTime('15050 15050', 20_000, 20_100);
    expect(toServerTime(0)).toBe(-5_000);
    noteServerTime('700000 700000', 704_900, 705_100);
    expect(toServerTime(0)).toBe(-5_000);
  });
});
