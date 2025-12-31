import { BaseTestResult } from './test-result.interface';

/**
 * Configuration for test execution
 */
export interface TestConfig {
  providers?: string[];
  skipPassed?: boolean;
  verbose?: boolean;
}

/**
 * Configuration for state management
 */
export interface StateConfig {
  filePath: string;
  testLevel: number;
  autoSave?: boolean;
  skipPassedTests?: boolean;
  retestFailuresAfter?: number; // hours
}

/**
 * Test state structure
 */
export interface TestState<TResult = BaseTestResult> {
  version: string;
  level: number;
  lastUpdated: string;
  totalTests: number;
  totalPassed: number;
  totalFailed: number;
  entries: Record<string, StateEntry<TResult>>;
}

/**
 * Individual state entry
 */
export interface StateEntry<TResult = BaseTestResult> {
  status: 'passed' | 'failed' | 'skipped';
  lastTested: string;
  lastSuccess?: string;
  errorType?: string;
  errorMessage?: string;
  duration?: number;
  testCount: number;
  successCount: number;
  failureCount: number;
  result?: TResult;
}

/**
 * State statistics
 */
export interface StateStatistics {
  totalEntries: number;
  passed: number;
  failed: number;
  passRate: string;
  byProvider: Record<string, { passed: number; failed: number }>;
  byCategory?: Record<string, { passed: number; failed: number }>;
}
