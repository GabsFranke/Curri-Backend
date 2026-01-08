# Models Config Module

This module provides a public API endpoint that serves the available LLM model configuration to the frontend.

## Endpoint

**GET** `/models-config`

Returns an array of available models based on the backend's LLM configuration.

### Response Format

```json
[
  {
    "id": "gpt-5-mini",
    "name": "GPT-5 Mini",
    "provider": "openai",
    "providerName": "OpenAI",
    "description": "Lightning-fast responses with solid accuracy",
    "costLabel": "Cheap",
    "category": "fast",
    "isDefault": true,
    "isRecommended": true,
    "useFor": "Quick responses, general tasks, and everyday use"
  },
  {
    "id": "gpt-5",
    "name": "GPT-5",
    "provider": "openai",
    "providerName": "OpenAI",
    "description": "Top-tier reasoning and comprehensive understanding",
    "costLabel": "Expensive",
    "category": "quality",
    "isDefault": true,
    "isRecommended": true,
    "useFor": "Complex analysis, detailed content, and critical tasks"
  }
]
```

## Architecture

The configuration is **modular** and **dynamic**.
-   **Main Entry**: `llm.config.ts` (Aggregates providers).
-   **Definitions**: `providers/*.ts` (One file per provider).
-   **Registry**: A dynamic list of `ProviderAdapter`s in `llm.config.ts`.

### Adding a New Model
1.  Open the relevant provider file (e.g., `src/models-config/providers/openai.ts`).
2.  Define the new model using the `ModelDefinition` interface.
3.  Add it to the `models` array in `createProviderSettings`.

### Adding a New Provider
1.  Create a new file in `src/models-config/providers/`.
2.  Define your models and settings.
3.  Export a `ProviderAdapter` that implements `isEnabled()`, `getConfig()`, and `getCosts()`.
4.  Import the adapter in `src/models-config/llm.config.ts` and add it to the `PROVIDER_ADAPTERS` list.

## Features

-   **Dynamic Configuration**: Only returns models for providers that have valid API keys configured.
-   **Single Source of Truth**: Models are defined once (ID, Cost, Metadata) and propagated everywhere.
-   **No Authentication Required**: Public endpoint for frontend access.

## Usage

### Frontend Integration

The frontend consumes this configuration through a custom hook that provides convenient access to model data:

```typescript
import { useModelConfig } from '@/hooks/useModelConfig';

function MyComponent() {
  const {
    models,              // All available models
    isLoading,           // Loading state
    error,               // Error state
    getFastModels,       // Get models in 'fast' category
    getQualityModels,    // Get models in 'quality' category
    getDefaultFastModel, // Get default fast model
    getDefaultQualityModel, // Get default quality model
    getRecommendedModels, // Get only recommended models
  } = useModelConfig();

  // Auto-select defaults for different use cases
  const defaultFast = getDefaultFastModel();
  const defaultQuality = getDefaultQualityModel();

  // Show only recommended models in UI
  const recommended = getRecommendedModels();

  return (
    <div>
      {isLoading && <p>Loading models...</p>}
      {error && <p>Error: {error}</p>}
      {models.map(model => (
        <div key={model.id}>
          <h3>{model.name}</h3>
          <p>{model.description}</p>
          <span>{model.costLabel}</span>
        </div>
      ))}
    </div>
  );
}
```

### Model Selection Patterns

**For Chat Interfaces:**
```typescript
const [selectedModel, setSelectedModel] = useState<string>();
const { getDefaultFastModel } = useModelConfig();

useEffect(() => {
  // Auto-select default fast model on mount
  const defaultModel = getDefaultFastModel();
  if (defaultModel) {
    setSelectedModel(defaultModel.id);
  }
}, [getDefaultFastModel]);
```

**For Quality-Focused Tasks:**
```typescript
const { getDefaultQualityModel } = useModelConfig();

const handleComplexTask = async () => {
  const qualityModel = getDefaultQualityModel();
  // Use quality model for CV generation, detailed analysis, etc.
  await generateCV({ modelId: qualityModel?.id });
};
```

**Filtering by Category:**
```typescript
const { getFastModels, getQualityModels } = useModelConfig();

// Show fast models for quick responses
const fastOptions = getFastModels();

// Show quality models for detailed work
const qualityOptions = getQualityModels();
```
