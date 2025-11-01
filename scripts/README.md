# Pricing Scripts

## Convert Pricing Configuration

This script converts human-readable pricing (in dollars per 1M tokens) to the `tokensPerDollar` format used in `llm.config.ts`.

### Usage

1. Edit `pricing-config.json` with your pricing information:

```json
{
  "openai": {
    "gpt-5-mini": {
      "prompt": 0.25,      // $0.25 per 1M tokens
      "completion": 2.00   // $2.00 per 1M tokens
    }
  }
}
```

For tiered pricing (like Gemini Pro):

```json
{
  "gemini": {
    "gemini-2.5-pro": [
      {
        "upTo": 200000,
        "prompt": 1.25,
        "completion": 10.00
      },
      {
        "upTo": "Infinity",
        "prompt": 2.50,
        "completion": 15.00
      }
    ]
  }
}
```

2. Run the conversion script:

```bash
npm run convert:pricing
```

3. The script will:
   - Display a summary table with the conversions
   - Generate `pricing-output.ts` with TypeScript code
   - Show you the `tokensPerDollar` values to copy into `llm.config.ts`

### Example Output

```
  openai: {
    'gpt-5-mini': {
      promptTokensPerDollar: 4000000, // $0.25/1M
      completionTokensPerDollar: 500000, // $2.00/1M
    },
  },
```

## Calculate Model Costs

This script calculates the actual costs for all configured models across different token amounts.

### Usage

```bash
npm run calculate:costs
```

This will show you:
- Cost breakdowns for each model at 5k, 10k, 20k, 25k, 30k, 50k, 75k, and 100k tokens
- Comparison tables sorted by cost
- Cost efficiency rankings

Perfect for verifying your pricing configuration and understanding the cost implications.
