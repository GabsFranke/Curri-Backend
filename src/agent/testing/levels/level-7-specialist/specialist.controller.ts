import { Controller, Post, Query } from '@nestjs/common';
import { SpecialistTesterService } from './specialist-tester.service';
import { TestReport } from '../../shared/interfaces';
import { SpecialistTestResult } from '../../shared/interfaces';

/**
 * Controller for Level 7: Specialist tests
 */
@Controller('agent-testing/level-7')
export class SpecialistController {
  constructor(
    private readonly testerService: SpecialistTesterService,
  ) {}

  @Post('run')
  async runTests(
    @Query('providers') providers?: string,
    @Query('skipPassed') skipPassed?: string,
  ): Promise<TestReport<SpecialistTestResult>> {
    const providerList = providers
      ? providers.split(',').map((p) => p.trim())
      : undefined;

    const skip = skipPassed !== 'false';

    return this.testerService.runAllTests(providerList, skip);
  }
}
