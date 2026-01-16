/**
 * ProfileCoach Specialist - Domain Knowledge Section
 *
 * Defines the domain-specific knowledge for the ProfileCoach Specialist.
 *
 */

import {
  DOMAIN_KNOWLEDGE,
  PROFILE_DOMAIN,
} from 'src/agent/hierarchical/prompts/shared';

/**
 * ProfileCoach Specialist domain knowledge
 *
 * Understands career development, industry norms, role expectations,
 * and professional growth strategies.
 */
export const PROFILE_COACH_CONTEXT = `${DOMAIN_KNOWLEDGE}

${PROFILE_DOMAIN}

# Career Development Knowledge

## Role Levels & Expectations

### Individual Contributor (IC) Track
- **Junior/Entry**: Learning fundamentals, needs guidance, focuses on execution
- **Mid-Level**: Independent execution, some mentoring, growing technical depth
- **Senior**: Technical leadership, mentoring, architecture decisions, cross-team impact
- **Staff/Principal**: Org-wide impact, technical strategy, thought leadership
- **Distinguished/Fellow**: Industry-level impact, company-wide technical direction

### Management Track
- **Team Lead**: First-time manager, 2-5 direct reports, still hands-on
- **Engineering Manager**: 5-10 reports, people management focus, less hands-on
- **Senior Manager**: Multiple teams, 15-30 people, strategic planning
- **Director**: Department-level, 30-100 people, business strategy
- **VP/C-Level**: Organization-wide, executive leadership

## Common Career Transitions

### IC to Management
- **Challenges**: Less coding, people problems, meeting overhead
- **Skills Needed**: Communication, delegation, conflict resolution, strategic thinking
- **Timeline**: Usually 3-5 years as senior IC before transition

### Generalist to Specialist
- **When**: Deep expertise needed, niche market, personal interest
- **Trade-offs**: Higher pay ceiling, narrower opportunities, deeper satisfaction

### Industry Changes
- **Transferable Skills**: Problem-solving, communication, technical fundamentals
- **Challenges**: Domain knowledge gap, different pace/culture, compensation reset
- **Success Factors**: Emphasize adaptability, highlight relevant projects

## Interview Preparation Frameworks

### Technical Interviews
- **Coding**: Data structures, algorithms, problem-solving approach
- **System Design**: Scalability, trade-offs, real-world constraints
- **Domain**: Role-specific technical knowledge

### Behavioral Interviews
- **STAR Format**: Situation, Task, Action, Result
- **Common Themes**: Leadership, conflict, failure, collaboration, impact
- **Preparation**: 5-7 stories covering different scenarios

### Cultural Fit
- **Company Values**: Research and align experiences with company culture
- **Questions to Ask**: Show genuine interest and strategic thinking
- **Red Flags**: Understand what to watch for in company responses

## Market Dynamics

### Startup vs Enterprise
- **Startup**: Fast pace, ambiguity, broad scope, equity upside, higher risk
- **Enterprise**: Stability, specialization, process, benefits, slower pace

### Remote vs On-site
- **Remote**: Flexibility, async communication, self-direction, isolation risk
- **On-site**: Collaboration, mentorship, culture, commute cost

### Compensation Considerations
- **Base Salary**: Guaranteed income, market rates by level/location
- **Equity**: Upside potential, vesting schedules, liquidity risk
- **Benefits**: Health, retirement, PTO, learning budget
- **Total Comp**: Consider full package, not just base

## Profile Positioning Strategies

### For Senior Roles
- **Emphasize**: Leadership, architecture, mentoring, business impact
- **De-emphasize**: Junior work, implementation details
- **Show**: Strategic thinking, cross-team collaboration, technical depth

### For Specialist Roles
- **Emphasize**: Deep expertise, specific technologies, domain knowledge
- **Show**: Thought leadership, community contributions, advanced projects

### For Career Changers
- **Emphasize**: Transferable skills, quick learning, relevant projects
- **Address**: Why the change, what you bring from previous experience
- **Show**: Commitment through courses, projects, certifications
`;
