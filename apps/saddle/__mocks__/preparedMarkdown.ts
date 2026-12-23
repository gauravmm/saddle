import fixtures from '../../../rust/crates/saddle-ssh/test-fixtures/prepared-markdown.json';

// These are legacy behavior fixtures, verified by the real Rust owner. Jest
// tests exercise UI effects/bridge wiring; native tests exercise transformations.
function fixture(group: string, input: string): unknown {
  const result = (fixtures as Record<string, Record<string, unknown>>)[group]?.[input];
  if (result === undefined) throw new Error(`Missing native Markdown fixture (${group}): ${input}`);
  return result;
}
export function markdownImageTargets(input: string): string { return JSON.stringify(fixture('images', input)); }
export function rewriteMarkdownImageTargets(input: string, uris: string): string {
  const replacements = JSON.parse(uris) as Record<string, string>;
  const targets = fixture('images', input) as { target: string; start: number; end: number }[];
  for (const image of [...targets].sort((a, b) => b.start - a.start)) {
    const uri = replacements[image.target];
    if (uri) input = input.slice(0, image.start) + uri + input.slice(image.end);
  }
  return input;
}
