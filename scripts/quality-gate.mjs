#!/usr/bin/env node
/**
 * Deterministic Code Review Hard-Gate & Tech-Debt Ledger for order-management-system.
 *
 * Modes:
 *   node scripts/quality-gate.mjs --mode=review [--base=HEAD] [--skip-tests] [--allow-legacy-growth]
 *   node scripts/quality-gate.mjs --mode=debt
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const modeArg = args.find((a) => a.startsWith('--mode='));
const MODE = modeArg ? modeArg.split('=')[1] : 'review';
const baseArg = args.find((a) => a.startsWith('--base='));
const BASE_REF = baseArg ? baseArg.split('=')[1] : 'HEAD';
const SKIP_TESTS = args.includes('--skip-tests');
const ALLOW_LEGACY_GROWTH = args.includes('--allow-legacy-growth');

const BUDGETS = {
  tsMaxLines: 600,
  tsxMaxLines: 450,
  legacyNetGrowthLimit: 50,
};

/**
 * Explicit whitelist of static declarative dictionaries & demo seed fixtures exempted from
 * procedural logic-file LOC budgets:
 * - `src/i18n/en.ts` & `src/i18n/zh.ts`: bilingual translation tables enforced by 100% key/placeholder parity.
 * - `src/lib/demoData.ts`: static real-world fixture dataset used exclusively for deterministic test/demo seeding.
 */
const STATIC_DATA_SIZE_EXEMPT_FILES = new Set([
  'src/i18n/en.ts',
  'src/i18n/zh.ts',
  'src/lib/demoData.ts',
]);

function runBin(binRel, binArgs, opts = {}) {
  const fullBin = path.join(ROOT, binRel);
  const cmd = fs.existsSync(fullBin) ? fullBin : binRel;
  return spawnSync(cmd, binArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
}

function runGit(gitArgs) {
  return spawnSync('git', gitArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

function isProdSourceFile(relPath) {
  if (!relPath.startsWith('src/')) return false;
  if (!/\.(ts|tsx)$/.test(relPath)) return false;
  if (relPath.includes('/__tests__/') || /\.test\.(ts|tsx)$/.test(relPath)) return false;
  if (relPath.endsWith('.d.ts')) return false;
  return true;
}

function getLineBudget(relPath) {
  return relPath.endsWith('.tsx') ? BUDGETS.tsxMaxLines : BUDGETS.tsMaxLines;
}

function countLines(text) {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function walkFiles(dirRel, out = []) {
  const abs = path.join(ROOT, dirRel);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      walkFiles(rel, out);
    } else {
      out.push(rel);
    }
  }
  return out;
}

function getChangedFilesInfo(baseRef) {
  const statusRes = runGit(['status', '--porcelain']);
  const untracked = new Set();
  const touched = new Set();

  if (statusRes.status === 0) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const code = line.slice(0, 2);
      const rawPath = line.slice(3).trim();
      const relPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop().trim() : rawPath;
      touched.add(relPath);
      if (code === '??') {
        untracked.add(relPath);
      }
    }
  }

  const diffRes = runGit(['diff', '--name-status', baseRef]);
  const addedInGit = new Set();
  if (diffRes.status === 0) {
    for (const line of diffRes.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split('\t');
      const status = parts[0];
      const relPath = parts[parts.length - 1].trim();
      touched.add(relPath);
      if (status.startsWith('A')) {
        addedInGit.add(relPath);
      }
    }
  }

  return { touched, newFiles: new Set([...untracked, ...addedInGit]) };
}

function getHeadFileContent(baseRef, relPath) {
  const res = runGit(['show', `${baseRef}:${relPath}`]);
  return res.status === 0 ? res.stdout : null;
}

function countRestrictedGoogleImports(sourceText, relPath) {
  if (!sourceText) return 0;
  const lines = sourceText.split(/\r?\n/);
  let count = 0;
  for (const line of lines) {
    if (!/^\s*import\b/.test(line) && !/}\s*from\s*['"]/.test(line)) continue;
    // Ignore pure `import type` statements when counting runtime layer coupling
    if (/^\s*import\s+type\b/.test(line)) continue;
    if (relPath.startsWith('src/store/')) {
      if (/from\s+['"][^'"]*(components\/|lib\/google\/(sheetsClient|driveClient))['"]/.test(line)) {
        count += 1;
      }
    } else if (relPath.startsWith('src/components/')) {
      if (/from\s+['"][^'"]*lib\/google\/(sheetsClient|driveClient|auth)['"]/.test(line)) {
        count += 1;
      }
    } else if (relPath.startsWith('src/lib/') && !relPath.includes('/__tests__/')) {
      if (/from\s+['"][^'"]*(store\/|services\/|components\/)['"]/.test(line)) {
        count += 1;
      }
    } else if (relPath.startsWith('src/services/')) {
      if (/from\s+['"][^'"]*(store\/|components\/)['"]/.test(line)) {
        count += 1;
      }
    }
  }
  return count;
}

function extractPlaceholderTokens(str) {
  const tokens = new Set();
  const re = /\{([a-zA-Z0-9_]+)(?:\|[^{}]*)?\}/g;
  let match;
  while ((match = re.exec(str)) !== null) {
    tokens.add(match[1]);
  }
  return Array.from(tokens).sort();
}

function flattenDict(obj, prefix = '', out = new Map()) {
  if (typeof obj === 'string') {
    out.set(prefix, obj);
    return out;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => flattenDict(item, `${prefix}[${idx}]`, out));
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      flattenDict(v, prefix ? `${prefix}.${k}` : k, out);
    }
  }
  return out;
}

async function checkI18nParity() {
  const issues = [];
  try {
    const enUrl = pathToFileURL(path.join(ROOT, 'src/i18n/en.ts')).href;
    const zhUrl = pathToFileURL(path.join(ROOT, 'src/i18n/zh.ts')).href;
    const [{ en }, { zh }] = await Promise.all([import(enUrl), import(zhUrl)]);

    const enMap = flattenDict(en);
    const zhMap = flattenDict(zh);

    for (const [key, enVal] of enMap.entries()) {
      if (!zhMap.has(key)) {
        issues.push(`Missing key in zh.ts: ${key}`);
        continue;
      }
      const zhVal = zhMap.get(key);
      const enTokens = extractPlaceholderTokens(enVal);
      const zhTokens = extractPlaceholderTokens(zhVal);
      if (enTokens.join(',') !== zhTokens.join(',')) {
        issues.push(
          `Placeholder mismatch at "${key}": en={${enTokens.join(', ')}} vs zh={${zhTokens.join(', ')}}`,
        );
      }
      if (/\bkept\b/i.test(enVal)) {
        issues.push(`Forbidden word "kept" in en.ts at "${key}": "${enVal}"`);
      }
    }

    for (const key of zhMap.keys()) {
      if (!enMap.has(key)) {
        issues.push(`Extra key in zh.ts not present in en.ts: ${key}`);
      }
    }
  } catch (err) {
    issues.push(`Failed to evaluate i18n dictionaries: ${err instanceof Error ? err.message : String(err)}`);
  }
  return issues;
}

function runEslintJson() {
  const res = runBin('node_modules/.bin/eslint', ['.', '--format', 'json']);
  let parsed = [];
  try {
    parsed = JSON.parse(res.stdout || '[]');
  } catch {
    return {
      parseError: (res.stderr || res.stdout || 'ESLint failed to output JSON').trim(),
      files: [],
    };
  }
  return { parseError: null, files: parsed };
}

function runKnipJson() {
  const res = runBin('node_modules/.bin/knip', ['--reporter', 'json']);
  const raw = (res.stdout || '').trim();
  if (!raw) {
    return { parseError: res.status !== 0 ? (res.stderr || 'Knip failed').trim() : null, data: null };
  }
  try {
    return { parseError: null, data: JSON.parse(raw) };
  } catch {
    return { parseError: (res.stderr || raw).slice(0, 800), data: null };
  }
}

async function runReviewGate() {
  console.log('======================================================================');
  console.log('  HARD CODE REVIEW GATE — order-management-system');
  console.log('======================================================================\n');

  const blocking = [];
  const important = [];
  const { touched, newFiles } = getChangedFilesInfo(BASE_REF);
  const touchedProd = Array.from(touched).filter(isProdSourceFile).sort();

  console.log(
    `Scope: ${touched.size} changed/untracked file(s) (${touchedProd.length} production src file(s)) vs ${BASE_REF}\n`,
  );

  // 1. TypeScript Strict Check
  process.stdout.write('1. [Gate] TypeScript strict check (tsc --noEmit)... ');
  const tscRes = runBin('node_modules/.bin/tsc', ['--noEmit']);
  if (tscRes.status !== 0) {
    console.log('FAIL');
    blocking.push(`TypeScript compilation failed:\n${(tscRes.stdout + tscRes.stderr).trim()}`);
  } else {
    console.log('PASS');
  }

  // 2. i18n Key & Placeholder Parity
  process.stdout.write('2. [Gate] Bilingual i18n key & {placeholder} parity... ');
  const i18nIssues = await checkI18nParity();
  if (i18nIssues.length > 0) {
    console.log('FAIL');
    for (const msg of i18nIssues) blocking.push(`[i18n] ${msg}`);
  } else {
    console.log('PASS');
  }

  // 3. File Size Budgets & God-File Growth Ratchet + Cross-Layer Import Ratchet
  process.stdout.write('3. [Gate] File size budgets & architectural layer ratchet... ');
  const budgetFailures = [];
  const layerFailures = [];

  for (const relPath of touchedProd) {
    const absPath = path.join(ROOT, relPath);
    if (!fs.existsSync(absPath)) continue;
    const currentContent = fs.readFileSync(absPath, 'utf8');
    const currentLoc = countLines(currentContent);
    const budget = getLineBudget(relPath);
    const isStaticExempt = STATIC_DATA_SIZE_EXEMPT_FILES.has(relPath);

    if (newFiles.has(relPath)) {
      if (!isStaticExempt && currentLoc > budget) {
        budgetFailures.push(
          `New file ${relPath} is ${currentLoc} lines (hard budget: <= ${budget} lines). Split into focused modules.`,
        );
      }
      const newLayerViolations = countRestrictedGoogleImports(currentContent, relPath);
      if (newLayerViolations > 0) {
        layerFailures.push(
          `New file ${relPath} introduces ${newLayerViolations} cross-layer restricted import(s).`,
        );
      }
    } else {
      const headContent = getHeadFileContent(BASE_REF, relPath);
      const headLoc = headContent !== null ? countLines(headContent) : 0;
      const netDelta = currentLoc - headLoc;

      if (!isStaticExempt && headLoc <= budget && currentLoc > budget) {
        budgetFailures.push(
          `${relPath} crossed size budget: ${headLoc} -> ${currentLoc} lines (budget: <= ${budget}).`,
        );
      } else if (
        !isStaticExempt &&
        headLoc > budget &&
        netDelta > BUDGETS.legacyNetGrowthLimit &&
        !ALLOW_LEGACY_GROWTH
      ) {
        budgetFailures.push(
          `God-file growth regression on ${relPath}: ${headLoc} -> ${currentLoc} lines (+${netDelta} net lines; max allowed on oversized files is +${BUDGETS.legacyNetGrowthLimit}). Extract new logic into a dedicated module.`,
        );
      }

      const headViolations = countRestrictedGoogleImports(headContent, relPath);
      const curViolations = countRestrictedGoogleImports(currentContent, relPath);
      if (curViolations > headViolations) {
        layerFailures.push(
          `${relPath} increased cross-layer restricted imports (${headViolations} -> ${curViolations}).`,
        );
      }
    }
  }

  if (budgetFailures.length > 0 || layerFailures.length > 0) {
    console.log('FAIL');
    for (const b of budgetFailures) blocking.push(`[Size Budget] ${b}`);
    for (const l of layerFailures) blocking.push(`[Layer Boundary] ${l}`);
  } else {
    console.log('PASS');
  }

  // 4. ESLint Hard Rules & Complexity Audit
  process.stdout.write('4. [Gate] ESLint correctness, hooks & complexity scan... ');
  const eslintOut = runEslintJson();
  if (eslintOut.parseError) {
    console.log('FAIL');
    blocking.push(`[ESLint] ${eslintOut.parseError}`);
  } else {
    let touchedErrorCount = 0;
    let legacyErrorCount = 0;
    for (const fileEntry of eslintOut.files) {
      const rel = path.relative(ROOT, fileEntry.filePath).split(path.sep).join('/');
      const isTouched = touched.size === 0 || touched.has(rel);
      for (const msg of fileEntry.messages) {
        if (msg.severity === 2) {
          if (isTouched) {
            touchedErrorCount += 1;
            blocking.push(
              `[ESLint Error] ${rel}:${msg.line}:${msg.column} ${msg.message} (${msg.ruleId})`,
            );
          } else {
            legacyErrorCount += 1;
            important.push(
              `[Legacy ESLint Error] ${rel}:${msg.line}:${msg.column} ${msg.message} (${msg.ruleId})`,
            );
          }
        } else if (msg.severity === 1 && isTouched) {
          if (
            msg.ruleId === 'complexity' ||
            msg.ruleId === 'max-depth' ||
            msg.ruleId === 'max-lines-per-function' ||
            msg.ruleId === 'react-hooks/exhaustive-deps'
          ) {
            important.push(`[ESLint Touched Warning] ${rel}:${msg.line} ${msg.message} (${msg.ruleId})`);
          }
        }
      }
    }
    console.log(
      touchedErrorCount === 0
        ? `PASS (0 errors in touched files${legacyErrorCount > 0 ? `, ${legacyErrorCount} untouched legacy errors` : ''})`
        : `FAIL (${touchedErrorCount} hard error(s) in touched files)`,
    );
  }

  // 5. Knip Dead Code, Unused Files & Unused Dependencies
  process.stdout.write('5. [Gate] Knip dead-code & orphan export check... ');
  const knipOut = runKnipJson();
  if (knipOut.parseError) {
    console.log('WARN');
    important.push(`[Knip] ${knipOut.parseError}`);
  } else if (knipOut.data) {
    const unusedFiles = knipOut.data.files ?? [];
    const issues = knipOut.data.issues ?? [];
    let unusedDepsCount = 0;
    let newFileUnusedExports = 0;

    for (const f of unusedFiles) {
      blocking.push(`[Knip Unused File] ${f} is never imported anywhere.`);
    }
    for (const item of issues) {
      const rel = item.file;
      for (const dep of item.dependencies ?? []) {
        unusedDepsCount += 1;
        blocking.push(`[Knip Unused Dependency] ${dep.name} in ${rel}`);
      }
      for (const devDep of item.devDependencies ?? []) {
        unusedDepsCount += 1;
        blocking.push(`[Knip Unused devDependency] ${devDep.name} in ${rel}`);
      }
      for (const exp of item.exports ?? []) {
        if (newFiles.has(rel)) {
          newFileUnusedExports += 1;
          important.push(`[Knip Unused Export in New File] ${rel}:${exp.line ?? '?'} export "${exp.name}"`);
        } else if (touched.has(rel)) {
          important.push(`[Knip Unused Export in Touched File] ${rel}:${exp.line ?? '?'} export "${exp.name}"`);
        }
      }
    }

    if (unusedFiles.length > 0 || unusedDepsCount > 0) {
      console.log(`FAIL (${unusedFiles.length} unused files, ${unusedDepsCount} unused deps)`);
    } else {
      console.log(
        `PASS (0 unused files/deps${newFileUnusedExports > 0 ? `, ${newFileUnusedExports} unused export warnings` : ''})`,
      );
    }
  } else {
    console.log('PASS');
  }

  // 6. Vitest Unit & Integration Tests
  if (!SKIP_TESTS) {
    process.stdout.write('6. [Gate] Vitest unit & integration test suite... ');
    const testRes = runBin('node_modules/.bin/vitest', ['run']);
    if (testRes.status !== 0) {
      console.log('FAIL');
      blocking.push(`Vitest suite failed:\n${(testRes.stdout + testRes.stderr).slice(-2500)}`);
    } else {
      console.log('PASS');
    }
  } else {
    console.log('6. [Gate] Vitest skipped (--skip-tests)');
  }

  console.log('\n----------------------------------------------------------------------');
  if (blocking.length > 0) {
    console.log(`RESULT: FAILED — ${blocking.length} BLOCKING issue(s), ${important.length} IMPORTANT warning(s)\n`);
    console.log('BLOCKING ISSUES (must be resolved or split before merge/commit):');
    blocking.forEach((b, i) => console.log(`  ${i + 1}. ${b}`));
  } else {
    console.log(`RESULT: PASSED — 0 BLOCKING issues, ${important.length} IMPORTANT warning(s)`);
  }

  if (important.length > 0) {
    console.log('\nIMPORTANT WARNINGS IN TOUCHED FILES (review & simplify if practical):');
    important.slice(0, 35).forEach((w, i) => console.log(`  ${i + 1}. ${w}`));
    if (important.length > 35) {
      console.log(`  ... and ${important.length - 35} more warning(s).`);
    }
  }
  console.log('----------------------------------------------------------------------');

  process.exit(blocking.length > 0 ? 1 : 0);
}

async function runDebtReport() {
  const allSrcFiles = walkFiles('src');
  const prodFiles = allSrcFiles.filter(isProdSourceFile);
  const testFiles = allSrcFiles.filter((f) => f.includes('/__tests__/') || /\.test\.(ts|tsx)$/.test(f));

  let totalProdLoc = 0;
  let totalTestLoc = 0;
  const oversized = [];

  for (const f of prodFiles) {
    const content = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const loc = countLines(content);
    totalProdLoc += loc;
    if (STATIC_DATA_SIZE_EXEMPT_FILES.has(f)) continue;
    const budget = getLineBudget(f);
    if (loc > budget) {
      oversized.push({ file: f, loc, budget, excess: loc - budget });
    }
  }
  for (const f of testFiles) {
    totalTestLoc += countLines(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  }
  oversized.sort((a, b) => b.excess - a.excess);

  const eslintOut = runEslintJson();
  const complexityHotspots = [];
  const fnLengthHotspots = [];
  const layerViolations = [];

  for (const fileEntry of eslintOut.files) {
    const rel = path.relative(ROOT, fileEntry.filePath).split(path.sep).join('/');
    for (const msg of fileEntry.messages) {
      if (msg.ruleId === 'complexity') {
        const numMatch = msg.message.match(/complexity of (\d+)/i);
        const score = numMatch ? Number(numMatch[1]) : 0;
        complexityHotspots.push({ file: rel, line: msg.line, score, message: msg.message });
      } else if (msg.ruleId === 'max-lines-per-function') {
        const numMatch = msg.message.match(/too many lines \((\d+)\)/i);
        const lines = numMatch ? Number(numMatch[1]) : 0;
        fnLengthHotspots.push({ file: rel, line: msg.line, lines, message: msg.message });
      } else if (msg.ruleId === 'no-restricted-imports') {
        layerViolations.push({ file: rel, line: msg.line, message: msg.message });
      }
    }
  }
  complexityHotspots.sort((a, b) => b.score - a.score);
  fnLengthHotspots.sort((a, b) => b.lines - a.lines);

  const knipOut = runKnipJson();
  const unusedFiles = knipOut.data?.files ?? [];
  const unusedExports = [];
  const unusedTypes = [];
  for (const item of knipOut.data?.issues ?? []) {
    for (const exp of item.exports ?? []) {
      unusedExports.push(`${item.file}:${exp.line ?? '?'} (${exp.name})`);
    }
    for (const typ of item.types ?? []) {
      unusedTypes.push(`${item.file}:${typ.line ?? '?'} (${typ.name})`);
    }
  }

  console.log('# Global Tech Debt & Architecture Health Ledger\n');
  console.log(`- **Production Source**: ${prodFiles.length} files, ${totalProdLoc.toLocaleString()} LOC`);
  console.log(`- **Test Suite**: ${testFiles.length} files, ${totalTestLoc.toLocaleString()} LOC`);
  console.log(`- **Oversized Files (> budget)**: ${oversized.length}`);
  console.log(`- **High-Complexity Functions (complexity > 25)**: ${complexityHotspots.length}`);
  console.log(`- **Oversized Functions (> 160 lines)**: ${fnLengthHotspots.length}`);
  console.log(`- **Cross-Layer Import Couplings**: ${layerViolations.length}`);
  console.log(
    `- **Knip Dead Code**: ${unusedFiles.length} unused files, ${unusedExports.length} unused value exports, ${unusedTypes.length} unused exported types\n`,
  );

  console.log('## 1. Oversized "God Files" (Ranked by Excess LOC)\n');
  if (oversized.length === 0) {
    const exemptList = Array.from(STATIC_DATA_SIZE_EXEMPT_FILES)
      .map((f) => `\`${f}\``)
      .join(', ');
    console.log(`- None! (Static dictionary/seed files explicitly exempted: ${exemptList})`);
  } else {
    console.log('| File | Current LOC | Budget | Excess LOC | Share of Prod LOC |');
    console.log('| :--- | ---: | ---: | ---: | ---: |');
    for (const item of oversized) {
      const share = ((item.loc / Math.max(1, totalProdLoc)) * 100).toFixed(1);
      console.log(`| \`${item.file}\` | ${item.loc} | ${item.budget} | +${item.excess} | ${share}% |`);
    }
  }

  console.log('\n## 2. Top 15 Cyclomatic Complexity Hotspots\n');
  for (const h of complexityHotspots.slice(0, 15)) {
    console.log(`- \`${h.file}:${h.line}\` — ${h.message}`);
  }

  console.log('\n## 3. Top 15 Oversized Functions (> 160 Non-Blank Lines)\n');
  for (const f of fnLengthHotspots.slice(0, 15)) {
    console.log(`- \`${f.file}:${f.line}\` — ${f.message}`);
  }

  console.log('\n## 4. Architectural Layer Boundary Violations\n');
  if (layerViolations.length === 0) {
    console.log('- None!');
  } else {
    for (const v of layerViolations) {
      console.log(`- \`${v.file}:${v.line}\` — ${v.message}`);
    }
  }

  console.log('\n## 5. Dead Exports & Unused Symbols (Knip)\n');
  if (unusedFiles.length === 0 && unusedExports.length === 0 && unusedTypes.length === 0) {
    console.log('- Zero unused files or dead exports.');
  } else {
    for (const uf of unusedFiles) console.log(`- [Unused File] \`${uf}\``);
    for (const ue of unusedExports.slice(0, 25)) console.log(`- [Unused Export] \`${ue}\``);
    if (unusedExports.length > 25) {
      console.log(`- ... and ${unusedExports.length - 25} more unused value export(s)`);
    }
    for (const ut of unusedTypes.slice(0, 15)) console.log(`- [Unused Type] \`${ut}\``);
    if (unusedTypes.length > 15) {
      console.log(`- ... and ${unusedTypes.length - 15} more unused type export(s)`);
    }
  }
}

if (MODE === 'debt') {
  await runDebtReport();
} else {
  await runReviewGate();
}
