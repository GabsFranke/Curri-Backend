import { LoggerService } from '../../../logger/logger.service';
import {
  StateConfig,
  TestState,
  StateEntry,
  StateStatistics,
  BaseTestResult,
} from './interfaces';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

/**
 * Abstract base class for state management
 * Each test level extends this with specific result types
 */
export abstract class BaseStateService<TResult extends BaseTestResult> {
  protected state: TestState<TResult>;
  protected config: StateConfig;
  private readonly STATE_VERSION = '1.0.0';

  constructor(
    config: StateConfig,
    protected readonly logger: LoggerService,
  ) {
    this.config = {
      autoSave: true,
      skipPassedTests: true,
      retestFailuresAfter: 24,
      ...config,
    };

    this.state = this.initializeState();
    this.loadState();
  }

  /**
   * Must be implemented by each level to generate unique keys
   */
  protected abstract getEntryKey(result: TResult): string;

  /**
   * Must be implemented to build key from test subject
   */
  protected abstract buildKeyFromSubject(
    subject: unknown,
    provider: string,
    modelGroup: string,
  ): string;

  /**
   * Initialize empty state
   */
  private initializeState(): TestState<TResult> {
    return {
      version: this.STATE_VERSION,
      level: this.config.testLevel,
      lastUpdated: new Date().toISOString(),
      totalTests: 0,
      totalPassed: 0,
      totalFailed: 0,
      entries: {},
    };
  }

  /**
   * Load state from file
   */
  loadState(): void {
    try {
      if (fs.existsSync(this.config.filePath)) {
        const fileContent = fs.readFileSync(this.config.filePath, 'utf8');
        const loadedState = yaml.load(fileContent) as TestState<TResult>;

        if (loadedState.version !== this.STATE_VERSION) {
          this.logger.warn(
            `State file version mismatch. Expected ${this.STATE_VERSION}, got ${loadedState.version}`,
          );
          this.state = this.initializeState();
        } else {
          this.state = loadedState;
          this.logger.log(
            `Loaded Level ${this.config.testLevel} state: ${Object.keys(this.state.entries).length} entries`,
          );
        }
      } else {
        this.logger.log(
          `No existing state file for Level ${this.config.testLevel}. Starting fresh.`,
        );
      }
    } catch (error) {
      this.logger.error(`Failed to load state file: ${error}`);
      this.state = this.initializeState();
    }
  }

  /**
   * Save state to file
   */
  saveState(): void {
    try {
      const dir = path.dirname(this.config.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      this.state.lastUpdated = new Date().toISOString();

      const yamlContent = yaml.dump(this.state, {
        indent: 2,
        lineWidth: 120,
        noRefs: true,
      });

      fs.writeFileSync(this.config.filePath, yamlContent, 'utf8');
    } catch (error) {
      this.logger.error(`Failed to save state file: ${error}`);
    }
  }

  /**
   * Check if a test should be skipped
   */
  shouldSkip(subject: unknown, provider: string, modelGroup: string): boolean {
    if (!this.config.skipPassedTests) {
      return false;
    }

    const key = this.buildKeyFromSubject(subject, provider, modelGroup);
    const entry = this.state.entries[key];

    if (!entry) {
      return false; // Never tested
    }

    if (entry.status === 'passed') {
      return true; // Skip passed tests
    }

    // For failures, check if enough time has passed to retest
    if (entry.status === 'failed' && this.config.retestFailuresAfter) {
      const lastTestedTime = new Date(entry.lastTested).getTime();
      const now = Date.now();
      const hoursSinceTest = (now - lastTestedTime) / (1000 * 60 * 60);

      if (hoursSinceTest < this.config.retestFailuresAfter) {
        return true; // Skip recent failures
      }
    }

    return false;
  }

  /**
   * Record a test result
   */
  recordResult(result: TResult): void {
    const key = this.getEntryKey(result);
    const now = new Date().toISOString();
    const existingEntry = this.state.entries[key];

    const entry: StateEntry<TResult> = {
      status: result.success ? 'passed' : 'failed',
      lastTested: now,
      lastSuccess: result.success ? now : existingEntry?.lastSuccess,
      errorType: result.success ? undefined : result.errorType,
      errorMessage: result.success ? undefined : result.error,
      duration: result.duration,
      testCount: (existingEntry?.testCount || 0) + 1,
      successCount:
        (existingEntry?.successCount || 0) + (result.success ? 1 : 0),
      failureCount:
        (existingEntry?.failureCount || 0) + (result.success ? 0 : 1),
      result,
    };

    // Update state
    const wasNew = !this.state.entries[key];
    const wasFailure = existingEntry?.status === 'failed';

    this.state.entries[key] = entry;
    this.state.totalTests++;

    // Only adjust counts when status changes
    if (wasNew) {
      // New test: increment appropriate counter
      if (result.success) {
        this.state.totalPassed++;
      } else {
        this.state.totalFailed++;
      }
    } else if (wasFailure && result.success) {
      // Changed from failed to passed
      this.state.totalPassed++;
      this.state.totalFailed--;
    } else if (!wasFailure && !result.success) {
      // Changed from passed to failed
      this.state.totalPassed--;
      this.state.totalFailed++;
    }
    // If status didn't change (passed->passed or failed->failed), don't adjust counts

    if (this.config.autoSave) {
      this.saveState();
    }
  }

  /**
   * Get statistics about current state
   */
  getStatistics(): StateStatistics {
    const byProvider: Record<string, { passed: number; failed: number }> = {};
    let passed = 0;
    let failed = 0;

    for (const entry of Object.values(this.state.entries)) {
      if (entry.status === 'passed') {
        passed++;
      } else if (entry.status === 'failed') {
        failed++;
      }

      // Extract provider from result
      if (entry.result) {
        const provider = entry.result.provider;
        if (!byProvider[provider]) {
          byProvider[provider] = { passed: 0, failed: 0 };
        }
        if (entry.status === 'passed') {
          byProvider[provider].passed++;
        } else if (entry.status === 'failed') {
          byProvider[provider].failed++;
        }
      }
    }

    const total = passed + failed;
    const passRate = total > 0 ? ((passed / total) * 100).toFixed(2) : '0.00';

    return {
      totalEntries: Object.keys(this.state.entries).length,
      passed,
      failed,
      passRate: `${passRate}%`,
      byProvider,
    };
  }

  /**
   * Get all failed entries
   */
  getFailedEntries(): StateEntry<TResult>[] {
    return Object.values(this.state.entries).filter(
      (entry) => entry.status === 'failed',
    );
  }

  /**
   * Reset state
   */
  resetState(): void {
    this.logger.warn(`Resetting Level ${this.config.testLevel} state`);
    this.state = this.initializeState();
    this.saveState();
  }

  /**
   * Reset failures only
   */
  resetFailures(): void {
    this.logger.log(
      `Resetting failed entries for Level ${this.config.testLevel}`,
    );
    const passedEntries = Object.entries(this.state.entries).filter(
      ([, entry]) => entry.status === 'passed',
    );

    this.state.entries = Object.fromEntries(passedEntries);
    this.state.totalFailed = 0;
    this.saveState();
  }

  /**
   * Get current state
   */
  getState(): TestState<TResult> {
    return { ...this.state };
  }

  /**
   * Get configuration (returns reference for modification)
   */
  getConfig(): StateConfig {
    return this.config;
  }
}
