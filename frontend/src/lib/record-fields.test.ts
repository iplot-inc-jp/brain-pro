import { describe, expect, it } from 'vitest';
import { shortDate } from './record-fields';

describe('shortDate', () => {
  it('日付だけの値は、その日のまま', () => {
    expect(shortDate('2026-04-20')).toBe('2026/4/20');
    expect(shortDate('2026-04-20T00:00:00.000Z')).toBe('2026/4/20');
  });
  it('時刻のある値は、手元の時計での日付にする（朝9時前の会議が前日にならない）', () => {
    expect(shortDate(new Date(2026, 11, 22, 0, 0).toISOString())).toBe('2026/12/22');
    expect(shortDate(new Date(2026, 11, 22, 23, 30).toISOString())).toBe('2026/12/22');
  });
  it('未設定と読めない値は空', () => {
    expect([shortDate(null), shortDate(undefined), shortDate('未定')]).toEqual(['', '', '']);
  });
});
