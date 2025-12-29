import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { SupervisorTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 5: Supervisor tests
 */
@Injectable()
export class SupervisorStateService extends BaseStateService<SupervisorTestResult> {
  constructor(logger: LoggerService) {
    const stateFilePath = path.join(
      __dirname,
      'supervisor-state.yaml',
    );

    super(
      {
        filePath: stateFilePath,
        testLevel: 5,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );

    this.logger.setPath('agent/testing/level-5/state');
  }

  protected getEntryKey(result: SupervisorTestResult): string {
    return `${result.supervisorType}:${result.provider}:${result.modelGroup}`;
  }

  protected buildKeyFromSubject(
    supervisorType: string,
    provider: string,
    modelGroup: string,
  ): string {
    return `${supervisorType}:${provider}:${modelGroup}`;
  }
}
