import { Controller, Post, Query } from '@nestjs/common';
import { CheckpointerTesterService } from './checkpointer-tester.service';
import { TestReport } from '../../shared/interfaces';
import { CheckpointerTestResult } from '../../shared/interfaces';

/**
 * Controller for Level 4: Checkpointer tests
 */
@Controller('agent-testing/level-4')
export class CheckpointerController {
  constructor(
    private readonly testerService: CheckpointerTesterService,
  ) {}

  @Post('run')
  async runTests(
    @Query('providers') providers?: string,
    @Query('skipPassed') skipPassed?: string,
  ): Promise<TestReport<CheckpointerTestResult>> {
    const providerList = providers
      ? providers.split(',').map((p) => p.trim())
      : undefined;

    const skip = skipPassed !== 'false';

    return this.testerService.runAllTests(providerList, skip);
  }
}
