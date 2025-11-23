/**
 * Section Composition Helper
 *
 * Utilities for composing prompt sections from multiple components.
 * This allows building sections from shared, tier-specific, and
 * agent-specific components.
 */

/**
 * Composes a section from multiple components
 *
 * Takes an array of component strings and combines them into a single
 * section, filtering out undefined/null values and joining with double
 * newlines for proper spacing.
 *
 * @param components - Array of component strings to combine
 * @returns Combined section content
 *
 * @example
 * composeSection([
 *   SHARED_IDENTITY,
 *   SPECIALIST_IDENTITY,
 *   CV_CONTENT_IDENTITY
 * ])
 * // Returns all three components joined with double newlines
 */
export function composeSection(
  components: (string | undefined | null)[],
): string {
  return components
    .filter((component): component is string => {
      return component !== undefined && component !== null && component !== '';
    })
    .join('\n\n');
}
