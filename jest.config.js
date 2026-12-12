/**
 * Dependencies published as ES modules only. Node loads them with a plain
 * `require()` from the version this package asks for, so nothing has to be
 * done about them at run time; jest's own module system does not, unless Node
 * is given an experimental flag, so here they are turned into CommonJS first.
 */
const esmOnly = ['@faker-js/faker', 'uuid'].join('|');

/**
 * Jest configuration.
 *
 * Coverage gate: CI fails the build (and therefore the PR) when any metric
 * drops below its threshold, so coverage cannot silently erode.
 *
 * `collectCoverageFrom` deliberately covers all of src rather than only the
 * files a test happens to import. Without it, a module with no tests at all
 * simply would not appear in the report and the percentage would flatter
 * itself -- which is exactly how this repo used to report 73% while real
 * coverage was 49%.
 *
 * @type {import('jest').Config}
 */
module.exports = {
  testEnvironment: 'node',

  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
    [`/node_modules/(${esmOnly})/.+\\.js$`]: ['ts-jest', {
      diagnostics: false,
      tsconfig: { allowJs: true, isolatedModules: true, module: 'CommonJS', target: 'ES2022' }
    }]
  },

  transformIgnorePatterns: [`/node_modules/(?!(${esmOnly})/)`],

  // An application imports the package that runs it. At run time that is
  // resolved by helpers/appLoader, which patches Node's resolver -- machinery
  // jest's own resolver does not go through, so the same alias is declared
  // here. Tests therefore exercise src, not a possibly stale dist.
  moduleNameMapper: {
    '^ronsel$': '<rootDir>/src/index.ts',
    '^@lab34/flows$': '<rootDir>/src/index.ts',
    '^lab34-flows$': '<rootDir>/src/index.ts'
  },

  testMatch: ['<rootDir>/tests/**/*.test.ts'],

  // Claude Code keeps scratch worktrees under .claude/worktrees; without this
  // jest discovers their suites too and runs everything several times over.
  // editors/ holds package trees of their own, with their own tests -- and a
  // package.json named like this one, which jest would take for a duplicate.
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '/\\.claude/', '<rootDir>/editors/'],
  modulePathIgnorePatterns: ['<rootDir>/dist/', '<rootDir>/.claude/', '<rootDir>/editors/'],

  setupFilesAfterEnv: ['<rootDir>/tests/jest.setup.ts'],

  // The console spies in tests/jest.setup.ts are re-installed per test, so the
  // previous one has to be restored or they would nest run after run.
  restoreMocks: true,

  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    // Templates copied into the user's context directory and executed there;
    // never imported by the package itself.
    '!src/defaults/**'
  ],

  coverageReporters: ['text-summary', 'lcov', 'json-summary', 'cobertura'],
  coverageDirectory: 'coverage',

  coverageThreshold: {
    global: {
      statements: 80,
      branches: 80,
      functions: 80,
      lines: 80
    }
  }
};
