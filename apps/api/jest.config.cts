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
    global: { statements: 95, branches: 68, functions: 91, lines: 95 },
  },
};
