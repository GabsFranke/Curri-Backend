import { SubscriptionTier } from '@prisma/client';

export class DetailedTemplateDto {
  id: string;
  name: string;
  description: string | null;
  html_template: string;
  style_variables: Record<string, unknown>; // Represents the JSON object from Prisma's JsonValue
  base_css: string;
  preview_image_url: string | null;
  required_tier: SubscriptionTier;
  created_at: Date;
  updated_at: Date;
}
