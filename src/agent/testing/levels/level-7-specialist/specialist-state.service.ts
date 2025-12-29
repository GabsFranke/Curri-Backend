import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { SpecialistTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 7: Specialist tests
 */
@Injectable()
export class SpecialistStateService extends BaseStateService<SpecialistTestResult> {
  constructor(logger: LoggerService) {
    const stateFilePath = path.join(
      __dirname,
      'specialist-state.yaml',
    );

    super(
      {
        filePath: stateFilePath,
        testLevel: 7,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );

    this.logger.setPath('agent/testing/level-7/state');
  }

  protected getEntryKey(result: SpecialistTestResult): string {
    return `${result.specialistType}:${result.provider}:${result.modelGroup}`;
  }

  protected buildKeyFromSubject(
    specialistType: string,
    provider: string,
    modelGroup: string,
  ): string {
    return `${specialistType}:${provider}:${modelGroup}`;
  }
}
