import { createInterface } from 'node:readline/promises';
import { loadConfig } from '../src/config/env.js';
import { connectToMongo, disconnectFromMongo } from '../src/db/mongo.js';
import { AiDraft } from '../src/models/AiDraft.js';
import { AiFeedback } from '../src/models/AiFeedback.js';
import {
  buildCandidate,
  feedbackUpdateFor,
  formatCandidateLine,
  parseChoice,
} from './candidate.js';

const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

/**
 * Lists `bad`, unreviewed feedback one row at a time, prints a candidate golden line for each and asks the
 * maintainer to confirm it as added, reject it or skip it (DEC-324). It never writes to the repository: the
 * maintainer pastes the printed line into the golden file by hand. Only the feedback row's flags change.
 */
async function main(): Promise<number> {
  await connectToMongo(loadConfig().mongodbUri);
  const rows = await AiFeedback.find({ verdict: 'bad', reviewed: false })
    .sort({ createdAt: 1 })
    .lean();
  say(`${rows.length} bad, unreviewed feedback row(s).`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (const row of rows) {
      const draft = await AiDraft.findById(row.draftId).lean();
      if (!draft) {
        say(`Draft ${row.draftId.toString()} no longer exists; skipping.`);
        continue;
      }
      say(`\nSentence: ${draft.inputText}\nToday: ${draft.today}`);
      say(
        `Draft: ${JSON.stringify({ title: draft.title, dueDate: draft.dueDate, priority: draft.priority })}`,
      );
      say(`Correction: ${JSON.stringify(row.correct ?? {})}`);
      say(
        `Candidate (complete tags and pendingTasks by hand):\n${formatCandidateLine(buildCandidate(draft, row.correct))}`,
      );
      const choice = parseChoice(await prompt.question('[c]onfirm added / [r]eject / [s]kip? '));
      const update = feedbackUpdateFor(choice);
      if (update) await AiFeedback.updateOne({ _id: row._id }, { $set: update });
    }
  } finally {
    prompt.close();
    await disconnectFromMongo();
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`Promote failed: ${error instanceof Error ? error.name : 'error'}\n`);
    process.exit(1);
  },
);
