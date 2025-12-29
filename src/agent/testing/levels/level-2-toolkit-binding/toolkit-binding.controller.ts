import { Controller, Post, Get, Query, Body } from '@nestjs/common';
import { ToolkitBindingTesterService } from './toolkit-binding-tester.service';
import { ToolkitBindingStateService } from './toolkit-binding-state.service';

/**
 * HTTP endpoints for Level 2: Toolkit Binding tests
 */
@Controller('api/testing/level-2')
export class ToolkitBindingController {
  constructor(
    private readonly testerService: ToolkitBindingTesterService,
    private readonly stateService: ToolkitBindingStateService,
  ) {}

  /**
   * Run all toolkit binding tests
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
    return { message: 'Level 2 state reset successfully' };
  }

  /**
   * Get test state
   */
  @Get('state')
  async getState() {
    return this.stateService.getState();
  }
}
