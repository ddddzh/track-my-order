import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT = path.resolve(__dirname, '..');

export const BUDGETS = {
  tsMaxLines: 600,
  tsxMaxLines: 450,
  legacyNetGrowthLimit: 50,
};

/**
 * Static declarative dictionaries & seed fixtures exempted from procedural logic-file LOC budgets:
 * - `src/i18n/en.ts` & `src/i18n/zh.ts`: bilingual translation tables enforced by 100% key/placeholder parity.
 * - `src/lib/demoData.ts`: static real-world fixture dataset used exclusively for deterministic test/demo seeding.
 */
export const STATIC_DATA_SIZE_EXEMPT_FILES = new Set([
  'src/i18n/en.ts',
  'src/i18n/zh.ts',
  'src/lib/demoData.ts',
]);

export function formatSpawnOutput(res) {
  const combined = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
  const errLine = res.error ? `Spawn error: ${res.error.message}` : '';
  return [combined, errLine].filter(Boolean).join('\n');
}

export function runBin(binRel, binArgs, opts = {}) {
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

export function isProdSourceFile(relPath) {
  if (!relPath.startsWith('src/')) return false;
  if (!/\.(ts|tsx)$/.test(relPath)) return false;
  if (relPath.includes('/__tests__/') || /\.test\.(ts|tsx)$/.test(relPath)) return false;
  if (relPath.endsWith('.d.ts')) return false;
  return true;
}

export function getLineBudget(relPath) {
  return relPath.endsWith('.tsx') ? BUDGETS.tsxMaxLines : BUDGETS.tsMaxLines;
}

export function countLines(text) {
  if (!text) return 0;
  const normalized = text.replace(/\r\n/g, '\n');
  const withoutTrailing = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return withoutTrailing.split('\n').length;
}

export function walkFiles(dirRel, out = []) {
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

export function getChangedFilesInfo(baseRef) {
  const untracked = new Set();
  const touched = new Set();
  const addedInGit = new Set();
  const gitErrors = [];

  const statusRes = runGit(['status', '--porcelain']);
  if (statusRes.status !== 0 || statusRes.error) {
    gitErrors.push(`git status failed: ${formatSpawnOutput(statusRes) || `exit ${statusRes.status}`}`);
  } else {
    for (const line of (statusRes.stdout ?? '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const code = line.slice(0, 2);
      const rawPath = line.slice(3).trim();
      const relPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop().trim() : rawPath;
      touched.add(relPath);
      if (code === '??') untracked.add(relPath);
    }
  }

  const diffRes = runGit(['diff', '--name-status', baseRef]);
  if (diffRes.status !== 0 || diffRes.error) {
    gitErrors.push(
      `git diff --name-status ${baseRef} failed: ${formatSpawnOutput(diffRes) || `exit ${diffRes.status}`}`,
    );
  } else {
    for (const line of (diffRes.stdout ?? '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split('\t');
      const status = parts[0];
      const relPath = parts[parts.length - 1].trim();
      touched.add(relPath);
      if (status.startsWith('A')) addedInGit.add(relPath);
    }
  }

  return {
    touched,
    newFiles: new Set([...untracked, ...addedInGit]),
    gitError: gitErrors.length > 0 ? gitErrors.join(' | ') : null,
  };
}

export function getHeadFileContent(baseRef, relPath) {
  const res = runGit(['show', `${baseRef}:${relPath}`]);
  return res.status === 0 && !res.error ? (res.stdout ?? null) : null;
}

function stripCommentsForImportScan(sourceText) {
  return sourceText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function isRestrictedRuntimeSpecifier(specifier, relPath) {
  if (
    (relPath.startsWith('src/types/') || relPath.startsWith('src/i18n/')) &&
    !relPath.includes('/__tests__/')
  ) {
    return /(^|\/)(lib|services|store|components)(\/|$)/.test(specifier);
  }
  if (relPath.startsWith('src/lib/') && !relPath.includes('/__tests__/')) {
    return /(^|\/)(services|store|components)(\/|$)/.test(specifier);
  }
  if (relPath.startsWith('src/services/')) {
    return /(^|\/)(store|components)(\/|$)/.test(specifier);
  }
  if (relPath.startsWith('src/store/')) {
    return (
      /(^|\/)components(\/|$)/.test(specifier) ||
      /lib\/google\/(sheetsClient|sheets\/|driveClient|drive\/)/.test(specifier)
    );
  }
  if (relPath.startsWith('src/components/') || /^src\/[^/]+\.(ts|tsx)$/.test(relPath)) {
    return /lib\/google\/(sheetsClient|sheets\/|driveClient|drive\/|auth|authSessionStore)(\/|$)/.test(
      specifier,
    );
  }
  return false;
}

export function countRestrictedGoogleImports(sourceText, relPath) {
  if (!sourceText) return 0;
  const cleaned = stripCommentsForImportScan(sourceText);
  const importRe = /\bimport\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"]/g;
  let count = 0;
  let match;
  while ((match = importRe.exec(cleaned)) !== null) {
    const clause = match[1].trim();
    const specifier = match[2].trim();
    if (/^type\b/.test(clause)) continue;
    if (isRestrictedRuntimeSpecifier(specifier, relPath)) {
      count += 1;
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

export async function checkI18nParity() {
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

export function runEslintJson() {
  const res = runBin('node_modules/.bin/eslint', ['.', '--format', 'json']);
  if (res.error) {
    return { parseError: formatSpawnOutput(res), files: [] };
  }
  const raw = (res.stdout ?? '').trim();
  if (!raw) {
    return {
      parseError: formatSpawnOutput(res) || `ESLint produced empty JSON output (exit ${res.status})`,
      files: [],
    };
  }
  try {
    return { parseError: null, files: JSON.parse(raw) };
  } catch {
    return {
      parseError: (formatSpawnOutput(res) || 'ESLint failed to output valid JSON').slice(0, 1000),
      files: [],
    };
  }
}

export function runKnipJson() {
  const res = runBin('node_modules/.bin/knip', ['--reporter', 'json']);
  if (res.error) {
    return { parseError: formatSpawnOutput(res), exitCode: res.status ?? 1, data: null };
  }
  const raw = (res.stdout ?? '').trim();
  if (!raw) {
    return {
      parseError: res.status !== 0 ? formatSpawnOutput(res) || `Knip failed (exit ${res.status})` : null,
      exitCode: res.status ?? 0,
      data: null,
    };
  }
  try {
    return { parseError: null, exitCode: res.status ?? 0, data: JSON.parse(raw) };
  } catch {
    return {
      parseError: formatSpawnOutput(res).slice(0, 1000) || 'Knip failed to output valid JSON',
      exitCode: res.status ?? 1,
      data: null,
    };
  }
}
