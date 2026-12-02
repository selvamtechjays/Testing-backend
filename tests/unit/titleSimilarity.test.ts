// tier: unit
// requires: nothing
import { describe, expect, it } from 'vitest';
import { jaccard, rankSimilarTitles, titleTokens } from '../../src/lib/titleSimilarity.js';

describe('titleTokens (DEC-330)', () => {
  it('lower-cases, splits on punctuation and drops stop words and tokens under 3 characters', () => {
    expect([...titleTokens('Pay the RENT, at home!')]).toEqual(['pay', 'rent', 'home']);
    expect(titleTokens('to do it').size).toBe(0);
  });
});

describe('jaccard', () => {
  it('is shared tokens over all distinct tokens, and 0 when either side is empty', () => {
    expect(jaccard(new Set(['pay', 'rent']), new Set(['pay', 'rent', 'home']))).toBeCloseTo(2 / 3);
    expect(jaccard(new Set(), new Set(['pay']))).toBe(0);
    expect(jaccard(new Set(['a1b']), new Set(['a1b']))).toBe(1);
  });
});

describe('rankSimilarTitles (DEC-330, AC-6)', () => {
  const rows = [
    { id: 'a', title: 'Buy milk' },
    { id: 'b', title: 'Pay rent home' },
    { id: 'c', title: 'Pay rent' },
    { id: 'd', title: 'Pay' },
  ];

  it('returns rows scoring at least 0.5, highest first', () => {
    const ranked = rankSimilarTitles('pay rent', rows);
    expect(ranked.map((r) => r.id)).toEqual(['c', 'b', 'd']);
    expect(ranked[0]?.score).toBe(1);
  });

  it('keeps input order on equal scores and returns nothing when none reach 0.5', () => {
    const twins = [
      { id: 'x', title: 'Call dentist' },
      { id: 'y', title: 'Call dentist' },
    ];
    expect(rankSimilarTitles('call dentist', twins).map((r) => r.id)).toEqual(['x', 'y']);
    expect(rankSimilarTitles('water plants', rows)).toEqual([]);
  });

  it('returns at most 5', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: String(i), title: 'Pay rent' }));
    expect(rankSimilarTitles('pay rent', many)).toHaveLength(5);
  });
});
