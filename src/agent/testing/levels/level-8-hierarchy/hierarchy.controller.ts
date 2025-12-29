import { Controller, Post, Query } from '@nestjs/common';
import { HierarchyTesterService } from './hierarchy-tester.service';
import { HierarchyStateService } from './hierarchy-state.service';
import { TestReport } from '../../shared/interfaces';

/**
 * Controller for Level 8: Full Hierarchy tests
 */
@Controller('agent-testing/level-8')
export class HierarchyController {
  constructor(
    private readonly testerService: HierarchyTesterService,
    private readonly stateService: HierarchyStateService,
  ) {}

  @Post('run')
  async runTests(
    @Query('providers') providers?: string,
    @Query('skipPassed') skipPassed?: string,
  ): Promise<TestReport> {
    const providerList = providers ? providers.split(',') : undefined;
    const skip = skipPassed !== 'false';

    return this.testerService.runAllTests(providerList, skip);
  }

  @Post('state/statistics')
  async getStatistics() {
    return this.stateService.getStatistics();
  }
}
