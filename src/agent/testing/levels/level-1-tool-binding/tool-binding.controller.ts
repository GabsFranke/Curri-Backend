import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { ToolBindingTesterService } from './tool-binding-tester.service';
import { ToolBindingStateService } from './tool-binding-state.service';
import { JwtAuthGuard } from '../../../../auth/jwt-auth.guard';

/**
 * Level 1: Tool Binding Test Controller
 */
@ApiTags('Agent Testing - Level 1')
@Controller('test/level-1')
@UseGuards(JwtAuthGuard)
export class ToolBindingController {
  constructor(
    private readonly testerService: ToolBindingTesterService,
    private readonly stateService: ToolBindingStateService,
  ) {}

  @Get('run')
  @ApiOperation({
    summary: 'Run Level 1: Tool Binding tests',
    description: 'Tests individual tool binding with LLM providers',
  })
  @ApiQuery({
    name: 'providers',
    required: false,
    type: String,
    description: 'Comma-separated list of providers',
  })
  @ApiQuery({
    name: 'skipPassed',
    required: false,
    type: Boolean,
    description: 'Skip already passed tests (default: true)',
  })
  async runTests(
    @Query('providers') providers?: string,
    @Query('skipPassed') skipPassed?: string,
  ) {
    const providerList = providers ? providers.split(',').map((p) => p.trim()) : undefined;
    const skip = skipPassed !== 'false';

    const report = await this.testerService.runAllTests(providerList, skip);

    return {
      message: 'Level 1 tests completed',
      level: 1,
      levelName: 'Tool Binding',
      summary: {
        totalTests: report.totalTests,
        successCount: report.successCount,
        failureCount: report.failureCount,
        skippedCount: report.skippedCount,
        successRate: report.successRate,
      },
      providerResults: report.providerResults,
      timestamp: report.timestamp,
    };
  }

  @Get('state')
  @ApiOperation({
    summary: 'Get Level 1 test state',
    description: 'Returns statistics about Level 1 test results',
  })
  async getState() {
    const stats = this.stateService.getStatistics();
    const config = this.stateService.getConfig();

    return {
      level: 1,
      levelName: 'Tool Binding',
      statistics: stats,
      configuration: {
        skipPassedTests: config.skipPassedTests,
        retestFailuresAfter: config.retestFailuresAfter,
        stateFile: config.filePath,
      },
    };
  }

  @Get('state/failed')
  @ApiOperation({
    summary: 'Get failed Level 1 tests',
    description: 'Returns all failed tool binding tests',
  })
  async getFailedTests() {
    const failed = this.stateService.getFailedEntries();

    return {
      level: 1,
      levelName: 'Tool Binding',
      failedCount: failed.length,
      failures: failed,
    };
  }
}
