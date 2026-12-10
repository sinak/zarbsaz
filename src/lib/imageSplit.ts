/**
 * Horizontal ink-projection page splitter for dense multi-row Tonbak sheet music.
 * Finds clean white-margin valleys between staff rows so tall dense pages (5+ rows)
 * can be OCR'd as 3 parallel zoomed-in strips without ever slicing through a staff line.
 */

/** Smooth a 1D darkness profile with a symmetric moving average. */
export function smoothProfile(profile: number[], radius = 3): number[] {
  const n = profile.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let count = 0;
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n - 1, i + radius);
    for (let j = lo; j <= hi; j += 1) {
      sum += profile[j];
      count += 1;
    }
    out[i] = count > 0 ? sum / count : 0;
  }
  return out;
}

/** Count distinct dark horizontal bands (staff rows) in a smoothed darkness profile. */
export function countStaffRowPeaks(smoothed: number[]): number {
  const n = smoothed.length;
  if (n < 40) return 0;

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < n; i += 1) {
    if (smoothed[i] < minVal) minVal = smoothed[i];
    if (smoothed[i] > maxVal) maxVal = smoothed[i];
  }
  const range = maxVal - minVal;
  if (range < 8) return 0;

  const threshold = minVal + range * 0.35;
  const minGap = Math.max(12, Math.round(n * 0.04));
  let peaks = 0;
  let inPeak = false;
  let lastPeakEnd = -minGap;

  for (let i = Math.round(n * 0.08); i < Math.round(n * 0.96); i += 1) {
    if (smoothed[i] >= threshold) {
      if (!inPeak && i - lastPeakEnd >= minGap) {
        peaks += 1;
        inPeak = true;
      }
    } else if (inPeak) {
      inPeak = false;
      lastPeakEnd = i;
    }
  }
  return peaks;
}

/**
 * Find the brightest white valley (minimum darkness) near `targetFraction` of page height.
 */
export function findWhiteValleyY(
  smoothed: number[],
  targetFraction: number,
  windowFraction = 0.075
): number {
  const h = smoothed.length;
  const lo = Math.max(1, Math.floor(h * (targetFraction - windowFraction)));
  const hi = Math.min(h - 2, Math.ceil(h * (targetFraction + windowFraction)));
  let bestY = Math.round(h * targetFraction);
  let bestVal = Infinity;
  for (let y = lo; y <= hi; y += 1) {
    if (smoothed[y] < bestVal) {
      bestVal = smoothed[y];
      bestY = y;
    }
  }
  return bestY;
}

/**
 * Downscale a page image to high-res (`maxDim = 2200`, JPEG 0.92) and, if it is a tall
 * dense multi-row page (5+ staff rows), split it into 3 clean horizontal strips at the
 * white margins between staff rows.
 */
export async function prepareOcrStrips(
  dataUrl: string,
  maxDim = 2200
): Promise<{ fullImage: string; strips: string[] }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * ratio);
      const h = Math.round(img.height * ratio);

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ fullImage: dataUrl, strips: [dataUrl] });
        return;
      }

      ctx.drawImage(img, 0, 0, w, h);
      const fullImage = canvas.toDataURL('image/jpeg', 0.92);

      // Only split tall portrait pages
      if (h / w < 1.1 || h < 800) {
        resolve({ fullImage, strips: [fullImage] });
        return;
      }

      // Compute horizontal ink-darkness profile across middle 72% (avoids binder rings & edge shadows)
      const x0 = Math.floor(w * 0.15);
      const x1 = Math.floor(w * 0.87);
      const imgData = ctx.getImageData(x0, 0, x1 - x0, h).data;
      const sampleW = x1 - x0;
      const profile = new Array<number>(h);

      for (let y = 0; y < h; y += 1) {
        let darkSum = 0;
        let samples = 0;
        const rowOffset = y * sampleW * 4;
        for (let x = 0; x < sampleW; x += 2) {
          const idx = rowOffset + x * 4;
          const lum = 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
          darkSum += 255 - lum;
          samples += 1;
        }
        profile[y] = samples > 0 ? darkSum / samples : 0;
      }

      const smoothed = smoothProfile(profile, 3);
      const staffRows = countStaffRowPeaks(smoothed);

      if (staffRows < 5) {
        resolve({ fullImage, strips: [fullImage] });
        return;
      }

      const cut1 = findWhiteValleyY(smoothed, 0.38, 0.075);
      const cut2 = findWhiteValleyY(smoothed, 0.67, 0.075);

      if (cut2 <= cut1 + 120) {
        resolve({ fullImage, strips: [fullImage] });
        return;
      }

      const bounds: Array<[number, number]> = [
        [0, cut1],
        [cut1, cut2],
        [cut2, h],
      ];

      const strips = bounds.map(([yStart, yEnd]) => {
        const sc = document.createElement('canvas');
        sc.width = w;
        sc.height = yEnd - yStart;
        const sctx = sc.getContext('2d');
        if (!sctx) return fullImage;
        sctx.drawImage(canvas, 0, yStart, w, yEnd - yStart, 0, 0, w, yEnd - yStart);
        return sc.toDataURL('image/jpeg', 0.92);
      });

      resolve({ fullImage, strips });
    };
    img.onerror = () => resolve({ fullImage: dataUrl, strips: [dataUrl] });
    img.src = dataUrl;
  });
}

const FLIP_STROKE: Record<string, string> = {
  bak_r: 'bak_l',
  bak_l: 'bak_r',
  pelang_r: 'pelang_l',
  pelang_l: 'pelang_r',
};

/**
 * Vision models occasionally invert `^` (right-hand) and `v` (left-hand) polarity on
 * dense 32nd-note bars — sometimes across a whole strip, and sometimes only for one
 * 4-note or 8-note beamed sub-group within a bar.
 *
 * In Bahman Rajabi 32nd-note exercises, Right hand (tom / bak_r / pelang_r) and
 * Left hand (bak_l / pelang_l) strictly alternate on every 32nd note, and `tom` (؟)
 * is unambiguously Right hand. When a bar is a rapid 32nd-note passage whose `tom`
 * strokes consistently land on one parity (even or odd 0-based index), we normalize
 * any stray `^` <-> `v` flips on individual slots to match that bar's R-L-R-L parity.
 */
export function fixInvertedCaretPolarityInMeasures(measures: unknown[]): unknown[] {
  return measures.map((mRaw) => {
    if (!mRaw || typeof mRaw !== 'object') return mRaw;
    const m = mRaw as Record<string, unknown>;
    if (m.isRepeatPrevious || !Array.isArray(m.notes)) return mRaw;
    const notes = m.notes as Array<Record<string, unknown>>;
    if (notes.length < 8) return mRaw;

    const thirtySecondCount = notes.filter((n) => n?.duration === 'thirtysecond').length;
    if (thirtySecondCount >= notes.length * 0.75) {
      let evenToms = 0;
      let oddToms = 0;
      for (let i = 0; i < notes.length; i += 1) {
        if (notes[i]?.stroke === 'tom') {
          if (i % 2 === 0) evenToms += 1;
          else oddToms += 1;
        }
      }

      // Default right-hand parity is 0 (even 0-based slots: 1st, 3rd, 5th... note) unless
      // all `tom`s sit strictly on odd slots.
      if (evenToms === 0 || oddToms === 0) {
        const rightParity = oddToms > 0 && evenToms === 0 ? 1 : 0;
        return {
          ...m,
          notes: notes.map((n, idx) => {
            const s = String(n?.stroke || '');
            const expectRight = idx % 2 === rightParity;
            if (expectRight && (s === 'bak_l' || s === 'pelang_l')) {
              return { ...n, stroke: FLIP_STROKE[s] };
            }
            if (!expectRight && (s === 'bak_r' || s === 'pelang_r')) {
              return { ...n, stroke: FLIP_STROKE[s] };
            }
            return n;
          }),
        };
      }
    }

    // Fallback bar-wide check for rapid 16th-note alternating bars
    const rapidCount = notes.filter(
      (n) => n?.duration === 'thirtysecond' || n?.duration === 'sixteenth'
    ).length;
    if (rapidCount < notes.length * 0.75) return mRaw;

    let tomFollowedByRight = 0;
    let tomFollowedByLeft = 0;
    let evenLeft = 0;
    let evenRight = 0;
    let oddRight = 0;
    let oddLeft = 0;

    for (let i = 0; i < notes.length; i += 1) {
      const s = String(notes[i]?.stroke || '');
      const isR = s === 'bak_r' || s === 'pelang_r';
      const isL = s === 'bak_l' || s === 'pelang_l';
      if (i % 2 === 0) {
        if (isR) evenRight += 1;
        else if (isL) evenLeft += 1;
      } else {
        if (isR) oddRight += 1;
        else if (isL) oddLeft += 1;
      }
      if (s === 'tom' && i + 1 < notes.length) {
        const nextS = String(notes[i + 1]?.stroke || '');
        if (nextS === 'bak_r' || nextS === 'pelang_r') tomFollowedByRight += 1;
        else if (nextS === 'bak_l' || nextS === 'pelang_l') tomFollowedByLeft += 1;
      }
    }

    const tomSignalInverted =
      tomFollowedByRight >= 2 && tomFollowedByRight > tomFollowedByLeft * 2;
    const paritySignalInverted =
      oddRight >= 6 && oddRight > oddLeft * 2 && evenLeft >= 2 && evenLeft > evenRight;

    if (!tomSignalInverted && !paritySignalInverted) return mRaw;

    return {
      ...m,
      notes: notes.map((n) => {
        const s = String(n?.stroke || '');
        const flipped = FLIP_STROKE[s];
        return flipped ? { ...n, stroke: flipped } : n;
      }),
    };
  });
}

/** Merge parsed JSON responses from multiple horizontal strips of the same page. */
export function mergeStripOcrResults(parts: Array<Record<string, unknown>>): Record<string, unknown> {
  if (parts.length === 0) return {};
  if (parts.length === 1) {
    const only = parts[0];
    return Array.isArray(only.measures)
      ? { ...only, measures: fixInvertedCaretPolarityInMeasures(only.measures) }
      : only;
  }

  const first = parts[0];
  const measures: unknown[] = [];
  const barsPerLine: number[] = [];

  for (const part of parts) {
    if (Array.isArray(part.measures)) {
      measures.push(...fixInvertedCaretPolarityInMeasures(part.measures));
    }
    if (Array.isArray(part.barsPerLine)) {
      for (const n of part.barsPerLine) {
        if (typeof n === 'number' && n >= 1 && n <= 12) {
          barsPerLine.push(Math.round(n));
        }
      }
    }
  }

  return {
    ...first,
    measures,
    barsPerLine: barsPerLine.length > 0 ? barsPerLine : first.barsPerLine,
  };
}
