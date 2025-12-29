import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { HierarchyTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 8: Full Hierarchy tests
 */
@Injectable()
export class HierarchyStateService extends BaseStateService<HierarchyTestResult> {
  constructor(logger: LoggerService) {
    const stateFilePath = path.join(
      __dirname,
      'hierarchy-state.yaml',
    );

    super(
      {
        filePath: stateFilePath,
        testLevel: 8,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );

    this.logger.setPath('agent/testing/level-8/state');
  }

  protected getEntryKey(result: HierarchyTestResult): string {
    return `full-hierarchy:${result.provider}:${result.modelGroup}`;
  }

  protected buildKeyFromSubject(
    _subject: string,
    provider: string,
    modelGroup: string,
  ): string {
    return `full-hierarchy:${provider}:${modelGroup}`;
  }
}
