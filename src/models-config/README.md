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

### Field Descriptions

- **isDefault**: Indicates the default model for its category (fast/quality). Used for auto-selection when user hasn't chosen a model.
- **isRecommended**: Marks models that are recommended for general use. Displayed with a "Recommended" badge in the UI.
- **useFor**: Describes what the model is best suited for, helping users make informed choices.

## Features

- **Dynamic Configuration**: Only returns models for providers that have valid API keys configured
- **Single Source of Truth**: Backend configuration drives what's available to the frontend
- **No Authentication Required**: Public endpoint for easy access

## Architecture

The module reads from the centralized `llm.config.ts` configuration and transforms it into a frontend-friendly format. Model metadata (display names, descriptions, cost labels) is maintained in the backend configuration.

## Usage

Frontend components should use the `useModelConfig` hook to fetch and consume this data:

```typescript
import { useModelConfig } from '@/hooks/useModelConfig';

function MyComponent() {
  const {
    models,
    isLoading,
    error,
    getFastModels,
    getQualityModels,
    getDefaultFastModel,
    getDefaultQualityModel,
    getRecommendedModels,
  } = useModelConfig();
  
  // Auto-select defaults
  const defaultFast = getDefaultFastModel();
  const defaultQuality = getDefaultQualityModel();
  
  // Show only recommended models
  const recommended = getRecommendedModels();
}
```
