import type { StyleVariables } from './style-generation.service';;

/**
 * Page margins extracted from style variables
 */
export interface PageMargins {
  top: string;
  right: string;
  bottom: string;
  left: string;
}

/**
 * Extract page margins from style variables with sensible defaults.
 * This utility ensures consistent margin extraction across PDF generation and CSS generation.
 *
 * @param styleVariables Style variables containing page margin configuration
 * @returns PageMargins object with top, right, bottom, left values
 */
export function extractPageMargins(
  styleVariables: StyleVariables,
): PageMargins {
  const layout = styleVariables.layout as Record<string, unknown>;
  const pageSettings = (layout?.page as Record<string, unknown>) || {};

  return {
    top:
      (pageSettings.margin_top as string) ||
      (pageSettings.marginTop as string) ||
      '15mm',
    right:
      (pageSettings.margin_right as string) ||
      (pageSettings.marginRight as string) ||
      '15mm',
    bottom:
      (pageSettings.margin_bottom as string) ||
      (pageSettings.marginBottom as string) ||
      '15mm',
    left:
      (pageSettings.margin_left as string) ||
      (pageSettings.marginLeft as string) ||
      '15mm',
  };
}
