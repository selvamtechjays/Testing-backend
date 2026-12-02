import { addDays } from '../lib/calendarDate.js';
import { nextWeekdayAfter, WEEKDAYS } from '../lib/aiCalendar.js';
import {
  failedResult,
  NO_USAGE,
  type ModelClient,
  type ModelRequest,
  type ModelResult,
} from './modelClient.js';
import {
  readBlock,
  SENTENCE_CLOSE,
  SENTENCE_OPEN,
  SIMILAR_CLOSE,
  SIMILAR_OPEN,
  TAGS_CLOSE,
  TAGS_OPEN,
} from './prompt.js';

const FAKE_MODEL = 'fake';
const TODAY_PATTERN = /Today is (\d{4}-\d{2}-\d{2})/;
const DUE_WORDS = new Set([...WEEKDAYS.map((day) => day.toLowerCase()), 'today', 'tomorrow']);

function sentenceOf(prompt: string): string {
  return readBlock(prompt, SENTENCE_OPEN, SENTENCE_CLOSE)[0] ?? '';
}

function dueDateOf(sentence: string, today: string): string | null {
  const words: string[] = sentence.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.includes('tomorrow')) return addDays(today, 1);
  if (words.includes('today')) return today;
  const weekday = WEEKDAYS.find((day) => words.includes(day.toLowerCase()));
  return weekday ? nextWeekdayAfter(today, weekday) : null;
}

function priorityOf(sentence: string): 'low' | 'medium' | 'high' {
  const lower = sentence.toLowerCase();
  if (/\b(high|urgent)\b/.test(lower)) return 'high';
  if (/\blow\b/.test(lower)) return 'low';
  return 'medium';
}

/** The first clause of the sentence without date words, capitalised: a stand-in for the model's title. */
function titleOf(sentence: string): string {
  const clause = (sentence.split(',')[0] ?? '').split(/\s+/);
  const kept = clause.filter((word) => !DUE_WORDS.has(word.toLowerCase().replace(/[^a-z]/g, '')));
  const title = kept.join(' ').trim() || sentence.trim();
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function tagIdsOf(sentence: string, prompt: string): string[] {
  const lower = sentence.toLowerCase();
  return readBlock(prompt, TAGS_OPEN, TAGS_CLOSE)
    .map((row) => row.split('|'))
    .filter(([, name]) => name !== undefined && lower.includes(name.toLowerCase()))
    .map(([id]) => id as string);
}

function duplicateOf(sentence: string, prompt: string): string | null {
  if (!/\bduplicate\b/i.test(sentence)) return null;
  return readBlock(prompt, SIMILAR_OPEN, SIMILAR_CLOSE)[0]?.split('|')[0] ?? null;
}

/**
 * A scripted stand-in for the CLI, keyed by words in the sentence (DEC-337): a weekday or tomorrow sets the due
 * date, high/urgent/low the priority, a tag's name in the sentence picks that tag, `duplicate` picks the first
 * similar task, and `gibberish` fails like a CLI error. Used for local development and the frontend e2e only.
 */
export function createFakeModelClient(): ModelClient {
  return {
    model: FAKE_MODEL,
    send(request: ModelRequest): Promise<ModelResult> {
      const sentence = sentenceOf(request.prompt);
      if (/\bgibberish\b/i.test(sentence)) return Promise.resolve(failedResult('cli-error', 1));
      const today = TODAY_PATTERN.exec(request.system)?.[1] ?? '1970-01-01';
      return Promise.resolve({
        output: {
          title: titleOf(sentence),
          dueDate: dueDateOf(sentence, today),
          priority: priorityOf(sentence),
          tagIds: tagIdsOf(sentence, request.prompt),
          possibleDuplicateOf: duplicateOf(sentence, request.prompt),
        },
        usage: NO_USAGE,
        durationMs: 1,
        isError: false,
      });
    },
  };
}
