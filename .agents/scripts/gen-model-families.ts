/**
 * Regenerate KNOWN_MODEL_FAMILIES in modelFamilies.ts from model-bank cards.
 * Usage (repo root): bun .agents/scripts/gen-model-families.ts
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.resolve('packages/model-bank/src/aiModels');
const target = path.resolve('src/features/AdminConsole/ModelService/modelFamilies.ts');

const counts = new Map<string, number>();
for (const f of readdirSync(dir, { encoding: 'utf8', recursive: true }).filter(
  (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
)) {
  const mod = await import(path.join(dir, f));
  for (const m of mod.default || []) {
    if (!m?.family) continue;
    counts.set(m.family, (counts.get(m.family) || 0) + 1);
  }
}

const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
const body = sorted.map((name) => `  '${name}',`).join('\n');
const header = readFileSync(target, 'utf8').split('// prettier-ignore')[0];
writeFileSync(
  target,
  `${header}// prettier-ignore
export const KNOWN_MODEL_FAMILIES = [
${body}
] as const;
`,
);
console.log(`${sorted.length} families -> ${target}`);
