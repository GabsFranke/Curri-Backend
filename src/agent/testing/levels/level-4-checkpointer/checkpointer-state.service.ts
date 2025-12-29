import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { CheckpointerTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 4: Checkpointer tests
 */
@Injectable()
export class CheckpointerStateService extends BaseStateService<CheckpointerTestResult> {
  constructor(logger: LoggerService) {
    const stateFilePath = path.join(
      __dirname,
      'checkpointer-state.yaml',
    );

    super(
      {
        filePath: stateFilePath,
        testLevel: 4,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );

    this.logger.setPath('agent/testing/level-4/state');
  }

  protected getEntryKey(result: CheckpointerTestResult): string {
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
