import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { StateGraphTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 3: StateGraph tests
 */
@Injectable()
export class StateGraphStateService extends BaseStateService<StateGraphTestResult> {
  constructor(logger: LoggerService) {
    const stateFilePath = path.join(
      __dirname,
      'stategraph-state.yaml',
    );

    super(
      {
        filePath: stateFilePath,
        testLevel: 3,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );

    this.logger.setPath('agent/testing/level-3/state');
  }

  protected getEntryKey(result: StateGraphTestResult): string {
    return `${result.agentType}:${result.provider}:${result.modelGroup}`;
  }

  protected buildKeyFromSubject(
    agentType: string,
    provider: string,
    modelGroup: string,
  ): string {
    return `${agentType}:${provider}:${modelGroup}`;
  }
}
