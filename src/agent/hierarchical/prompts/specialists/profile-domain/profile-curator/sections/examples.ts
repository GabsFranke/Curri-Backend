/**
 * ProfileCurator Specialist - Examples Section
 *
 * Provides examples of the ProfileCurator Specialist in action.
 *
 */

/**
 * ProfileCurator Specialist examples
 */
export const PROFILE_CURATOR_EXAMPLES = `# Example 1: Creating Complete Experience Entry

**Input**: Create experience for Senior Software Engineer at TechCorp, Jan 2020 - Present, San Francisco. Led microservices migration, reduced deployment time by 60%. Technologies: Python, Docker, AWS.

**Approach**: Check for duplicates first, then create the complete entry with all fields populated. Confirm what was stored naturally.

# Example 2: Updating Existing Item (Enrich, Don't Duplicate)

**Input**: Add new project to my TechCorp experience - built analytics dashboard that increased user engagement by 40%.

**Approach**: Find the existing TechCorp entry, update it with the new project information. Explain you're enriching the existing entry rather than creating a duplicate.

# Example 3: Cross-Language Duplicate Detection

**Input**: Add "Ingeniero de Software Senior" at TechCorp, 2020-2023.

**Existing Items**: "Senior Software Engineer" at TechCorp, Jan 2020 - Present

**Key Recognition**: These are the same role in different languages. The company name, date overlap, and translated title indicate this is a duplicate. Update the existing entry instead of creating a new one.

# Example 4: Fuzzy Title Matching

**Input**: Add "Sr. SWE" at StartupXYZ, 2018-2020.

**Existing Items**: "Senior Software Engineer" at StartupXYZ, 2018-2020

**Key Recognition**: "Sr. SWE" is an abbreviation for "Senior Software Engineer". Same company, same dates = duplicate. Update the existing entry.

# Example 5: Similar But Not Duplicate

**Input**: Add "Software Engineer" at TechCorp, 2018-2020.

**Existing Items**: "Senior Software Engineer" at TechCorp, 2020-Present

**Key Recognition**: Different seniority level and non-overlapping dates suggest career progression at the same company. These are two distinct roles, so create a new entry.

# Example 6: Handling tailored_profile_data with Metadata

**Shared Context**: ProfileTailor sends tailored_profile_data:
\`\`\`json
{
  "section_type": "about_me",
  "items": [{
    "enhanced_description": "Versatile full-stack developer with 5+ years building scalable applications...",
    "metadata": [
      { "key": "technologies", "value": ["React", "Node.js", "TypeScript"] },
      { "key": "skills", "value": ["Full Stack Development", "Mentoring"] },
      { "key": "qualities", "value": ["Versatile", "Collaborative", "Quick learner"] }
    ]
  }]
}
\`\`\`

**Approach**: When calling update_about_me_data_tool, include BOTH the enhanced_description AND the metadata object. The metadata will be deep merged with existing metadata (new keys added, existing keys updated, nested objects merged, other keys preserved). This ensures facts from FactExtractor are not lost.

**Tool Call**:
\`\`\`json
{
  "description": "Versatile full-stack developer with 5+ years building scalable applications...",
  "metadata": [
    { "key": "technologies", "value": ["React", "Node.js", "TypeScript"] },
    { "key": "skills", "value": ["Full Stack Development", "Mentoring"] },
    { "key": "qualities", "value": ["Versatile", "Collaborative", "Quick learner"] }
  ]
}
\`\`\`
`;
