#!/usr/bin/env node
/**
 * Deterministic Code Review Hard-Gate & Tech-Debt Ledger for order-management-system.
 *
 * Modes:
 *   node scripts/quality-gate.mjs --mode=review [--base=HEAD] [--skip-tests] [--allow-legacy-growth]
 *   node scripts/quality-gate.mjs --mode=debt
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  BUDGETS,
  ROOT,
  STATIC_DATA_SIZE_EXEMPT_FILES,
  checkI18nParity,
  countLines,
  countRestrictedGoogleImports,
  formatSpawnOutput,
  getChangedFilesInfo,
  getHeadFileContent,
  getLineBudget,
  isProdSourceFile,
  runBin,
  runEslintJson,
  runKnipJson,
  walkFiles,
} from './quality-gate-helpers.mjs';

const args = process.argv.slice(2);
const modeArg = args.find((a) => a.startsWith('--mode='));
const MODE = modeArg ? modeArg.split('=')[1] : 'review';
const baseArg = args.find((a) => a.startsWith('--base='));
const BASE_REF = baseArg ? baseArg.split('=')[1] : 'HEAD';
const SKIP_TESTS = args.includes('--skip-tests');
const ALLOW_LEGACY_GROWTH = args.includes('--allow-legacy-growth');

if (MODE !== 'review' && MODE !== 'debt') {
  console.error(`Unknown --mode="${MODE}". Expected --mode=review or --mode=debt.`);
  process.exit(1);
}

function checkTypeScriptConfigs(blocking) {
  process.stdout.write('1. [Gate] TypeScript strict check (tsc --noEmit + tsconfig.node.json)... ');
  const appTsc = runBin('node_modules/.bin/tsc', ['--noEmit']);
  const nodeTsc = runBin('node_modules/.bin/tsc', ['-p', 'tsconfig.node.json', '--noEmit']);
  const failures = [];
  if (appTsc.status !== 0 || appTsc.error) {
    failures.push(formatSpawnOutput(appTsc) || 'tsc --noEmit failed');
  }
  if (nodeTsc.status !== 0 || nodeTsc.error) {
    failures.push(formatSpawnOutput(nodeTsc) || 'tsc -p tsconfig.node.json --noEmit failed');
  }
  if (failures.length > 0) {
    console.log('FAIL');
    blocking.push(`TypeScript compilation failed:\n${failures.join('\n')}`);
  } else {
    console.log('PASS');
  }
}

function evaluateTouchedFileRatchet(relPath, isNewFile) {
  const absPath = path.join(ROOT, relPath);
  if (!fs.existsSync(absPath)) return { budgetIssue: null, layerIssue: null };

  const currentContent = fs.readFileSync(absPath, 'utf8');
  const currentLoc = countLines(currentContent);
  const budget = getLineBudget(relPath);
  const isStaticExempt = STATIC_DATA_SIZE_EXEMPT_FILES.has(relPath);

  if (isNewFile) {
    const budgetIssue =
      !isStaticExempt && currentLoc > budget
        ? `New file ${relPath} is ${currentLoc} lines (hard budget: <= ${budget} lines). Split into focused modules.`
        : null;
    const newLayerViolations = countRestrictedGoogleImports(currentContent, relPath);
    const layerIssue =
      newLayerViolations > 0
        ? `New file ${relPath} introduces ${newLayerViolations} cross-layer restricted import(s).`
        : null;
    return { budgetIssue, layerIssue };
  }

  const headContent = getHeadFileContent(BASE_REF, relPath);
  const headLoc = headContent !== null ? countLines(headContent) : 0;
  const netDelta = currentLoc - headLoc;

  let budgetIssue = null;
  if (!isStaticExempt && headLoc <= budget && currentLoc > budget) {
    budgetIssue = `${relPath} crossed size budget: ${headLoc} -> ${currentLoc} lines (budget: <= ${budget}).`;
  } else if (
    !isStaticExempt &&
    headLoc > budget &&
    netDelta > BUDGETS.legacyNetGrowthLimit &&
    !ALLOW_LEGACY_GROWTH
  ) {
    budgetIssue = `God-file growth regression on ${relPath}: ${headLoc} -> ${currentLoc} lines (+${netDelta} net lines; max allowed on oversized files is +${BUDGETS.legacyNetGrowthLimit}). Extract new logic into a dedicated module.`;
  }

  const headViolations = countRestrictedGoogleImports(headContent, relPath);
  const curViolations = countRestrictedGoogleImports(currentContent, relPath);
  const layerIssue =
    curViolations > headViolations
      ? `${relPath} increased cross-layer restricted imports (${headViolations} -> ${curViolations}).`
      : null;

  return { budgetIssue, layerIssue };
}

function checkSizeAndLayerRatchets(touchedProd, newFiles, gitError, blocking) {
  process.stdout.write('3. [Gate] File size budgets & architectural layer ratchet... ');
  if (gitError) {
    console.log('FAIL');
    blocking.push(`[Git Scope] ${gitError}`);
    return;
  }

  const budgetFailures = [];
  const layerFailures = [];
  for (const relPath of touchedProd) {
    const { budgetIssue, layerIssue } = evaluateTouchedFileRatchet(relPath, newFiles.has(relPath));
    if (budgetIssue) budgetFailures.push(budgetIssue);
    if (layerIssue) layerFailures.push(layerIssue);
  }

  if (budgetFailures.length > 0 || layerFailures.length > 0) {
    console.log('FAIL');
    for (const b of budgetFailures) blocking.push(`[Size Budget] ${b}`);
    for (const l of layerFailures) blocking.push(`[Layer Boundary] ${l}`);
  } else {
    console.log('PASS');
  }
}

const TRACKED_WARNING_RULES = new Set([
  'complexity',
  'max-depth',
  'max-lines-per-function',
  'max-lines',
  'react-hooks/exhaustive-deps',
]);

function checkEslintGate(touched, blocking, important) {
  process.stdout.write('4. [Gate] ESLint correctness, hooks & complexity scan... ');
  const eslintOut = runEslintJson();
  if (eslintOut.parseError) {
    console.log('FAIL');
    blocking.push(`[ESLint] ${eslintOut.parseError}`);
    return;
  }

  let touchedErrorCount = 0;
  let legacyErrorCount = 0;
  for (const fileEntry of eslintOut.files) {
    const rel = path.relative(ROOT, fileEntry.filePath).split(path.sep).join('/');
    const inScope = touched.size === 0 || touched.has(rel);
    for (const msg of fileEntry.messages) {
      if (msg.severity === 2) {
        if (inScope) {
          touchedErrorCount += 1;
          blocking.push(`[ESLint Error] ${rel}:${msg.line}:${msg.column} ${msg.message} (${msg.ruleId})`);
        } else {
          legacyErrorCount += 1;
          blocking.push(`[Repo ESLint Error] ${rel}:${msg.line}:${msg.column} ${msg.message} (${msg.ruleId})`);
        }
      } else if (msg.severity === 1 && inScope && TRACKED_WARNING_RULES.has(msg.ruleId)) {
        const prefix = touched.size === 0 ? '[ESLint Repo Warning]' : '[ESLint Touched Warning]';
        important.push(`${prefix} ${rel}:${msg.line} ${msg.message} (${msg.ruleId})`);
      }
    }
  }

  const totalErrors = touchedErrorCount + legacyErrorCount;
  console.log(totalErrors === 0 ? 'PASS (0 errors)' : `FAIL (${totalErrors} hard error(s))`);
}

function collectKnipIssues(data) {
  const findings = [];
  for (const f of data?.files ?? []) {
    findings.push(`[Knip Unused File] ${f} is never imported anywhere.`);
  }
  for (const item of data?.issues ?? []) {
    const rel = item.file;
    for (const dep of item.dependencies ?? []) {
      findings.push(`[Knip Unused Dependency] ${dep.name} in ${rel}`);
    }
    for (const devDep of item.devDependencies ?? []) {
      findings.push(`[Knip Unused devDependency] ${devDep.name} in ${rel}`);
    }
    for (const unl of item.unlisted ?? []) {
      findings.push(`[Knip Unlisted Dependency] ${unl.name ?? String(unl)} in ${rel}`);
    }
    for (const unr of item.unresolved ?? []) {
      findings.push(`[Knip Unresolved Import] ${unr.name ?? String(unr)} in ${rel}`);
    }
    for (const bin of item.binaries ?? []) {
      findings.push(`[Knip Unlisted Binary] ${bin.name ?? String(bin)} in ${rel}`);
    }
    for (const exp of item.exports ?? []) {
      findings.push(`[Knip Unused Export] ${rel}:${exp.line ?? '?'} export "${exp.name}"`);
    }
    for (const typ of item.types ?? []) {
      findings.push(`[Knip Unused Type] ${rel}:${typ.line ?? '?'} type "${typ.name}"`);
    }
    for (const dup of item.duplicates ?? []) {
      const names = Array.isArray(dup) ? dup.map((d) => d.name ?? String(d)).join('|') : String(dup);
      findings.push(`[Knip Duplicate Export] ${rel} (${names})`);
    }
  }
  return findings;
}

function checkKnipGate(blocking) {
  process.stdout.write('5. [Gate] Knip dead-code & orphan export check... ');
  const knipOut = runKnipJson();
  if (knipOut.parseError) {
    console.log('FAIL');
    blocking.push(`[Knip] ${knipOut.parseError}`);
    return;
  }

  const findings = collectKnipIssues(knipOut.data);
  if (findings.length > 0) {
    console.log(`FAIL (${findings.length} dead-code issue(s))`);
    for (const f of findings) blocking.push(f);
    return;
  }

  if (knipOut.exitCode !== 0) {
    const cliRes = runBin('node_modules/.bin/knip', []);
    console.log('FAIL (Knip configuration or hint error)');
    blocking.push(`[Knip] ${formatSpawnOutput(cliRes) || `Knip exited with status ${knipOut.exitCode}`}`);
    return;
  }

  console.log('PASS (0 dead files, exports, types, or unused deps)');
}

function printReviewSummary(blocking, important, hasDiffScope) {
  console.log('\n----------------------------------------------------------------------');
  if (blocking.length > 0) {
    console.log(`RESULT: FAILED — ${blocking.length} BLOCKING issue(s), ${important.length} IMPORTANT warning(s)\n`);
    console.log('BLOCKING ISSUES (must be resolved or split before merge/commit):');
    blocking.forEach((b, i) => console.log(`  ${i + 1}. ${b}`));
  } else {
    console.log(`RESULT: PASSED — 0 BLOCKING issues, ${important.length} IMPORTANT warning(s)`);
  }

  if (important.length > 0) {
    const label = hasDiffScope
      ? 'IMPORTANT WARNINGS IN TOUCHED FILES (review & simplify if practical):'
      : 'IMPORTANT REPO-WIDE WARNINGS (clean working tree vs base ref):';
    console.log(`\n${label}`);
    important.slice(0, 35).forEach((w, i) => console.log(`  ${i + 1}. ${w}`));
    if (important.length > 35) {
      console.log(`  ... and ${important.length - 35} more warning(s).`);
    }
  }
  console.log('----------------------------------------------------------------------');
}

async function runReviewGate() {
  console.log('======================================================================');
  console.log('  HARD CODE REVIEW GATE — order-management-system');
  console.log('======================================================================\n');

  const blocking = [];
  const important = [];
  const { touched, newFiles, gitError } = getChangedFilesInfo(BASE_REF);
  const touchedProd = Array.from(touched).filter(isProdSourceFile).sort();

  console.log(
    `Scope: ${touched.size} changed/untracked file(s) (${touchedProd.length} production src file(s)) vs ${BASE_REF}\n`,
  );

  checkTypeScriptConfigs(blocking);

  process.stdout.write('2. [Gate] Bilingual i18n key & {placeholder} parity... ');
  const i18nIssues = await checkI18nParity();
  if (i18nIssues.length > 0) {
    console.log('FAIL');
    for (const msg of i18nIssues) blocking.push(`[i18n] ${msg}`);
  } else {
    console.log('PASS');
  }

  checkSizeAndLayerRatchets(touchedProd, newFiles, gitError, blocking);
  checkEslintGate(touched, blocking, important);
  checkKnipGate(blocking);

  if (!SKIP_TESTS) {
    process.stdout.write('6. [Gate] Vitest unit & integration test suite... ');
    const testRes = runBin('node_modules/.bin/vitest', ['run']);
    if (testRes.status !== 0 || testRes.error) {
      console.log('FAIL');
      blocking.push(`Vitest suite failed:\n${formatSpawnOutput(testRes).slice(-2500)}`);
    } else {
      console.log('PASS');
    }
  } else {
    console.log('6. [Gate] Vitest skipped (--skip-tests)');
  }

  printReviewSummary(blocking, important, touched.size > 0);
  process.exit(blocking.length > 0 ? 1 : 0);
}

function collectEslintDebtMetrics(eslintFiles) {
  const complexityHotspots = [];
  const fnLengthHotspots = [];
  const depthHotspots = [];
  const layerViolations = [];

  for (const fileEntry of eslintFiles) {
    const rel = path.relative(ROOT, fileEntry.filePath).split(path.sep).join('/');
    for (const msg of fileEntry.messages) {
      if (msg.ruleId === 'complexity') {
        const numMatch = msg.message.match(/complexity of (\d+)/i);
        complexityHotspots.push({
          file: rel,
          line: msg.line,
          score: numMatch ? Number(numMatch[1]) : 0,
          message: msg.message,
        });
      } else if (msg.ruleId === 'max-lines-per-function') {
        const numMatch = msg.message.match(/too many lines \((\d+)\)/i);
        fnLengthHotspots.push({
          file: rel,
          line: msg.line,
          lines: numMatch ? Number(numMatch[1]) : 0,
          message: msg.message,
        });
      } else if (msg.ruleId === 'max-depth') {
        depthHotspots.push({ file: rel, line: msg.line, message: msg.message });
      } else if (msg.ruleId === 'no-restricted-imports') {
        layerViolations.push({ file: rel, line: msg.line, message: msg.message });
      }
    }
  }

  complexityHotspots.sort((a, b) => b.score - a.score);
  fnLengthHotspots.sort((a, b) => b.lines - a.lines);
  return { complexityHotspots, fnLengthHotspots, depthHotspots, layerViolations };
}

async function runDebtReport() {
  const eslintOut = runEslintJson();
  if (eslintOut.parseError) {
    console.error(`[debt:report] ESLint execution failed:\n${eslintOut.parseError}`);
    process.exit(1);
  }

  const knipOut = runKnipJson();
  if (knipOut.parseError) {
    console.error(`[debt:report] Knip execution failed:\n${knipOut.parseError}`);
    process.exit(1);
  }

  const allSrcFiles = walkFiles('src');
  const prodFiles = allSrcFiles.filter(isProdSourceFile);
  const testFiles = allSrcFiles.filter((f) => f.includes('/__tests__/') || /\.test\.(ts|tsx)$/.test(f));

  let totalProdLoc = 0;
  let totalTestLoc = 0;
  const oversized = [];

  for (const f of prodFiles) {
    const loc = countLines(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    totalProdLoc += loc;
    if (STATIC_DATA_SIZE_EXEMPT_FILES.has(f)) continue;
    const budget = getLineBudget(f);
    if (loc > budget) oversized.push({ file: f, loc, budget, excess: loc - budget });
  }
  for (const f of testFiles) {
    totalTestLoc += countLines(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  }
  oversized.sort((a, b) => b.excess - a.excess);

  const { complexityHotspots, fnLengthHotspots, depthHotspots, layerViolations } =
    collectEslintDebtMetrics(eslintOut.files);
  const knipIssues = collectKnipIssues(knipOut.data);

  console.log('# Global Tech Debt & Architecture Health Ledger\n');
  console.log(`- **Production Source**: ${prodFiles.length} files, ${totalProdLoc.toLocaleString()} LOC`);
  console.log(`- **Test Suite**: ${testFiles.length} files, ${totalTestLoc.toLocaleString()} LOC`);
  console.log(`- **Oversized Files (> budget)**: ${oversized.length}`);
  console.log(`- **High-Complexity Functions (complexity > 25)**: ${complexityHotspots.length}`);
  console.log(`- **Oversized Functions (> 160 lines)**: ${fnLengthHotspots.length}`);
  console.log(`- **Deep-Nesting Blocks (max-depth > 4)**: ${depthHotspots.length}`);
  console.log(`- **Cross-Layer Import Couplings**: ${layerViolations.length}`);
  console.log(`- **Knip Dead Code Issues**: ${knipIssues.length}\n`);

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
  if (complexityHotspots.length === 0) console.log('- None!');
  for (const h of complexityHotspots.slice(0, 15)) {
    console.log(`- \`${h.file}:${h.line}\` — ${h.message}`);
  }

  console.log('\n## 3. Top 15 Oversized Functions (> 160 Non-Blank Lines)\n');
  if (fnLengthHotspots.length === 0) console.log('- None!');
  for (const f of fnLengthHotspots.slice(0, 15)) {
    console.log(`- \`${f.file}:${f.line}\` — ${f.message}`);
  }

  console.log('\n## 4. Architectural Layer Boundary Violations\n');
  if (layerViolations.length === 0) console.log('- None!');
  for (const v of layerViolations) console.log(`- \`${v.file}:${v.line}\` — ${v.message}`);

  console.log('\n## 5. Dead Exports & Unused Symbols (Knip)\n');
  if (knipIssues.length === 0) {
    console.log('- Zero unused files or dead exports.');
  } else {
    for (const issue of knipIssues.slice(0, 30)) console.log(`- ${issue}`);
    if (knipIssues.length > 30) console.log(`- ... and ${knipIssues.length - 30} more issue(s)`);
  }
}

if (MODE === 'debt') {
  await runDebtReport();
} else {
  await runReviewGate();
}
