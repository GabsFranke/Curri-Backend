import * as fs from 'fs';
import * as path from 'path';

interface SimplePricing {
  prompt: number;
  completion: number;
}

interface TieredPricing {
  upTo: number | 'Infinity';
  prompt: number;
  completion: number;
}

type ModelPricing = SimplePricing | TieredPricing[];

interface ProviderPricing {
  [modelName: string]: ModelPricing;
}

interface PricingConfig {
  [provider: string]: ProviderPricing;
}

interface SimpleCostOutput {
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
}

interface TieredCostOutput {
  upTo: number;
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
}

type CostOutput = SimpleCostOutput | TieredCostOutput[];

interface ProviderCostOutput {
  [modelName: string]: CostOutput;
}

interface CostConfigOutput {
  [provider: string]: ProviderCostOutput;
}

/**
 * Convert price per 1M tokens to tokens per dollar
 * @param pricePerMillion Price in USD per 1 million tokens
 * @returns Number of tokens per dollar
 */
function convertToTokensPerDollar(pricePerMillion: number): number {
  if (pricePerMillion === 0) {
    throw new Error('Price cannot be zero');
  }
  return Math.round(1000000 / pricePerMillion);
}

/**
 * Convert pricing configuration to tokens per dollar format
 */
function convertPricing(config: PricingConfig): CostConfigOutput {
  const output: CostConfigOutput = {};

  for (const [provider, models] of Object.entries(config)) {
    output[provider] = {};

    for (const [modelName, pricing] of Object.entries(models)) {
      if (Array.isArray(pricing)) {
        // Tiered pricing
        output[provider][modelName] = pricing.map((tier) => ({
          upTo: tier.upTo === 'Infinity' ? Number.POSITIVE_INFINITY : tier.upTo,
          promptTokensPerDollar: convertToTokensPerDollar(tier.prompt),
          completionTokensPerDollar: convertToTokensPerDollar(tier.completion),
        }));
      } else {
        // Simple pricing
        output[provider][modelName] = {
          promptTokensPerDollar: convertToTokensPerDollar(pricing.prompt),
          completionTokensPerDollar: convertToTokensPerDollar(pricing.completion),
        };
      }
    }
  }

  return output;
}

/**
 * Format the output as TypeScript code
 */
function formatAsTypeScript(config: CostConfigOutput): string {
  let output = '// Auto-generated pricing configuration\n';
  output += '// Generated from pricing-config.yaml\n\n';

  for (const [provider, models] of Object.entries(config)) {
    output += `  ${provider}: {\n`;

    for (const [modelName, cost] of Object.entries(models)) {
      output += `    '${modelName}': `;

      if (Array.isArray(cost)) {
        // Tiered pricing
        output += '[\n';
        for (const tier of cost) {
          output += '      {\n';
          output += `        upTo: ${tier.upTo === Number.POSITIVE_INFINITY ? 'Number.POSITIVE_INFINITY' : tier.upTo},\n`;
          output += `        promptTokensPerDollar: ${tier.promptTokensPerDollar}, // $${(1000000 / tier.promptTokensPerDollar).toFixed(2)}/1M\n`;
          output += `        completionTokensPerDollar: ${tier.completionTokensPerDollar}, // $${(1000000 / tier.completionTokensPerDollar).toFixed(2)}/1M\n`;
          output += '      },\n';
        }
        output += '    ],\n';
      } else {
        // Simple pricing
        output += '{\n';
        output += `      promptTokensPerDollar: ${cost.promptTokensPerDollar}, // $${(1000000 / cost.promptTokensPerDollar).toFixed(2)}/1M\n`;
        output += `      completionTokensPerDollar: ${cost.completionTokensPerDollar}, // $${(1000000 / cost.completionTokensPerDollar).toFixed(2)}/1M\n`;
        output += '    },\n';
      }
    }

    output += '  },\n';
  }

  return output;
}

/**
 * Generate a summary table
 */
function generateSummary(config: CostConfigOutput): string {
  let summary = '\n╔════════════════════════════════════════════════════════════════════════════╗\n';
  summary += '║                         PRICING CONVERSION SUMMARY                         ║\n';
  summary += '╚════════════════════════════════════════════════════════════════════════════╝\n\n';

  for (const [provider, models] of Object.entries(config)) {
    summary += `\n┌─────────────────────────────────────────────────────────────────────────────┐\n`;
    summary += `│ ${provider.toUpperCase().padEnd(75)} │\n`;
    summary += `└─────────────────────────────────────────────────────────────────────────────┘\n`;

    for (const [modelName, cost] of Object.entries(models)) {
      summary += `\n  📊 ${modelName}\n`;
      summary += `  ─────────────────────────────────────────────────────────────────────────\n`;

      if (Array.isArray(cost)) {
        // Tiered pricing
        summary += `  ${'Tier'.padEnd(20)} ${'Prompt'.padEnd(25)} Completion\n`;
        summary += `  ${'─'.repeat(20)} ${'─'.repeat(25)} ${'─'.repeat(25)}\n`;

        cost.forEach((tier, index) => {
          const tierLabel = tier.upTo === Number.POSITIVE_INFINITY 
            ? 'Above threshold' 
            : `≤ ${tier.upTo.toLocaleString()} tokens`;
          
          const promptPrice = (1000000 / tier.promptTokensPerDollar).toFixed(2);
          const completionPrice = (1000000 / tier.completionTokensPerDollar).toFixed(2);
          
          summary += `  ${tierLabel.padEnd(20)} $${promptPrice}/1M (${tier.promptTokensPerDollar.toLocaleString()} t/$)`.padEnd(46);
          summary += ` $${completionPrice}/1M (${tier.completionTokensPerDollar.toLocaleString()} t/$)\n`;
        });
      } else {
        // Simple pricing
        const promptPrice = (1000000 / cost.promptTokensPerDollar).toFixed(2);
        const completionPrice = (1000000 / cost.completionTokensPerDollar).toFixed(2);

        summary += `  Prompt:     $${promptPrice}/1M tokens → ${cost.promptTokensPerDollar.toLocaleString()} tokens per dollar\n`;
        summary += `  Completion: $${completionPrice}/1M tokens → ${cost.completionTokensPerDollar.toLocaleString()} tokens per dollar\n`;
      }
    }
  }

  summary += '\n';
  return summary;
}

/**
 * Main function
 */
function main() {
  const configPath = path.join(__dirname, 'pricing-config.json');
  const outputPath = path.join(__dirname, 'pricing-output.ts');

  console.log('🔄 Converting pricing configuration...\n');

  // Read JSON file
  const jsonContent = fs.readFileSync(configPath, 'utf8');
  const config = JSON.parse(jsonContent) as PricingConfig;

  // Convert pricing
  const converted = convertPricing(config);

  // Generate TypeScript output
  const tsOutput = formatAsTypeScript(converted);

  // Write to file
  fs.writeFileSync(outputPath, tsOutput);

  // Generate and display summary
  const summary = generateSummary(converted);
  console.log(summary);

  console.log(`✅ Conversion complete!`);
  console.log(`📄 TypeScript output written to: ${outputPath}`);
  console.log(`\n💡 Copy the generated code into your llm.config.ts file\n`);
}

main();
