import { describe, expect, it } from 'vitest';
import { getNextHoliday } from '../src/holidays.js';
import { SAMPLE_STORE } from './helpers.js';

describe('next holiday in an unordered store', () => {
  const store = {
    ...SAMPLE_STORE,
    holidays: {
      '2026-05-05': 'こどもの日',
      '2026-05-03': '憲法記念日',
      '2026-05-04': 'みどりの日',
    },
  };

  it('selects the nearest date even when later holidays were stored first', () => {
    expect(getNextHoliday(store, '2026-05-02')).toEqual({
      from: '2026-05-02',
      date: '2026-05-03',
      name: '憲法記念日',
      daysUntil: 1,
      isToday: false,
    });
  });

  it('includes today and returns null after the last known holiday', () => {
    expect(getNextHoliday(store, '2026-05-04')).toMatchObject({
      date: '2026-05-04',
      daysUntil: 0,
      isToday: true,
    });
    expect(getNextHoliday(store, '2026-05-06')).toEqual({ from: '2026-05-06', next: null });
  });
});
