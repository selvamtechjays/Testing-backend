import { readFile } from 'node:fs/promises';
import type { GoldenCase } from './metrics.js';

/** The committed golden file. */
export const GOLDEN_FILE = new URL('./golden/quick-add.jsonl', import.meta.url);

/** Parses a JSONL golden file: one case per non-empty line. Shape is checked by `goldenSet.test.ts`. */
export function parseGolden(text: string): GoldenCase[] {
  return text
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as GoldenCase);
}

/** Reads and parses a golden file. */
export async function loadGolden(file: URL | string = GOLDEN_FILE): Promise<GoldenCase[]> {
  return parseGolden(await readFile(file, 'utf8'));
}
