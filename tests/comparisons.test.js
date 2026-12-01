import { describe, expect, it } from 'vitest';
import { listEntries } from '../src/entries.js';

const base = { source: '', meaning_zh: '', scene_zh: '', example: '', known: 0 };
const first = { ...base, id: 1, expression: 'So Far', expression_key: 'so far', original_sentence: 'So far, so good.' };
const second = { ...base, id: 2, expression: 'to date', expression_key: 'to date', original_sentence: 'Our best result to date.', known: 1 };

function list(rows) {
  const db = { prepare: () => ({ all: async () => ({ results: rows }) }) };
  return listEntries(db, new URLSearchParams({ q: 'so far', known: 'false' }));
}

describe('notebook comparisons', () => {
  it('includes the original sentence of a peer outside the current filters', async () => {
    const { entries, count } = await list([first, second]);
    expect(count).toBe(1);
    expect(entries[0].comparisons[0].members).toMatchObject([
      { expression: first.expression, original_sentence: first.original_sentence },
      { expression: second.expression, original_sentence: second.original_sentence },
    ]);
  });

  it('omits the group when only one member has a recorded sentence', async () => {
    const { entries } = await list([first, { ...second, original_sentence: ' ' }]);
    expect(entries[0].comparisons).toBeUndefined();
  });
});
