import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../logger/logger.service';
import { BaseStateService } from './base-state.service';
import {
  BaseTestResult,
  TestReport,
  ProviderStats,
  TestSummary,
} from './interfaces';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Abstract base class for all test level services
 * Each test level extends this with specific subject and result types
 */
export abstract class BaseTesterService<
  TSubject,
  TResult extends BaseTestResult,
> {
  constructor(
    protected readonly llmProxy: LlmProxyService,
    protected readonly stateService: BaseStateService<TResult>,
    protected readonly logger: LoggerService,
  ) {}

  /**
   * Must be implemented by each level
   */
  abstract getTestName(): string;
  abstract getTestLevel(): number;
  abstract collectTestSubjects(): Promise<TSubject[]>;
  abstract runSingleTest(
    subject: TSubject,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<TResult>;

  /**
   * Get subject identifier for logging
   */
  protected abstract getSubjectIdentifier(subject: TSubject): string;

  /**
   * Common test execution logic
   */
  async runAllTests(
    providers?: string[],
    skipPassed = true,
    category?: string,
  ): Promise<TestReport<TResult>> {
    this.logger.log(`\n${'='.repeat(70)}`);
    this.logger.log(`Level ${this.getTestLevel()}: ${this.getTestName()}`);
    this.logger.log('='.repeat(70));

    // Configure state service
    this.stateService.getConfig().skipPassedTests = skipPassed;

    // Log current state
    const stats = this.stateService.getStatistics();
    this.logger.log(
      `Current state: ${stats.totalEntries} entries, ${stats.passed} passed, ${stats.failed} failed (${stats.passRate})`,
    );

    // Collect test subjects
    this.logger.log('Collecting test subjects...');
    const allSubjects = await this.collectTestSubjects();

    // Filter by category if specified (only for Level 1 and 2)
    let subjects = allSubjects;
    if (category && (this.getTestLevel() === 1 || this.getTestLevel() === 2)) {
      subjects = this.filterByCategory(allSubjects, category);
      this.logger.log(
        `Filtered to category '${category}': ${subjects.length} subjects`,
      );
    }

    this.logger.log(`Found ${subjects.length} test subjects`);

    // Get providers
    const availableProviders = this.llmProxy.getAvailableProviders();
    const providersToTest =
      providers && providers.length > 0
        ? availableProviders.filter((p: string) => providers.includes(p))
        : availableProviders;

    if (providersToTest.length === 0) {
      throw new Error('No valid providers specified or available');
    }

    this.logger.log(
      `Testing with ${providersToTest.length} provider(s): ${providersToTest.join(', ')}`,
    );

    const modelGroups: ('fast' | 'quality')[] = ['fast', 'quality'];
    const totalPossibleTests = subjects.length * providersToTest.length * 2;

    this.logger.log(
      `Total possible tests: ${subjects.length} subjects × ${providersToTest.length} providers × 2 models = ${totalPossibleTests}`,
    );
    if (skipPassed) {
      this.logger.log('Skip mode: ENABLED - will skip already passed tests');
    } else {
      this.logger.log('Skip mode: DISABLED - will test all combinations');
    }

    const results: TResult[] = [];
    let testCount = 0;
    let successCount = 0;
    let failureCount = 0;
    let skippedCount = 0;

    // Test each subject with each provider and model group
    for (const subject of subjects) {
      const subjectId = this.getSubjectIdentifier(subject);

      for (const provider of providersToTest) {
        for (const modelGroup of modelGroups) {
          // Check if should skip
          if (this.stateService.shouldSkip(subject, provider, modelGroup)) {
            skippedCount++;
            continue;
          }

          testCount++;
          this.logger.log(
            `[${testCount}/${totalPossibleTests - skippedCount}] Testing: ${subjectId} with ${provider}/${modelGroup}`,
          );

          // Run test
          const result = await this.runSingleTest(
            subject,
            provider,
            modelGroup,
          );

          // Record result
          this.stateService.recordResult(result);
          results.push(result);

          if (result.success) {
            successCount++;
            this.logger.log(`  ✅ Success (${result.duration}ms)`);
          } else {
            failureCount++;
            this.logger.error(
              `  ❌ Failed: ${result.errorType || 'Unknown error'}`,
            );
          }

          // Log progress every 10 tests
          if (testCount % 10 === 0) {
            const successRate = ((successCount / testCount) * 100).toFixed(1);
            this.logger.log(
              `\n📊 Progress: ${testCount}/${totalPossibleTests - skippedCount} tests (${skippedCount} skipped) | ✅ ${successCount} | ❌ ${failureCount} | Success rate: ${successRate}%\n`,
            );
          }
        }
      }
    }

    this.logger.log(`\n${'='.repeat(70)}`);
    this.logger.log(
      `Test run completed: ${testCount} tests run, ${skippedCount} skipped`,
    );
    this.logger.log(`Results: ${successCount} passed, ${failureCount} failed`);
    this.logger.log('='.repeat(70) + '\n');

    const report = this.generateReport(results, subjects.length, skippedCount);
    this.saveReport(report);

    return report;
  }

  /**
   * Generate test report
   */
  protected generateReport(
    results: TResult[],
    _totalSubjects: number,
    skippedCount: number,
  ): TestReport<TResult> {
    const successCount = results.filter((r) => r.success).length;
    const failureCount = results.length - successCount;

    const providerResults: Record<string, ProviderStats> = {};
    const commonErrors: Record<string, number> = {};
    const failedSubjects = new Set<string>();
    const failedProviders = new Set<string>();

    for (const result of results) {
      // Provider stats
      if (!providerResults[result.provider]) {
        providerResults[result.provider] = {
          success: 0,
          failed: 0,
          successRate: '0%',
        };
      }

      if (result.success) {
        providerResults[result.provider].success++;
      } else {
        providerResults[result.provider].failed++;
        failedProviders.add(result.provider);

        // Track failed subjects
        const subjectId = this.getSubjectIdentifierFromResult(result);
        if (subjectId) {
          failedSubjects.add(subjectId);
        }

        // Error categorization
        if (result.errorType) {
          commonErrors[result.errorType] =
            (commonErrors[result.errorType] || 0) + 1;
        }
      }
    }

    // Calculate success rates
    for (const provider in providerResults) {
      const stats = providerResults[provider];
      const total = stats.success + stats.failed;
      stats.successRate = `${((stats.success / total) * 100).toFixed(2)}%`;
    }

    const summary: TestSummary = {
      commonErrors,
      failedSubjects: Array.from(failedSubjects),
      failedProviders: Array.from(failedProviders),
    };

    return {
      level: this.getTestLevel(),
      levelName: this.getTestName(),
      timestamp: new Date().toISOString(),
      totalTests: results.length,
      successCount,
      failureCount,
      skippedCount,
      successRate: `${((successCount / results.length) * 100).toFixed(2)}%`,
      providerResults,
      results,
      summary,
    };
  }

  /**
   * Get subject identifier from result (for failed subjects tracking)
   */
  protected abstract getSubjectIdentifierFromResult(
    result: TResult,
  ): string | null;

  /**
   * Filter subjects by category (optional, for Level 1 and 2)
   */
  protected filterByCategory(
    subjects: TSubject[],
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    category: string,
  ): TSubject[] {
    // Default implementation: no filtering
    // Override in Level 1 and Level 2 testers
    return subjects;
  }

  /**
   * Save report to file
   */
  protected saveReport(report: TestReport<TResult>): void {
    const reportsDir = path.join(
      __dirname,
      `../../../logs/test-reports/level-${this.getTestLevel()}`,
    );

    if (!fs.existsSync(reportsDir)) {
      fs.mkdirSync(reportsDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filepath = path.join(reportsDir, `report-${timestamp}.json`);

    fs.writeFileSync(filepath, JSON.stringify(report, null, 2));

    this.logger.log(`Report saved to: ${filepath}`);
  }
}
