/**
 * Specs that need a real Chrome (`*.chrome-spec.ts`). They are kept out of the
 * main config on purpose: run them with
 * node --experimental-vm-modules ./node_modules/jest/bin/jest.js --config jest.chrome.config.ts
 */

import type { Config } from 'jest';

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.chrome-spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  testEnvironment: 'node',
  clearMocks: true,
  collectCoverage: false,
  // Each test launches a real browser.
  testTimeout: 120000,
  setupFilesAfterEnv: [
    '<rootDir>/test-setup.ts',
    '<rootDir>/test-setup.chrome.ts',
  ],
  moduleNameMapper: {
    '^src/(.*)$': '<rootDir>/$1',
  },
  transformIgnorePatterns: [
    'node_modules/(?!(uuid|@langchain|p-retry|is-network-error)/)',
  ],
};

export default config;
