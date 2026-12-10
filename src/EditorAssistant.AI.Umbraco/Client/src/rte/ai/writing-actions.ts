export const writingActions = [
  { id: 'spelling', label: 'Fix spelling', prompt: 'Correct spelling, grammar and punctuation in the source content. Keep its meaning and structure.' },
  { id: 'clarity', label: 'Improve clarity', prompt: 'Rewrite the source content for clarity and readability, preserving its meaning and key details.' },
  { id: 'shorten', label: 'Shorten', prompt: 'Shorten the source content by removing repetition and unnecessary words. Preserve key details and qualifications.' },
  { id: 'expand', label: 'Expand', prompt: 'Expand the source content with clearer explanations using only supplied facts. Do not invent details.' },
  { id: 'tone', label: 'Change tone', prompt: 'Rewrite the source content in the requested tone while preserving its meaning.' },
  { id: 'seo', label: 'SEO suggestions', prompt: 'Suggest one page title and one meta description based only on the source content. Return two paragraphs labelled Title and Meta description. Aim for a title under 60 characters and a description under 160 characters. Return suggestions only, not a rewritten page.' },
  { id: 'accessibility', label: 'Improve accessibility', prompt: 'Improve the source content accessibility: use clear descriptive link text, logical heading levels starting at h2, and readable sentences. Preserve existing URLs and meaning. Return the revised content only.' },
] as const;

export function compareText(before: string, after: string): { text: string; kind: 'same' | 'removed' | 'added' }[] {
  const a = before.split(/(\s+)/).filter(Boolean), b = after.split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > 250000) return [{ text: before, kind: 'removed' }, { text: after, kind: 'added' }];
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    lengths[i][j] = a[i] === b[j] ? 1 + lengths[i + 1][j + 1] : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
  const result: { text: string; kind: 'same' | 'removed' | 'added' }[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { result.push({ text: a[i++], kind: 'same' }); j++; }
    else if (i < a.length && (j === b.length || lengths[i + 1][j] >= lengths[i][j + 1])) result.push({ text: a[i++], kind: 'removed' });
    else result.push({ text: b[j++], kind: 'added' });
  }
  return result;
}
