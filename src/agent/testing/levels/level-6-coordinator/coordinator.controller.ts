import { Controller, Post, Query } from '@nestjs/common';
import { CoordinatorTesterService } from './coordinator-tester.service';
import { TestReport } from '../../shared/interfaces';
import { CoordinatorTestResult } from '../../shared/interfaces';

/**
 * Controller for Level 6: Coordinator tests
 */
@Controller('agent-testing/level-6')
export class CoordinatorController {
  constructor(
    private readonly testerService: CoordinatorTesterService,
  ) {}

  @Post('run')
  async runTests(
    @Query('providers') providers?: string,
    @Query('skipPassed') skipPassed?: string,
  ): Promise<TestReport<CoordinatorTestResult>> {
    const providerList = providers
      ? providers.split(',').map((p) => p.trim())
      : undefined;

    const skip = skipPassed !== 'false';

    return this.testerService.runAllTests(providerList, skip);
  }
}
