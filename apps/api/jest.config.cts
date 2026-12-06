const { readFileSync } = require('fs');

// Reading the SWC compilation config for the spec files
const swcJestConfig = JSON.parse(
  readFileSync(`${__dirname}/.spec.swcrc`, 'utf-8'),
);

// Disable .swcrc look-up by SWC core because we're passing in swcJestConfig ourselves
swcJestConfig.swcrc = false;

module.exports = {
  displayName: '@rafiandria23/h3-zoom-test-api',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['@swc/jest', swcJestConfig],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: 'test-output/jest/coverage',
  // V8 counts the source's own branches; babel-istanbul also counts the
  // decorator-metadata ternaries SWC emits, which no test can reach.
  coverageProvider: 'v8',
  // Mirrors sonar-project.properties so Jest and SonarCloud share one denominator.
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.spec.ts',
    '!src/**/index.ts',
    '!src/generated/**',
    '!src/main.ts',
    '!src/openapi.script.ts',
  ],
  // Floor at the current baseline (rounded down): raise it whenever coverage grows.
  coverageThreshold: {
    // functions: app.module's useFactory callbacks only run against real Redis.
    global: { statements: 99, branches: 96, functions: 96, lines: 99 },
  },
};
