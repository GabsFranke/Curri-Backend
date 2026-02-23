/**
 * For a detailed explanation regarding each configuration property, visit:
 * https://jestjs.io/docs/configuration
 */

import type { Config } from 'jest';

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  collectCoverageFrom: [
    '**/*.(t|j)s',
    '!**/*.module.ts', // Exclude module files
    '!main.ts', // Exclude main.ts
  ],
  coverageDirectory: '../coverage', // Output coverage reports to the root coverage directory
  testEnvironment: 'node',
  clearMocks: true,
  collectCoverage: true,
  coverageProvider: 'babel',
  setupFilesAfterEnv: ['<rootDir>/test-setup.ts'],
  // Module name mapper for src/ imports
  moduleNameMapper: {
    '^src/(.*)$': '<rootDir>/$1',
  },
  // Transform ESM packages that Jest can't handle by default
  transformIgnorePatterns: [
    'node_modules/(?!(uuid|@langchain|p-retry|is-network-error)/)',
  ],
};

export default config;
