import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**', 'coverage/**', '.data/**'] },
  js.configs.recommended,
  {
    rules: {
      // Express identifies error handlers by arity; `_next` must stay declared.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    // Backend, tooling and tests run in Node.
    files: ['src/**/*.js', 'tests/**/*.{js,mjs}', '*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, fetch: 'readonly' },
    },
  },
  {
    // Jest tests.
    files: ['tests/unit/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.jest, fetch: 'readonly' },
    },
  },
  {
    // Frontend is plain browser JavaScript (ES modules).
    files: ['public/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser },
    },
  },
  {
    // The service worker runs in the ServiceWorkerGlobalScope.
    files: ['public/sw.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.serviceworker },
    },
  },
];
