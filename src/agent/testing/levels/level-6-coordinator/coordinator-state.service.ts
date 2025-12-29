import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { CoordinatorTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 6: Coordinator tests
 */
@Injectable()
export class CoordinatorStateService extends BaseStateService<CoordinatorTestResult> {
  constructor(logger: LoggerService) {
    const stateFilePath = path.join(
      __dirname,
      'coordinator-state.yaml',
    );

    super(
      {
        filePath: stateFilePath,
        testLevel: 6,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );

    this.logger.setPath('agent/testing/level-6/state');
  }

  protected getEntryKey(result: CoordinatorTestResult): string {
    return `${result.coordinatorType}:${result.provider}:${result.modelGroup}`;
  }

  protected buildKeyFromSubject(
    coordinatorType: string,
    provider: string,
    modelGroup: string,
  ): string {
    return `${coordinatorType}:${provider}:${modelGroup}`;
  }
}
