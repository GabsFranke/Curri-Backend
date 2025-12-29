import { Controller, Post, Get, Body } from '@nestjs/common';
import { StateGraphTesterService } from './stategraph-tester.service';
import { StateGraphStateService } from './stategraph-state.service';

/**
 * HTTP endpoints for Level 3: StateGraph tests
 */
@Controller('api/testing/level-3')
export class StateGraphController {
  constructor(
    private readonly testerService: StateGraphTesterService,
    private readonly stateService: StateGraphStateService,
  ) {}

  /**
   * Run all StateGraph tests
   */
  @Post('run')
  async runTests(
    @Body('providers') providers?: string[],
    @Body('skipPassed') skipPassed = true,
  ) {
    return this.testerService.runAllTests(providers, skipPassed);
  }

  /**
   * Get test statistics
   */
  @Get('stats')
  async getStats() {
    return this.stateService.getStatistics();
  }

  /**
   * Reset test state
   */
  @Post('reset')
  async resetState() {
    this.stateService.resetState();
    return { message: 'Level 3 state reset successfully' };
  }

  /**
   * Get test state
   */
  @Get('state')
  async getState() {
    return this.stateService.getState();
  }
}
