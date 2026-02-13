/**
 * Calculate similarity between two strings using Levenshtein distance
 * Returns a value between 0 (completely different) and 1 (identical)
 */
export function calculateSimilarity(str1: string, str2: string): number {
  // Handle edge cases
  if (str1 === str2) return 1;
  if (str1.length === 0 || str2.length === 0) return 0;

  // Normalize strings: lowercase and trim whitespace
  const s1 = str1.toLowerCase().trim();
  const s2 = str2.toLowerCase().trim();

  if (s1 === s2) return 1;

  // For very long strings, use a sampling approach for efficiency
  const maxLength = 2000;
  const sample1 = s1.length > maxLength ? s1.substring(0, maxLength) : s1;
  const sample2 = s2.length > maxLength ? s2.substring(0, maxLength) : s2;

  // Calculate Levenshtein distance
  const matrix: number[][] = [];
  const len1 = sample1.length;
  const len2 = sample2.length;

  // Initialize matrix
  for (let i = 0; i <= len1; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= len2; j++) {
    matrix[0][j] = j;
  }

  // Fill matrix
  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = sample1[i - 1] === sample2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1, // deletion
        matrix[i][j - 1] + 1, // insertion
        matrix[i - 1][j - 1] + cost,
      );
    }
  }

  // Convert distance to similarity (0-1 scale)
  const distance = matrix[len1][len2];
  const maxLen = Math.max(len1, len2);
  return 1 - distance / maxLen;
}
