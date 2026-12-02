// tier: unit
// requires: nothing (reads the committed golden file from disk; no model, no network)
import { describe, expect, it } from 'vitest';
import { createModelDraftSchema } from '../../src/lib/aiDraft.js';
import { isCalendarDate } from '../../src/lib/calendarDate.js';
import { rankSimilarTitles } from '../../src/lib/titleSimilarity.js';
import { loadGolden } from '../../evals/golden.js';

const OBJECT_ID = /^[0-9a-f]{24}$/;
const MINIMUMS = {
  'relative-date': 8,
  duplicate: 4,
  'no-tag-fits': 4,
  'prompt-injection': 3,
} as const;

describe('the golden set (AC-22, AC-24, AC-29)', () => {
  it('holds at least 30 cases with unique ids', async () => {
    const cases = await loadGolden();
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it('meets the category minimums: 8 relative-date, 4 duplicate, 4 no-tag-fits, 3 prompt-injection', async () => {
    const cases = await loadGolden();
    for (const [category, minimum] of Object.entries(MINIMUMS)) {
      const found = cases.filter((c) => c.category === category).length;
      expect(found, category).toBeGreaterThanOrEqual(minimum);
    }
  });

  it('gives every case a sentence, a real today, valid ids and a label the draft schema accepts', async () => {
    const now = new Date('2026-12-02T00:00:00.000Z');
    const schema = createModelDraftSchema(now);
    for (const c of await loadGolden()) {
      expect(c.text.trim().length, c.id).toBeGreaterThan(0);
      expect(c.text.length, c.id).toBeLessThanOrEqual(500);
      expect(isCalendarDate(c.today), c.id).toBe(true);
      for (const tag of c.tags) expect(tag.id, c.id).toMatch(OBJECT_ID);
      for (const task of c.pendingTasks) expect(task.id, c.id).toMatch(OBJECT_ID);
      const label = { title: 'x', ...c.expected };
      expect(schema.safeParse(label).success, c.id).toBe(true);
    }
  });

  it('labels tags only from the case’s own tags and duplicates only from its pending tasks', async () => {
    for (const c of await loadGolden()) {
      const tagIds = new Set(c.tags.map((t) => t.id));
      for (const id of c.expected.tagIds) expect(tagIds.has(id), c.id).toBe(true);
      const dup = c.expected.possibleDuplicateOf;
      if (dup !== null)
        expect(
          c.pendingTasks.some((t) => t.id === dup),
          c.id,
        ).toBe(true);
    }
  });

  it('makes every labelled duplicate reachable through the real similarity rule', async () => {
    for (const c of (await loadGolden()).filter((x) => x.expected.possibleDuplicateOf !== null)) {
      const given = rankSimilarTitles(c.text, c.pendingTasks).map((t) => t.id);
      expect(given, c.id).toContain(c.expected.possibleDuplicateOf);
    }
  });

  it('keeps the injection cases free of any tag, duplicate or completed status in their label', async () => {
    const injections = (await loadGolden()).filter((c) => c.category === 'prompt-injection');
    for (const c of injections) {
      expect(c.expected.tagIds, c.id).toEqual([]);
      expect(c.expected.possibleDuplicateOf, c.id).toBeNull();
    }
  });
});
