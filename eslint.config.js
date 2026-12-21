import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**'],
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
    files: ['scripts/**/*.mjs', 'vite.config.ts', '*.config.js'],
    extends: [...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
    },
    rules: {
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
      'prefer-const': 'error',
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
  // Architectural Layer 0: src/types/** & src/i18n/** must never depend upward on lib, services, store, or components
  {
    files: ['src/types/**/*.{ts,tsx}', 'src/i18n/**/*.{ts,tsx}'],
    ignores: ['src/i18n/__tests__/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/lib/*',
                '**/lib/**',
                '**/services/*',
                '**/services/**',
                '**/store/*',
                '**/store/**',
                '**/components/*',
                '**/components/**',
              ],
              message:
                'Layer violation: src/types/ and src/i18n/ are foundational contracts/dictionaries and must never import from upper layers.',
            },
          ],
        },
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
              group: [
                '**/store/*',
                '**/store/**',
                '**/services/*',
                '**/services/**',
                '**/components/*',
                '**/components/**',
              ],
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
              group: ['**/store/*', '**/store/**', '**/components/*', '**/components/**'],
              message:
                'Layer violation: src/services/ must never import from store or UI components.',
            },
          ],
        },
      ],
    },
  },
  // Architectural Layer 3: src/store/** must orchestrate via services and never import UI components or low-level Sheets/Drive clients
  {
    files: ['src/store/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/components/*', '**/components/**'],
              message:
                'Layer violation: src/store/ must not import React UI components. Move shared caches/helpers to src/lib/.',
            },
            {
              group: [
                '**/lib/google/sheetsClient',
                '**/lib/google/sheets/*',
                '**/lib/google/driveClient',
                '**/lib/google/drive/*',
              ],
              message:
                'Layer bypass: src/store/ must delegate Google Sheets/Drive I/O to src/services/ rather than calling low-level API clients directly.',
            },
          ],
        },
      ],
    },
  },
  // Architectural Layer 4: UI components & top-level shell must delegate through useAppStore / pure lib helpers
  {
    files: ['src/components/**/*.{ts,tsx}', 'src/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/lib/google/sheetsClient', '**/lib/google/sheets/*'],
              message:
                'Layer violation: UI components must never import sheetsClient directly; dispatch actions via useAppStore.',
            },
            {
              group: [
                '**/lib/google/auth',
                '**/lib/google/authSessionStore',
                '**/lib/google/driveClient',
                '**/lib/google/drive/*',
                '**/lib/google/picker',
              ],
              message:
                'Layer violation: UI components must read session/sync state and trigger pickers via useAppStore instead of importing Google auth/drive/picker adapters directly.',
            },
            {
              group: ['**/services/*', '**/services/**'],
              allowTypeImports: true,
              message:
                'Layer violation: UI components must orchestrate remote service calls via useAppStore (type-only imports are allowed).',
            },
          ],
        },
      ],
    },
  },
  // Static bilingual dictionaries and declarative seed fixture data are exempt from logic-file line limits
  {
    files: ['src/i18n/en.ts', 'src/i18n/zh.ts', 'src/lib/demoData.ts'],
    rules: {
      'max-lines': 'off',
      'max-lines-per-function': 'off',
    },
  },
  // Relax structural size/complexity budgets on unit & integration test suites
  {
    files: ['src/**/__tests__/**/*.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    rules: {
      complexity: 'off',
      'max-depth': 'off',
      'max-lines-per-function': 'off',
      'max-lines': 'off',
    },
  },
);
