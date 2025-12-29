import { Controller, Post, Query } from '@nestjs/common';
import { SupervisorTesterService } from './supervisor-tester.service';
import { TestReport } from '../../shared/interfaces';
import { SupervisorTestResult } from '../../shared/interfaces';

/**
 * Controller for Level 5: Supervisor tests
 */
@Controller('agent-testing/level-5')
export class SupervisorController {
  constructor(
    private readonly testerService: SupervisorTesterService,
  ) {}

  @Post('run')
  async runTests(
    @Query('providers') providers?: string,
    @Query('skipPassed') skipPassed?: string,
  ): Promise<TestReport<SupervisorTestResult>> {
    const providerList = providers
      ? providers.split(',').map((p) => p.trim())
      : undefined;

    const skip = skipPassed !== 'false';

    return this.testerService.runAllTests(providerList, skip);
  }
}
