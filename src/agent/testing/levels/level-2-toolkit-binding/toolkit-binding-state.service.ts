import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { ToolkitTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 2: Toolkit Binding tests
 */
@Injectable()
export class ToolkitBindingStateService extends BaseStateService<ToolkitTestResult> {
  constructor(logger: LoggerService) {
    const stateFilePath = path.join(
      __dirname,
      'toolkit-binding-state.yaml',
    );

    super(
      {
        filePath: stateFilePath,
        testLevel: 2,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );

    this.logger.setPath('agent/testing/level-2/state');
  }

  protected getEntryKey(result: ToolkitTestResult): string {
    return `${result.toolkitName}:${result.provider}:${result.modelGroup}`;
  }

  protected buildKeyFromSubject(
    toolkitName: string,
    provider: string,
    modelGroup: string,
  ): string {
    return `${toolkitName}:${provider}:${modelGroup}`;
  }
}
