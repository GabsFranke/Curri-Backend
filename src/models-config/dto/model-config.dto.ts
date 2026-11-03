import type { ThinkingLevel } from '../types';

export class ModelConfigDto {
  id: string; // Model identifier (e.g., "gpt-5-mini")
  name: string; // Display name
  provider: string; // Provider ID (e.g., "openai")
  providerName: string; // Provider display name
  description: string;
  costLabel: 'Very Cheap' | 'Cheap' | 'Moderate' | 'Expensive' | 'Premium';
  category: 'fast' | 'quality' | 'other'; // 'other' for additional models beyond fast/quality
  isDefault?: boolean; // Whether this is the default model for its category
  isRecommended?: boolean; // Whether this model is recommended
  useFor?: string; // What this model is best suited for
  maxContextLength: number; // Maximum context window size in tokens
  supportsMedia?: boolean; // Whether this model supports image/PDF inputs
  thinking?: { levels: ThinkingLevel[]; default: ThinkingLevel }; // Absent when the model has no thinking control
}
