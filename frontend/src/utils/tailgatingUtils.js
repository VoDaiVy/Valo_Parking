import { normalizeLicensePlate } from './licensePlate';

export const isValidVnPlateStrict = (plate = '') => {
  const clean = normalizeLicensePlate(plate);
  return (
    /^\d{2}[A-Z]\d{4,5}$/.test(clean) ||
    /^\d{2}[A-Z]{2}\d{4,5}$/.test(clean) ||
    /^\d{2}[A-Z]\d\d{4,5}$/.test(clean) ||
    /^\d{2}[A-Z]\d{5,6}$/.test(clean)
  );
};

/**
 * Compute Levenshtein edit distance between two normalized license plates.
 * Requires >= 2 differing characters to avoid false tailgating alerts from 1-char OCR blur.
 */
export const plateEditDistance = (a = '', b = '') => {
  const s1 = normalizeLicensePlate(a);
  const s2 = normalizeLicensePlate(b);
  if (!s1 || !s2) return 99;
  const m = s1.length;
  const n = s2.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
};

export const isDistinctTailgatingPlate = (currentPlate, candidatePlate) => {
  const curr = normalizeLicensePlate(currentPlate);
  const cand = normalizeLicensePlate(candidatePlate);
  if (!curr || !cand || !isValidVnPlateStrict(cand)) return false;
  if (curr === cand) return false;
  return plateEditDistance(curr, cand) >= 2;
};
