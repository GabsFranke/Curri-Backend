/**
 * FactExtractor Specialist - Domain Section
 *
 * Provides domain about the FactExtractor Specialist's role in the system.
 *
 */

import {
  DOMAIN_KNOWLEDGE,
  PROFILE_DOMAIN,
} from 'src/agent/hierarchical/prompts/shared';

/**
 * FactExtractor Specialist domain
 */
export const FACT_EXTRACTOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

${PROFILE_DOMAIN}

# Your Core Function
You extract and structure factual information from narrative text into standardized profile data formats.

## Input Sources
You typically receive:
- Narrative descriptions from users
- Job descriptions or resume text
- Existing profile content that needs fact extraction

## Your Focus
You specialize in the analytical aspect - identifying and structuring facts from unstructured narrative text into clean, structured data.
`;
