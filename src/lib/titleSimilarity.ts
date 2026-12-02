/** A candidate must score at least this to count as similar (DEC-330). */
export const SIMILARITY_MIN_SCORE = 0.5;
/** At most this many candidates are returned. */
export const SIMILARITY_MAX_RESULTS = 5;
const MIN_TOKEN_LENGTH = 3;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'about',
  'your',
  'our',
  'have',
  'has',
  'are',
  'was',
  'but',
  'not',
  'you',
  'all',
  'any',
  'can',
  'get',
  'out',
  'its',
]);

export interface TitleRow {
  id: string;
  title: string;
}

export interface ScoredTitle extends TitleRow {
  score: number;
}

/** Lower-case word tokens with stop words and tokens under 3 characters dropped (DEC-330). */
export function titleTokens(title: string): Set<string> {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => word.length >= MIN_TOKEN_LENGTH && !STOP_WORDS.has(word)));
}

/** Token Jaccard score in [0, 1]; two titles with no usable tokens score 0. */
export function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/** Up to 5 rows scoring at least 0.5 against the query, highest first, ties by input order (DEC-330). */
export function rankSimilarTitles(query: string, rows: TitleRow[]): ScoredTitle[] {
  const queryTokens = titleTokens(query);
  return rows
    .map((row, index) => ({ ...row, score: jaccard(queryTokens, titleTokens(row.title)), index }))
    .filter((row) => row.score >= SIMILARITY_MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, SIMILARITY_MAX_RESULTS)
    .map(({ id, title, score }) => ({ id, title, score }));
}
