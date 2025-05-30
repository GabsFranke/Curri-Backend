import { SubscriptionTier } from '@prisma/client';

export class DetailedTemplateDto {
  id: string;
  name: string;
  description: string | null;
  html_structure: string;
  css_styles: string;
  preview_image_url: string | null;
  required_tier: SubscriptionTier;
  created_at: Date;
  updated_at: Date;
}
