import { DEFAULT_LLM_SETTINGS } from '../src/models-config/llm.config';
import { Decimal } from '@prisma/client/runtime/library';

interface CostResult {
  provider: string;
  model: string;
  displayName: string;
  costLabel: string;
  tokens: number;
  promptTokens: number;
  completionTokens: number;
  costsByMarkup: Map<number, { cents: string; dollars: string }>;
}

/**
 * Calculate cost directly from pricing config
 */
function calculateCostDirectly(
  modelName: string,
  promptTokens: number,
  completionTokens: number,
  providerSettings: any,
  markupPercentage: number = 0,
): { base: Decimal; withMarkup: Decimal } {
  const modelCosts = providerSettings.costs[modelName];

  if (!modelCosts) {
    throw new Error(`No cost information found for model: ${modelName}`);
  }

  let promptTPD: number;
  let completionTPD: number;

  if (Array.isArray(modelCosts)) {
    // Tiered pricing
    const tier = modelCosts.find((t: any) => promptTokens <= t.upTo);
    if (!tier) {
      throw new Error(`No suitable pricing tier found for ${modelName}`);
    }
    promptTPD = tier.promptTokensPerDollar;
    completionTPD = tier.completionTokensPerDollar;
  } else {
    // Simple pricing
    promptTPD = modelCosts.promptTokensPerDollar;
    completionTPD = modelCosts.completionTokensPerDollar;
  }

  // Calculate base cost in dollars
  const promptCostDollars = new Decimal(promptTokens).dividedBy(promptTPD);
  const completionCostDollars = new Decimal(completionTokens).dividedBy(
    completionTPD,
  );
  const baseCostDollars = promptCostDollars.plus(completionCostDollars);

  // Apply markup
  const markupMultiplier = new Decimal(1).plus(
    new Decimal(markupPercentage).dividedBy(100),
  );
  const totalCostDollars = baseCostDollars.times(markupMultiplier);

  // Convert to cents
  return {
    base: baseCostDollars.times(100).toDecimalPlaces(4),
    withMarkup: totalCostDollars.times(100).toDecimalPlaces(4),
  };
}

function calculateModelCosts() {
  const tokenAmounts = [5000, 10000, 20000, 25000, 30000, 50000, 75000, 100000];
  const markupPercentages = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90];
  const promptSplits = [
    { label: '60/40', prompt: 0.6, completion: 0.4 },
    { label: '80/20', prompt: 0.8, completion: 0.2 },
  ];

  console.log(
    '\n╔════════════════════════════════════════════════════════════════════════════╗',
  );
  console.log(
    '║                        MODEL COST CALCULATOR                               ║',
  );
  console.log(
    '╚════════════════════════════════════════════════════════════════════════════╝\n',
  );

  for (const split of promptSplits) {
    console.log(
      `\n${'='.repeat(80)}\n  ${split.label} SPLIT (${split.prompt * 100}% Prompt / ${split.completion * 100}% Completion)\n${'='.repeat(80)}`,
    );

    const results: CostResult[] = [];

    // Calculate for all markups
    for (const [_providerKey, providerSettings] of Object.entries(
      DEFAULT_LLM_SETTINGS,
    )) {
      const providerName = providerSettings.providerName;
      const modelNames = Object.keys(providerSettings.costs);

      for (const modelName of modelNames) {
        const metadata = providerSettings.metadata[modelName];

        for (const totalTokens of tokenAmounts) {
          const promptTokens = Math.ceil(totalTokens * split.prompt);
          const completionTokens = Math.ceil(totalTokens * split.completion);

          // Calculate costs for all markup percentages
          const costsByMarkup = new Map<
            number,
            { cents: string; dollars: string }
          >();

          for (const markup of markupPercentages) {
            const costs = calculateCostDirectly(
              modelName,
              promptTokens,
              completionTokens,
              providerSettings,
              markup,
            );

            costsByMarkup.set(markup, {
              cents: costs.withMarkup.toFixed(4),
              dollars: costs.withMarkup.dividedBy(100).toFixed(6),
            });
          }

          results.push({
            provider: providerName,
            model: modelName,
            displayName: metadata?.name || modelName,
            costLabel: metadata?.costLabel || 'Unknown',
            tokens: totalTokens,
            promptTokens,
            completionTokens,
            costsByMarkup,
          });
        }
      }
    }

    // Group results by provider
    const groupedByProvider = results.reduce(
      (acc, result) => {
        if (!acc[result.provider]) {
          acc[result.provider] = {};
        }
        if (!acc[result.provider][result.model]) {
          acc[result.provider][result.model] = [];
        }
        acc[result.provider][result.model].push(result);
        return acc;
      },
      {} as Record<string, Record<string, CostResult[]>>,
    );

    // Print results with base cost and 20% markup
    for (const [provider, models] of Object.entries(groupedByProvider)) {
      console.log(
        `\n┌─────────────────────────────────────────────────────────────────────────────┐`,
      );
      console.log(`│ ${provider.padEnd(75)} │`);
      console.log(
        `└─────────────────────────────────────────────────────────────────────────────┘`,
      );

      for (const [_modelName, costs] of Object.entries(models)) {
        const firstCost = costs[0];
        console.log(`\n  📊 ${firstCost.displayName} (${firstCost.costLabel})`);
        console.log(
          `  ─────────────────────────────────────────────────────────────────────────`,
        );

        // Header row
        let header = `  ${'Tokens'.padEnd(10)} ${'Prompt'.padEnd(10)} ${'Compl.'.padEnd(10)}`;
        for (const markup of markupPercentages) {
          const label = markup === 0 ? 'Base' : `${markup}%`;
          header += ` ${label.padEnd(10)}`;
        }
        console.log(header);

        // Separator row
        let separator = `  ${'─'.repeat(10)} ${'─'.repeat(10)} ${'─'.repeat(10)}`;
        for (let i = 0; i < markupPercentages.length; i++) {
          separator += ` ${'─'.repeat(10)}`;
        }
        console.log(separator);

        // Data rows
        for (const cost of costs) {
          let row = `  ${cost.tokens.toLocaleString().padEnd(10)} ${cost.promptTokens.toLocaleString().padEnd(10)} ${cost.completionTokens.toLocaleString().padEnd(10)}`;

          for (const markup of markupPercentages) {
            const markupCost = cost.costsByMarkup.get(markup);
            if (markupCost) {
              row += ` $${markupCost.dollars.padEnd(9)}`;
            }
          }

          console.log(row);
        }
      }
    }

    // Print comparison table at 100k tokens
    console.log(
      '\n\n╔════════════════════════════════════════════════════════════════════════════╗',
    );
    console.log(
      '║                    COST COMPARISON (100k tokens)                           ║',
    );
    console.log(
      '╚════════════════════════════════════════════════════════════════════════════╝\n',
    );

    const hundredKResults = results.filter((r) => r.tokens === 100000);
    const baseCost0 = hundredKResults[0]?.costsByMarkup.get(0);
    if (baseCost0) {
      hundredKResults.sort(
        (a, b) =>
          parseFloat(a.costsByMarkup.get(0)!.cents) -
          parseFloat(b.costsByMarkup.get(0)!.cents),
      );
    }

    console.log(
      `  ${'Model'.padEnd(30)} ${'Provider'.padEnd(18)} ${'Base ($)'.padEnd(12)} 20% ($)`,
    );
    console.log(
      `  ${'─'.repeat(30)} ${'─'.repeat(18)} ${'─'.repeat(12)} ${'─'.repeat(12)}`,
    );

    hundredKResults.forEach((result, index) => {
      const modelStr = result.displayName.padEnd(30);
      const providerStr = result.provider.padEnd(18);
      const baseCost = result.costsByMarkup.get(0);
      const markup20Cost = result.costsByMarkup.get(20);
      const baseDollarsStr = baseCost
        ? baseCost.dollars.padEnd(12)
        : 'N/A'.padEnd(12);
      const dollarsStr = markup20Cost ? markup20Cost.dollars : 'N/A';

      const medal =
        index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : '  ';
      console.log(
        `  ${medal} ${modelStr} ${providerStr} ${baseDollarsStr} ${dollarsStr}`,
      );
    });
  }

  console.log('\n');
}

calculateModelCosts();
