import { describe, expect, it } from 'vitest';
import { previewRules, startTask } from './actions';

// Reachable by any POST, so the length caps can't rely on the text boxes.
describe('text length', () => {
  it('refuses rules longer than 2,000 characters', async () => {
    await expect(previewRules('a'.repeat(2001))).rejects.toThrow('2,000 characters');
  });

  it('refuses a task longer than 500 characters', async () => {
    await expect(startTask('a'.repeat(501))).rejects.toThrow('500 characters');
  });
});
