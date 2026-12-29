import tsParser from '@typescript-eslint/parser';

export default [
  {
    files: ['src/**/*.ts', 'media/**/*.{ts,js}', 'test/**/*.cjs', 'eslint.config.mjs'],
    rules: {
      curly: 'error',
      eqeqeq: 'error',
      'no-async-promise-executor': 'error',
      'no-constant-condition': 'error',
      'no-debugger': 'error',
      'no-unreachable': 'error'
    }
  },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tsParser }
  }
];
