import { describe, it, expect } from 'vitest';
import { compareText } from '../src/rte/ai/writing-actions.js';

describe('text comparison', () => {
  it.each([['Hello world', 'Hello beautiful world'], ['Remove this word', 'Remove word'], ['', 'New'], ['Old', ''], ['Same', 'Same'], ['<script>example</script>', 'safe text'], ['a '.repeat(600), 'b '.repeat(600)]])('reconstructs original and draft without losing text', (before, after) => {
    const result = compareText(before, after);
    expect(result.filter(p => p.kind !== 'added').map(p => p.text).join('')).toBe(before);
    expect(result.filter(p => p.kind !== 'removed').map(p => p.text).join('')).toBe(after);
  });
  it('keeps unchanged words and highlights the insertion', () => {
    const result = compareText('Hello world', 'Hello beautiful world');
    expect(result.filter(p => p.kind === 'added').map(p => p.text).join('')).toBe('beautiful ');
    expect(result.filter(p => p.kind === 'removed')).toEqual([]);
  });
});
