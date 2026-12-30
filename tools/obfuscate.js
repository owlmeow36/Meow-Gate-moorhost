'use strict';

/**
 * Build script: obfuscates the readable source into the deployable entry file.
 *
 *   npm run build            -> src/index.source.js  ==>  index.js
 *   npm run build -- --seed 1234   -> reproducible build
 *
 * The embedded base64 images are left untouched (reservedStrings) so the
 * bundle does not blow up in size / startup time; everything else (code,
 * identifiers, strings, embedded panel HTML/CSS/JS) is obfuscated.
 */

const fs = require('node:fs');
const path = require('node:path');
const JavaScriptObfuscator = require('javascript-obfuscator');

const root = path.resolve(__dirname, '..');
const sourceFile = path.join(root, 'src', 'index.source.js');
const outputFile = path.join(root, 'index.js');

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

const seedArg = argValue('--seed');
const seed = seedArg !== undefined ? Number(seedArg) : 0;

if (!fs.existsSync(sourceFile)) {
  console.error(`[build] Source not found: ${sourceFile}`);
  process.exit(1);
}

const source = fs.readFileSync(sourceFile, 'utf8');

const options = {
  target: 'node',
  compact: true,
  seed,

  // Identifier mangling
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,

  // Transformations that are safe for a long-running Node server
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  selfDefending: false,
  simplify: true,
  numbersToExpressions: false,
  splitStrings: false,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,

  // String hiding: all strings go through an encoded, shuffled, rotating array
  stringArray: true,
  stringArrayThreshold: 1,
  stringArrayEncoding: ['base64'],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayIndexShift: true,
  stringArrayWrappersCount: 3,
  stringArrayWrappersType: 'variable',
  stringArrayWrappersChainedCalls: true,
  stringArrayCallsTransform: true,
  stringArrayCallsTransformThreshold: 0.5,

  // Keep the embedded base64 images (long pure-base64 literals) as-is.
  reservedStrings: ['^[A-Za-z0-9+/]{2000,}={0,2}$'],

  sourceMap: false,
  log: false
};

const startedAt = Date.now();
console.log('[build] Obfuscating', path.relative(root, sourceFile), `(${(source.length / 1024).toFixed(0)} KB)...`);

const result = JavaScriptObfuscator.obfuscate(source, options);
const code = result.getObfuscatedCode();

fs.writeFileSync(outputFile, code, 'utf8');

console.log(
  '[build] Wrote',
  path.relative(root, outputFile),
  `(${(code.length / 1024).toFixed(0)} KB) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
);
