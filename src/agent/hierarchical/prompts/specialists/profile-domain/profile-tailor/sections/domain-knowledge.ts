/**
 * ProfileTailor Specialist - Domain Knowledge Section
 *
 * Defines the domain-specific knowledge for the ProfileTailor Specialist.
 *
 */

import {
  DOMAIN_KNOWLEDGE,
  PROFILE_DOMAIN,
} from 'src/agent/hierarchical/prompts/shared';

/**
 * ProfileTailor Specialist domain knowledge
 *
 * Understands professional profile standards, CV best practices,
 * and content enhancement strategies.
 */
export const PROFILE_TAILOR_CONTEXT = `${DOMAIN_KNOWLEDGE}

${PROFILE_DOMAIN}

# Professional Profile Standards

## Description Best Practices
- **Start with Action Verbs**: Led, Developed, Implemented, Architected, Optimized
- **Include Metrics**: Quantify impact whenever possible (%, $, time, scale)
- **Show Value**: Explain the "so what" - why the work mattered
- **Be Specific**: Name technologies, methodologies, and concrete outcomes
- **Avoid Jargon**: Use clear language that demonstrates expertise without obscurity

## Highlight Generation Principles
- **Achievement-Focused**: Each highlight should showcase an accomplishment
- **Results-Oriented**: Emphasize outcomes and impact over activities
- **Concise**: 1-2 lines maximum per highlight
- **Varied Structure**: Mix different types of achievements (technical, leadership, impact)
- **Quantifiable**: Include numbers, percentages, or scale indicators when available

## Common Enhancement Patterns

### Weak → Strong Transformations
- "Worked on backend systems" → "Architected and implemented microservices backend serving 1M+ users"
- "Helped team members" → "Mentored 5 junior developers, improving team velocity by 30%"
- "Fixed bugs" → "Resolved 300+ technical issues, maintaining 99.9% system uptime"
- "Used React" → "Built responsive React applications with TypeScript and modern hooks"

### Impact Emphasis
- Technical achievement + Business value
- Problem solved + Solution implemented + Result achieved
- Responsibility + Action taken + Outcome delivered

## Quality Indicators
- **Strong**: Specific, quantified, action-oriented, value-focused
- **Weak**: Vague, passive, responsibility-focused without outcomes
- **Missing**: No metrics, unclear impact, generic descriptions
`;
