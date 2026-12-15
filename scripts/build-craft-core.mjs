// Generates main/src/copilot/craft/craft-engine.generated.cjs from the Craft tab's engine
// (renderer/src/web/craft/craft-engine.ts), so the Copilot (main process, CommonJS) runs the very same rules.
// The TypeScript file is the only source: this script strips the types and nothing else.
//
//   node scripts/build-craft-core.mjs           writes the file (no change when it is already current)
//   node scripts/build-craft-core.mjs --check   exits 1 when the generated file is missing or older than the source
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
export const SOURCE = path.join(root, 'renderer', 'src', 'web', 'craft', 'craft-engine.ts');
export const OUTPUT = path.join(
  root,
  'main',
  'src',
  'copilot',
  'craft',
  'craft-engine.generated.cjs',
);
const REL = 'renderer/src/web/craft/craft-engine.ts';

// Line endings differ between checkouts (autocrlf): the hash is of the text with LF.
export const sourceText = () => fs.readFileSync(SOURCE, 'utf8').replace(/\r\n/g, '\n');
export const sourceHash = (text = sourceText()) =>
  crypto.createHash('sha256').update(text).digest('hex');
export const generatedHash = () => {
  try {
    return (
      /^\/\/ source-sha256: ([0-9a-f]{64})$/m.exec(fs.readFileSync(OUTPUT, 'utf8'))?.[1] ?? null
    );
  } catch {
    return null;
  }
};

export function render() {
  const ts = require('typescript');
  const text = sourceText();
  const out = ts.transpileModule(text, {
    fileName: 'craft-engine.ts',
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      removeComments: false,
      newLine: ts.NewLineKind.LineFeed,
    },
  }).outputText;
  return `// GENERATED FILE, do not edit: change ${REL} and run \`npm run craft:core\`.\n// source: ${REL}\n// source-sha256: ${sourceHash(text)}\n${out}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const current = generatedHash() === sourceHash();
  if (process.argv.includes('--check')) {
    if (!current) {
      console.error(
        `craft-engine.generated.cjs está desatualizado em relação a ${REL}: rode \`npm run craft:core\`.`,
      );
      process.exit(1);
    }
    console.log('ok (núcleo de craft do Copiloto em dia com o motor da aba Craft)');
  } else if (current) {
    console.log('núcleo de craft já estava em dia');
  } else {
    fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
    fs.writeFileSync(OUTPUT, render());
    console.log(`gerado ${path.relative(root, OUTPUT)}`);
  }
}
