# Models Config Module

This module provides a public API endpoint that serves the available LLM model configuration to the frontend.

## Endpoint

**GET** `/models-config`

Returns an array of available models based on the backend's LLM configuration, one entry per configured model.

### Model levels

Each provider has up to three levels, keyed by `category`:

| Key | Shown to users as | Providers |
|-----|-------------------|-----------|
| `fast` | Fast | every provider |
| `quality` | Standard | every provider |
| `best` | Best | only the Claude providers (`bedrock`, `anthropic`), Claude Opus 5.5 |

A provider with no best model emits no `best` entry. The internal key stays `quality` for the Standard level.

The agent request (`model_group` in `InvokeAgentDto`) accepts `fast`, `quality` or `best`. When `best` is requested from a provider that has no best model (GLM, OpenAI, Gemini, Ollama, or the GLM quota fallback provider), `LlmProxyService.getChatModel` logs a warning and uses that provider's quality model.

### Response Format

```json
[
  {
    "id": "us.anthropic.claude-sonnet-5-5",
    "name": "Claude Sonnet",
    "provider": "bedrock",
    "providerName": "AWS Bedrock",
    "category": "quality",
    "isDefault": false,
    "maxContextLength": 200000,
    "supportsMedia": true,
    "thinking": { "levels": ["off", "low", "medium", "high", "xhigh", "max"], "default": "high" }
  },
  {
    "id": "us.anthropic.claude-opus-5-5",
    "name": "Claude Opus",
    "provider": "bedrock",
    "providerName": "AWS Bedrock",
    "category": "best",
    "isDefault": false,
    "maxContextLength": 200000,
    "supportsMedia": true,
    "thinking": { "levels": ["low", "medium", "high", "xhigh", "max"], "default": "high" }
  }
]
```

`thinking` is absent for models without a thinking control. Opus 5.5 cannot turn thinking off, so it has no `off` level.

## Architecture

The configuration is **modular** and **dynamic**.
-   **Main Entry**: `llm.config.ts` (Aggregates providers).
-   **Definitions**: `providers/*.ts` (One file per provider).
-   **Registry**: A dynamic list of `ProviderAdapter`s in `llm.config.ts`.

### Adding a New Model
1.  Open the relevant provider file (e.g., `src/models-config/providers/openai.ts`).
2.  Define the new model using the `ModelDefinition` interface.
3.  Add it to the `models` array in `createProviderSettings`.
4.  Register it as `defaultFast`, `defaultQuality` or (optional) `defaultBest`.

Each level can be overridden with `<PROVIDER>_FAST_MODEL_NAME`, `<PROVIDER>_QUALITY_MODEL_NAME` and, for the Claude providers, `<PROVIDER>_BEST_MODEL_NAME`.

### Adding a New Provider
1.  Create a new file in `src/models-config/providers/`.
2.  Define your models and settings.
3.  Export a `ProviderAdapter` that implements `isEnabled()`, `getConfig()`, and `getCosts()`.
4.  Import the adapter in `src/models-config/llm.config.ts` and add it to the `PROVIDER_ADAPTERS` list.

## Features

-   **Dynamic Configuration**: Only returns models for providers that have valid API keys configured.
-   **Single Source of Truth**: Models are defined once (ID, Cost, Metadata) and propagated everywhere.
-   **No Authentication Required**: Public endpoint for frontend access.
