import type { ModelGroup, ThinkingLevel } from '../types';

export class ModelConfigDto {
  id: string; // Model identifier (e.g., "gpt-5-mini")
  name: string; // Display name
  provider: string; // Provider ID (e.g., "openai")
  providerName: string; // Provider display name
  category: ModelGroup;
  isDefault?: boolean; // Whether this is the default model for its category
  maxContextLength: number; // Maximum context window size in tokens
  supportsMedia?: boolean; // Whether this model supports image/PDF inputs
  thinking?: { levels: ThinkingLevel[]; default: ThinkingLevel }; // Absent when the model has no thinking control
}
