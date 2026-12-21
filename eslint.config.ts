import js from '@eslint/js';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const typescriptFiles = ['**/*.{ts,tsx}'];

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/.vite/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/.nx/**',
      '**/.react-router/**',
      '**/*.config.js',
      '**/*.config.ts',
      'apps/platform-admin/public/web-streams-polyfill.js',
      'apps/merchant-dashboard/public/web-streams-polyfill.js',
    ],
  },
  {
    ...js.configs.recommended,
    files: ['**/*.{js,cjs,mjs}'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        require: 'readonly',
        module: 'readonly',
        __dirname: 'readonly',
      },
    },
  },
  {
    // Static browser bootstrap scripts served from each app's public/ dir.
    files: ['apps/*/public/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    // Node tooling scripts use the full node global surface (URL, fetch, …).
    files: ['tooling/**/*.mjs'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    // Browser-smoke tooling: runs on Node but page.evaluate callbacks execute
    // DOM globals inside the browser.
    files: ['tooling/verify-storefront-browser.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
  {
    files: typescriptFiles,
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['warn', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
    },
  },
  {
    ...jsdoc.configs['flat/recommended-typescript'],
    files: typescriptFiles,
    rules: {
      ...jsdoc.configs['flat/recommended-typescript'].rules,
      'jsdoc/check-indentation': 'warn',
      'jsdoc/tag-lines': ['warn', 'any', { startLines: 1 }],
      'jsdoc/require-description': 'warn',
      'jsdoc/require-description-complete-sentence': 'warn',
      'jsdoc/require-hyphen-before-param-description': ['warn', 'always'],
      'jsdoc/require-jsdoc': [
        'warn',
        {
          publicOnly: true,
          require: {
            ArrowFunctionExpression: true,
            ClassDeclaration: true,
            FunctionDeclaration: true,
            FunctionExpression: true,
            MethodDefinition: true,
          },
        },
      ],
      'jsdoc/require-throws': 'warn',
    },
  },
  {
    files: ['packages/contracts/src/**/*.ts', 'packages/core/src/**/*.ts', 'domains/**/*.ts'],
    rules: {
      'jsdoc/require-example': 'warn',
    },
  },
);
