#!/usr/bin/env ts-node
/**
 * Unified Agent Architecture Test Runner
 * 
 * Usage:
 *   npm run test:agent                           # Run all levels, all providers
 *   npm run test:agent -- --level 1              # Run specific level
 *   npm run test:agent -- --level 1,2,3          # Run multiple levels
 *   npm run test:agent -- --providers gemini     # Specific provider
 *   npm run test:agent -- --level 2 --providers gemini openai
 *   npm run test:agent -- --no-skip              # Force retest all
 *   npm run test:agent -- --view-state           # View state statistics
 *   npm run test:agent -- --view-state --level 1 # View level-specific state
 */

import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { TestOrchestratorService } from '../src/agent/testing/shared/test-orchestrator.service';

interface TestConfig {
  levels: number[];
  providers: string[];
  skipPassed: boolean;
  viewState: boolean;
  category?: string;
}

async function bootstrap() {
  const args = process.argv.slice(2);
  
  // Parse arguments
  const config: TestConfig = {
    levels: [],
    providers: [],
    skipPassed: true,
    viewState: false,
    category: undefined,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    
    if (arg === '--level' || arg === '-l') {
      const levelArg = args[++i];
      if (!levelArg) {
        console.error('❌ Error: --level requires a value');
        process.exit(1);
      }
      config.levels = levelArg.split(',').map(l => {
        const parsed = parseInt(l.trim());
        if (isNaN(parsed)) {
          console.error(`❌ Error: Invalid level "${l}"`);
          process.exit(1);
        }
        return parsed;
      });
    } else if (arg === '--providers' || arg === '-p') {
      i++;
      while (i < args.length && !args[i].startsWith('--')) {
        config.providers.push(args[i]);
        i++;
      }
      i--;
    } else if (arg === '--category' || arg === '-c') {
      const categoryArg = args[++i];
      if (!categoryArg) {
        console.error('❌ Error: --category requires a value');
        process.exit(1);
      }
      const validCategories = ['cv-writer', 'profile-builder', 'template-designer', 'profile-state', 'hierarchical'];
      if (!validCategories.includes(categoryArg)) {
        console.error(`❌ Error: Invalid category "${categoryArg}". Valid categories: ${validCategories.join(', ')}`);
        process.exit(1);
      }
      config.category = categoryArg;
    } else if (arg === '--no-skip') {
      config.skipPassed = false;
    } else if (arg === '--view-state') {
      config.viewState = true;
    } else if (arg === '--help' || arg === '-h') {
      showHelp();
      process.exit(0);
    } else if (arg.startsWith('--')) {
      console.error(`❌ Error: Unknown option "${arg}"`);
      showHelp();
      process.exit(1);
    } else {
      console.error(`❌ Error: Unknown argument "${arg}"`);
      showHelp();
      process.exit(1);
    }
  }

  console.log('\n🧪 Agent Architecture Testing - Unified Test Runner\n');

  // Create NestJS application context
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  const orchestrator = app.get(TestOrchestratorService);

  try {
    if (config.viewState) {
      await viewState(orchestrator, config.levels);
    } else {
      await runTests(orchestrator, config);
    }

    await app.close();
    console.log('\n✅ Test execution completed successfully\n');
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Test execution failed:', error);
    await app.close();
    process.exit(1);
  }
}

async function runTests(orchestrator: TestOrchestratorService, config: TestConfig) {
  const providersStr = config.providers.length > 0 
    ? config.providers.join(', ') 
    : 'all configured providers';
  
  const skipStr = config.skipPassed ? '(skipping passed tests)' : '(retesting all)';
  const categoryStr = config.category ? ` [category: ${config.category}]` : '';

  if (config.levels.length > 0) {
    console.log(`📊 Running Level(s): ${config.levels.join(', ')}${categoryStr}`);
    console.log(`🔧 Providers: ${providersStr}`);
    console.log(`⏭️  Skip mode: ${skipStr}\n`);
    
    // Validate category is only used with Level 1 or 2
    if (config.category && !config.levels.every(l => l === 1 || l === 2)) {
      console.error('❌ Error: --category can only be used with Level 1 or Level 2');
      process.exit(1);
    }
    
    const reports = await orchestrator.runLevels(
      config.levels,
      config.providers.length > 0 ? config.providers : undefined,
      config.skipPassed,
      config.category,
    );

    printReports(reports);
  } else {
    if (config.category) {
      console.error('❌ Error: --category requires --level 1 or --level 2');
      process.exit(1);
    }
    
    console.log(`📊 Running all implemented levels`);
    console.log(`🔧 Providers: ${providersStr}`);
    console.log(`⏭️  Skip mode: ${skipStr}\n`);
    
    const reports = await orchestrator.runAllLevels(
      config.providers.length > 0 ? config.providers : undefined,
      config.skipPassed,
    );

    printReports(reports);
  }
}

async function viewState(orchestrator: TestOrchestratorService, levels: number[]) {
  console.log('📊 Test State Statistics\n');

  if (levels.length > 0) {
    // View specific levels
    for (const level of levels) {
      try {
        const stats = await orchestrator.getStatistics(level);
        printLevelStats(level, stats);
      } catch (error) {
        console.error(`❌ Failed to get statistics for Level ${level}:`, error);
      }
    }
  } else {
    // View all levels
    const allStats = await orchestrator.getAllStatistics();
    
    for (const [level, stats] of Object.entries(allStats)) {
      printLevelStats(parseInt(level), stats);
    }
  }
}

function printLevelStats(level: number, stats: any) {
  console.log(`\n${'='.repeat(70)}`);
  console.log(`📊 Level ${level} Statistics`);
  console.log('='.repeat(70));
  
  console.log(`Total entries: ${stats.totalEntries}`);
  console.log(`✅ Passed: ${stats.passedCount} (${stats.passRate.toFixed(2)}%)`);
  console.log(`❌ Failed: ${stats.failedCount} (${stats.failRate.toFixed(2)}%)`);
  
  if (stats.byProvider) {
    console.log('\nBy Provider:');
    for (const [provider, providerStats] of Object.entries(stats.byProvider)) {
      const ps = providerStats as any;
      console.log(`  ${provider}: ${ps.passed}/${ps.total} passed (${ps.passRate.toFixed(2)}%)`);
    }
  }
  
  if (stats.recentFailures && stats.recentFailures.length > 0) {
    console.log('\n❌ Recent Failures:');
    stats.recentFailures.slice(0, 5).forEach((failure: any) => {
      console.log(`  - ${failure.key}: ${failure.error}`);
    });
  }
}

function printReports(reports: any[]) {
  console.log('\n📋 Test Reports\n');
  
  for (const report of reports) {
    console.log(`\n${'='.repeat(70)}`);
    console.log(`📊 Level ${report.level}: ${report.levelName || report.testName || 'Unknown'}`);
    console.log('='.repeat(70));
    
    console.log(`Total tests: ${report.totalTests}`);
    
    const passedTests = report.successCount || report.passedTests || 0;
    const failedTests = report.failureCount || report.failedTests || 0;
    const skippedTests = report.skippedCount || report.skippedTests || 0;
    const totalDuration = report.totalDuration || 0;
    
    // Calculate pass rate
    const totalRun = passedTests + failedTests;
    const passRate = totalRun > 0 ? ((passedTests / totalRun) * 100).toFixed(2) : '0.00';
    
    console.log(`✅ Passed: ${passedTests} (${passRate}%)`);
    console.log(`❌ Failed: ${failedTests}`);
    console.log(`⏭️  Skipped: ${skippedTests}`);
    
    if (totalDuration > 0) {
      console.log(`⏱️  Duration: ${(totalDuration / 1000).toFixed(2)}s`);
    }
    
    // Provider results
    const providerResults = report.providerResults || report.byProvider;
    if (providerResults) {
      console.log('\nBy Provider:');
      for (const [provider, stats] of Object.entries(providerResults)) {
        const ps = stats as any;
        const providerPassed = ps.success || ps.passed || 0;
        const providerFailed = ps.failed || 0;
        const providerTotal = providerPassed + providerFailed;
        const providerRate = providerTotal > 0 ? ((providerPassed / providerTotal) * 100).toFixed(2) : '0.00';
        console.log(`  ${provider}: ${providerPassed}/${providerTotal} passed (${providerRate}%)`);
      }
    }
    
    // Failures
    const failures = report.summary?.failedSubjects || report.failures || [];
    if (failures.length > 0) {
      console.log('\n❌ Failed Subjects:');
      failures.slice(0, 10).forEach((failure: any) => {
        if (typeof failure === 'string') {
          console.log(`  - ${failure}`);
        } else {
          console.log(`  - ${failure.subject} (${failure.provider}/${failure.modelGroup}): ${failure.error}`);
        }
      });
      
      if (failures.length > 10) {
        console.log(`  ... and ${failures.length - 10} more`);
      }
    }
  }
}

function showHelp() {
  console.log(`
🧪 Agent Architecture Testing - Unified Test Runner

Usage:
  npm run test:agent [options]

Options:
  --level, -l <n>       Run specific level (1-8) or comma-separated levels (1,2,3)
  --providers, -p       Specify providers (space-separated)
  --category, -c        Filter by tool category (only for Level 1 or 2)
                        Valid: cv-writer, profile-builder, template-designer, profile-state, hierarchical
  --no-skip             Force retest all (don't skip passed tests)
  --view-state          View test state statistics
  --help, -h            Show this help

Examples:
  # Run all levels with all providers
  npm run test:agent

  # Run Level 1 (Tool Binding) only
  npm run test:agent -- --level 1

  # Run Level 1 with hierarchical tools only
  npm run test:agent -- --level 1 --category hierarchical

  # Run Level 2 with hierarchical tools and Gemini
  npm run test:agent -- --level 2 --category hierarchical --providers gemini

  # Run Levels 1 and 2 with hierarchical tools
  npm run test:agent -- --level 1,2 --category hierarchical

  # Run all levels with Gemini only
  npm run test:agent -- --providers gemini

  # Run Level 2 with Gemini and OpenAI
  npm run test:agent -- --level 2 --providers gemini openai

  # Force retest everything (ignore passed tests)
  npm run test:agent -- --no-skip

  # View statistics for all levels
  npm run test:agent -- --view-state

  # View statistics for Level 1 only
  npm run test:agent -- --view-state --level 1

Test Levels:
  ✅ 1. Tool Binding          - Single tool binding
  ✅ 2. Toolkit Binding       - Multiple tools (30+ tools)
  ✅ 3. StateGraph            - StateGraph + ToolNode pattern
  ✅ 4. Checkpointer          - StateGraph + PostgreSQL checkpointer
  ✅ 5. Supervisor            - Hierarchical supervisor pattern
  ✅ 6. Coordinator           - Coordinator with Send pattern
  ✅ 7. Specialist            - Specialist with ToolNode
  ✅ 8. Full Hierarchy        - Complete 3-layer system

  ✅ = Implemented

Tool Categories (for Level 1 & 2):
  cv-writer          - CV Writer tools
  profile-builder    - Profile Builder tools
  template-designer  - Template Designer tools
  profile-state      - Profile State tools
  hierarchical       - Hierarchical coordination tools (routing, todo, send-message)

Available Providers:
  gemini, openai, anthropic, chutes-glm, chutes-qwen, chutes-deepseek
  (Only configured providers will be used)
`);
}

bootstrap();
