import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseStateService } from '../../shared/base-state.service';
import { ToolTestResult } from '../../shared/interfaces';
import * as path from 'path';

/**
 * State management for Level 1: Tool Binding tests
 */
@Injectable()
export class ToolBindingStateService extends BaseStateService<ToolTestResult> {
  constructor(logger: LoggerService) {
    super(
      {
        filePath: path.join(__dirname, 'tool-binding-state.yaml'),
        testLevel: 1,
        autoSave: true,
        skipPassedTests: true,
        retestFailuresAfter: 24,
      },
      logger,
    );
  }

  /**
   * Generate unique key for tool+provider+modelGroup
   */
  protected getEntryKey(result: ToolTestResult): string {
    return `${result.toolName}:${result.provider}:${result.modelGroup}`;
  }

  /**
   * Build key from test subject (StructuredTool)
   */
  protected buildKeyFromSubject(
    subject: { name: string },
    provider: string,
    modelGroup: string,
  ): string {
    return `${subject.name}:${provider}:${modelGroup}`;
  }
}
