import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { ToolBindingTesterService } from '../levels/level-1-tool-binding/tool-binding-tester.service';
import { ToolBindingStateService } from '../levels/level-1-tool-binding/tool-binding-state.service';
import { ToolkitBindingTesterService } from '../levels/level-2-toolkit-binding/toolkit-binding-tester.service';
import { ToolkitBindingStateService } from '../levels/level-2-toolkit-binding/toolkit-binding-state.service';
import { StateGraphTesterService } from '../levels/level-3-stategraph/stategraph-tester.service';
import { StateGraphStateService } from '../levels/level-3-stategraph/stategraph-state.service';
import { CheckpointerTesterService } from '../levels/level-4-checkpointer/checkpointer-tester.service';
import { CheckpointerStateService } from '../levels/level-4-checkpointer/checkpointer-state.service';
import { SupervisorTesterService } from '../levels/level-5-supervisor/supervisor-tester.service';
import { SupervisorStateService } from '../levels/level-5-supervisor/supervisor-state.service';
import { CoordinatorTesterService } from '../levels/level-6-coordinator/coordinator-tester.service';
import { CoordinatorStateService } from '../levels/level-6-coordinator/coordinator-state.service';
import { SpecialistTesterService } from '../levels/level-7-specialist/specialist-tester.service';
import { SpecialistStateService } from '../levels/level-7-specialist/specialist-state.service';
import { HierarchyTesterService } from '../levels/level-8-hierarchy/hierarchy-tester.service';
import { HierarchyStateService } from '../levels/level-8-hierarchy/hierarchy-state.service';
import { BaseTesterService } from './base-tester.service';
import { BaseStateService } from './base-state.service';
import { TestReport, BaseTestResult } from './interfaces';

/**
 * Orchestrates test execution across multiple levels
 */
@Injectable()
export class TestOrchestratorService {
  private readonly testers: Map<
    number,
    BaseTesterService<unknown, BaseTestResult>
  >;

  constructor(
    private readonly level1Tester: ToolBindingTesterService,
    private readonly level1State: ToolBindingStateService,
    private readonly level2Tester: ToolkitBindingTesterService,
    private readonly level2State: ToolkitBindingStateService,
    private readonly level3Tester: StateGraphTesterService,
    private readonly level3State: StateGraphStateService,
    private readonly level4Tester: CheckpointerTesterService,
    private readonly level4State: CheckpointerStateService,
    private readonly level5Tester: SupervisorTesterService,
    private readonly level5State: SupervisorStateService,
    private readonly level6Tester: CoordinatorTesterService,
    private readonly level6State: CoordinatorStateService,
    private readonly level7Tester: SpecialistTesterService,
    private readonly level7State: SpecialistStateService,
    private readonly level8Tester: HierarchyTesterService,
    private readonly level8State: HierarchyStateService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/testing/orchestrator');

    // Register all level testers
    this.testers = new Map<number, BaseTesterService<unknown, BaseTestResult>>([
      [1, level1Tester],
      [2, level2Tester],
      [3, level3Tester],
      [4, level4Tester],
      [5, level5Tester],
      [6, level6Tester],
      [7, level7Tester],
      [8, level8Tester],
    ]);
  }

  /**
   * Run a specific test level
   */
  async runLevel(
    level: number,
    providers?: string[],
    skipPassed = true,
    category?: string,
  ): Promise<TestReport<BaseTestResult>> {
    const tester = this.testers.get(level);
    if (!tester) {
      throw new Error(`Level ${level} not implemented yet`);
    }

    this.logger.log(`\n${'='.repeat(70)}`);
    this.logger.log(`Running Level ${level}: ${tester.getTestName()}`);
    this.logger.log('='.repeat(70));

    return tester.runAllTests(providers, skipPassed, category);
  }

  /**
   * Run multiple test levels
   */
  async runLevels(
    levels: number[],
    providers?: string[],
    skipPassed = true,
    category?: string,
  ): Promise<TestReport<BaseTestResult>[]> {
    const reports: TestReport<BaseTestResult>[] = [];

    for (const level of levels) {
      try {
        const report = await this.runLevel(
          level,
          providers,
          skipPassed,
          category,
        );
        reports.push(report);
      } catch (error) {
        this.logger.error(
          `Failed to run Level ${level}: ${error instanceof Error ? error.message : String(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
        throw error;
      }
    }

    return reports;
  }

  /**
   * Run all implemented test levels
   */
  async runAllLevels(
    providers?: string[],
    skipPassed = true,
  ): Promise<TestReport<BaseTestResult>[]> {
    const levels = Array.from(this.testers.keys()).sort();
    this.logger.log(
      `\nRunning all ${levels.length} implemented level(s): ${levels.join(', ')}`,
    );

    return this.runLevels(levels, providers, skipPassed);
  }

  /**
   * Get state for a specific level
   */
  getStateForLevel(level: number): BaseStateService<BaseTestResult> {
    switch (level) {
      case 1:
        return this.level1State;
      case 2:
        return this.level2State;
      case 3:
        return this.level3State;
      case 4:
        return this.level4State;
      case 5:
        return this.level5State;
      case 6:
        return this.level6State;
      case 7:
        return this.level7State;
      case 8:
        return this.level8State;
      default:
        throw new Error(`Level ${level} not implemented yet`);
    }
  }

  /**
   * Get statistics for a specific level
   */
  getStatistics(
    level: number,
  ): ReturnType<BaseStateService<BaseTestResult>['getStatistics']> {
    const state = this.getStateForLevel(level);
    return state.getStatistics();
  }

  /**
   * Get statistics for all levels
   */
  getAllStatistics(): Record<
    number,
    ReturnType<BaseStateService<BaseTestResult>['getStatistics']>
  > {
    const stats: Record<
      number,
      ReturnType<BaseStateService<BaseTestResult>['getStatistics']>
    > = {};

    for (const level of this.testers.keys()) {
      try {
        stats[level] = this.getStatistics(level);
      } catch (error) {
        this.logger.error(
          `Failed to get statistics for Level ${level}: ${error instanceof Error ? error.message : String(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    return stats;
  }

  /**
   * Get list of implemented levels
   */
  getImplementedLevels(): number[] {
    return Array.from(this.testers.keys()).sort();
  }

  /**
   * Check if a level is implemented
   */
  isLevelImplemented(level: number): boolean {
    return this.testers.has(level);
  }
}
