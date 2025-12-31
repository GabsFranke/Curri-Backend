import { BaseTestResult } from './test-result.interface';

/**
 * Test report for a single level
 */
export interface TestReport<TResult extends BaseTestResult = BaseTestResult> {
  level: number;
  levelName: string;
  timestamp: string;
  totalTests: number;
  successCount: number;
  failureCount: number;
  skippedCount?: number;
  successRate: string;
  providerResults: Record<string, ProviderStats>;
  results: TResult[];
  summary: TestSummary;
}

/**
 * Provider statistics
 */
export interface ProviderStats {
  success: number;
  failed: number;
  successRate: string;
}

/**
 * Test summary
 */
export interface TestSummary {
  commonErrors: Record<string, number>;
  failedSubjects: string[];
  failedProviders: string[];
}

/**
 * Comparison report across multiple levels
 */
export interface ComparisonReport {
  timestamp: string;
  levels: number[];
  totalTests: number;
  overallSuccessRate: string;
  levelReports: TestReport[];
  providerComparison: Record<string, LevelProviderStats>;
  insights: string[];
}

/**
 * Provider stats across levels
 */
export interface LevelProviderStats {
  provider: string;
  levelResults: Record<number, ProviderStats>;
  overallSuccessRate: string;
}
