import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'scripts/**'],
  },
  js.configs.recommended,
  {
    files: ['public/sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        self: 'readonly',
        caches: 'readonly',
        fetch: 'readonly',
        Request: 'readonly',
        Response: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [...tseslint.configs.recommended],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-control-regex': 'off',
      'prefer-const': 'error',

      // Complexity & structural budgets (enforced strictly on diffs via scripts/quality-gate.mjs)
      complexity: ['warn', { max: 25 }],
      'max-depth': ['warn', 4],
      'max-lines-per-function': [
        'warn',
        { max: 160, skipBlankLines: true, skipComments: true },
      ],
      'max-lines': [
        'warn',
        { max: 600, skipBlankLines: true, skipComments: true },
      ],
    },
  },
  // Architectural Layer 1: src/lib/** must never depend upward on services, store, or React components
  {
    files: ['src/lib/**/*.{ts,tsx}'],
    ignores: ['src/lib/__tests__/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/store/*', '**/services/*', '**/components/*'],
              message:
                'Layer violation: src/lib/ must remain pure domain/infrastructure and never import from store, services, or components.',
            },
          ],
        },
      ],
    },
  },
  // Architectural Layer 2: src/services/** must never depend upward on store or React components
  {
    files: ['src/services/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/store/*', '**/components/*'],
              message:
                'Layer violation: src/services/ must never import from store or UI components.',
            },
          ],
        },
      ],
    },
  },
  // Architectural Layer 3: src/store/** should orchestrate via services and never import UI components
  {
    files: ['src/store/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'warn',
        {
          patterns: [
            {
              group: ['**/components/*'],
              message:
                'Layer violation: src/store/ must not import React UI components. Move shared caches/helpers to src/lib/.',
            },
            {
              group: ['**/lib/google/sheetsClient', '**/lib/google/driveClient'],
              message:
                'Layer bypass: src/store/ should delegate Google Sheets/Drive I/O to src/services/ rather than calling low-level API clients directly.',
            },
          ],
        },
      ],
    },
  },
  // Architectural Layer 4: src/components/** must never mutate Sheets directly and should avoid direct auth/drive coupling
  {
    files: ['src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'warn',
        {
          patterns: [
            {
              group: ['**/lib/google/sheetsClient'],
              message:
                'Layer violation: UI components must never import sheetsClient directly; dispatch actions via useAppStore.',
            },
            {
              group: ['**/lib/google/auth', '**/lib/google/driveClient'],
              message:
                'Layer coupling: UI components should read session/sync state via useAppStore or pure URL helpers instead of importing Google auth/drive clients directly.',
            },
          ],
        },
      ],
    },
  },
  // Relax structural size/complexity budgets on unit & integration test suites
  {
    files: ['src/**/__tests__/**/*.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      complexity: 'off',
      'max-depth': 'off',
      'max-lines-per-function': 'off',
      'max-lines': 'off',
    },
  },
);
