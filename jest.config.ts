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
  coverageProvider: 'v8',
  setupFilesAfterEnv: ['<rootDir>/test-setup.ts'],
  // Optional: Add moduleNameMapper for path aliases if you use them in tsconfig.json
  // moduleNameMapper: {
  //   "^@app/(.*)$": "<rootDir>/$1",
  //   "^@config/(.*)$": "<rootDir>/config/$1",
  //   // Add other aliases here
  // },
};

export default config;
