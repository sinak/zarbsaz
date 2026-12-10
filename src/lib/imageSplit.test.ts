import { describe, expect, it } from 'vitest';
import {
  countStaffRowPeaks,
  findWhiteValleyY,
  fixInvertedCaretPolarityInMeasures,
  mergeStripOcrResults,
  smoothProfile,
} from './imageSplit';

describe('imageSplit horizontal ink projection', () => {
  it('detects 9 staff rows and places cut lines inside white valleys between rows', () => {
    const h = 1000;
    const profile = new Array<number>(h).fill(2); // bright white background
    // Place 9 dark staff rows evenly from y=120 to y=920 (each 24px tall)
    const rowCenters = Array.from({ length: 9 }, (_, i) => 120 + i * 95);
    for (const cy of rowCenters) {
      for (let y = cy - 12; y <= cy + 12; y += 1) {
        profile[y] = 120;
      }
    }

    const smoothed = smoothProfile(profile, 3);
    expect(countStaffRowPeaks(smoothed)).toBe(9);

    const cut1 = findWhiteValleyY(smoothed, 0.38, 0.075);
    const cut2 = findWhiteValleyY(smoothed, 0.67, 0.075);

    // Neither cut should land inside a dark staff band
    expect(smoothed[cut1]).toBeLessThan(10);
    expect(smoothed[cut2]).toBeLessThan(10);
    expect(cut2).toBeGreaterThan(cut1 + 150);
  });

  it('merges measures and barsPerLine across 3 horizontal strips while keeping Strip 1 header metadata', () => {
    const merged = mergeStripOcrResults([
      {
        title: 'آموزش تنبک',
        subtitle: '۵۲',
        timeSignature: { numerator: 2, denominator: 4 },
        tempo: 64,
        barsPerLine: [2, 2, 2],
        measures: [{ notes: [{ stroke: 'tom', duration: 'thirtysecond' }] }],
      },
      {
        title: 'Ignored Strip 2 Title',
        barsPerLine: [2, 2, 2],
        measures: [{ notes: [{ stroke: 'bak_r', duration: 'thirtysecond' }] }],
      },
      {
        title: 'Ignored Strip 3 Title',
        barsPerLine: [2, 2, 2],
        measures: [{ notes: [{ stroke: 'pelang_l', duration: 'thirtysecond' }] }],
      },
    ]);

    expect(merged.title).toBe('آموزش تنبک');
    expect(merged.subtitle).toBe('۵۲');
    expect(merged.barsPerLine).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2]);
    expect((merged.measures as unknown[]).length).toBe(3);
  });

  it('auto-corrects inverted ^/v polarity on rapid 32nd-note bars without touching normal bars', () => {
    const invertedBar9 = {
      notes: [
        'bak_l', 'pelang_r', 'bak_l', 'pelang_r', 'pelang_l', 'pelang_r', 'tom', 'pelang_r',
        'bak_l', 'pelang_r', 'bak_l', 'pelang_r', 'pelang_l', 'pelang_r', 'tom', 'pelang_r',
      ].map((stroke) => ({ stroke, duration: 'thirtysecond' })),
    };
    const normalBar1 = {
      notes: [
        'bak_r', 'pelang_l', 'pelang_r', 'pelang_l', 'tom', 'pelang_l', 'pelang_r', 'pelang_l',
        'bak_r', 'pelang_l', 'tom', 'pelang_l', 'bak_r', 'pelang_l', 'pelang_r', 'pelang_l',
      ].map((stroke) => ({ stroke, duration: 'thirtysecond' })),
    };

    const fixed = fixInvertedCaretPolarityInMeasures([normalBar1, invertedBar9]) as Array<{
      notes: Array<{ stroke: string }>;
    }>;

    // Normal Bar 1 stays untouched
    expect(fixed[0].notes.map((n) => n.stroke)).toEqual(normalBar1.notes.map((n) => n.stroke));
    // Inverted Bar 9 flips bak_l <-> bak_r and pelang_l <-> pelang_r while keeping tom intact
    expect(fixed[1].notes.map((n) => n.stroke)).toEqual([
      'bak_r', 'pelang_l', 'bak_r', 'pelang_l', 'pelang_r', 'pelang_l', 'tom', 'pelang_l',
      'bak_r', 'pelang_l', 'bak_r', 'pelang_l', 'pelang_r', 'pelang_l', 'tom', 'pelang_l',
    ]);
  });

  it('fixes mid-bar half-flipped 32nd-note groups (e.g. first 8 notes inverted, last 8 normal)', () => {
    const halfFlippedBar11 = {
      notes: [
        'tom', 'pelang_r', 'pelang_l', 'pelang_r', 'bak_l', 'pelang_r', 'pelang_l', 'pelang_r',
        'tom', 'pelang_l', 'pelang_r', 'pelang_l', 'bak_r', 'pelang_l', 'pelang_r', 'pelang_l',
      ].map((stroke) => ({ stroke, duration: 'thirtysecond' })),
    };

    const fixed = fixInvertedCaretPolarityInMeasures([halfFlippedBar11]) as Array<{
      notes: Array<{ stroke: string }>;
    }>;

    expect(fixed[0].notes.map((n) => n.stroke)).toEqual([
      'tom', 'pelang_l', 'pelang_r', 'pelang_l', 'bak_r', 'pelang_l', 'pelang_r', 'pelang_l',
      'tom', 'pelang_l', 'pelang_r', 'pelang_l', 'bak_r', 'pelang_l', 'pelang_r', 'pelang_l',
    ]);
  });
});
