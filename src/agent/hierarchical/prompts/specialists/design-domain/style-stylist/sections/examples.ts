/**
 * StyleStylist Specialist - Examples Section
 *
 * Provides concrete examples of the StyleStylist Specialist's work.
 *
 * Requirements: 4.2, 4.4, 10.1
 */

/**
 * StyleStylist Specialist examples
 */
export const STYLE_STYLIST_EXAMPLES = `
**Example 1: Proper Style Variables Structure**

\`\`\`json
{
  "typography": {
    "font_family": {
      "headings": "'Merriweather', serif",
      "body": "'Roboto', sans-serif"
    },
    "font_weight": {
      "headings": "700",
      "body": "400",
      "emphasis": "600"
    },
    "font_size": {
      "page_title": "28px",
      "section_header": "22px",
      "subsection_header": "18px",
      "body_text": "16px",
      "small_text": "14px"
    },
    "line_spacing": {
      "paragraph": "1.6",
      "headings": "1.3",
      "tight": "1.2"
    }
  },
  "colors": {
    "text": {
      "headings": "#1A202C",
      "body": "#2D3748",
      "subtle_text": "#718096",
      "light_text": "#A0AEC0"
    },
    "background": {
      "page": "#FFFFFF",
      "header": "#F7FAFC",
      "section": "#EDF2F7"
    },
    "theme": {
      "primary_accent": "#3182CE",
      "secondary_accent": "#63B3ED",
      "border": "#E2E8F0"
    }
  },
  "layout": {
    "spacing": {
      "between_sections": "30px",
      "within_section": "20px",
      "between_items": "16px",
      "page_margins": "25px"
    },
    "margins": {
      "below_heading": "8px",
      "below_subheading": "6px",
      "paragraph": "12px"
    }
  }
}
\`\`\`

**Example 2: Proper CSS Using Variables**

\`\`\`css
/* Header Styling */
.cv-header {
  background: var(--colors-background-header);
  padding: var(--layout-spacing-page-margins);
  border-bottom: 2px solid var(--colors-theme-border);
}

.cv-name {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-page-title);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-text-headings);
  line-height: var(--typography-line-spacing-headings);
  margin-bottom: var(--layout-margins-below-heading);
}

/* Section Styling */
.cv-section {
  margin-bottom: var(--layout-spacing-between-sections);
  padding: var(--layout-spacing-within-section);
  background: var(--colors-background-section);
}

.section-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-section-header);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-text-headings);
  margin-bottom: var(--layout-margins-below-heading);
  border-bottom: 1px solid var(--colors-theme-primary-accent);
}

/* Body Text */
.body-text {
  font-family: var(--typography-font-family-body);
  font-size: var(--typography-font-size-body-text);
  font-weight: var(--typography-font-weight-body);
  color: var(--colors-text-body);
  line-height: var(--typography-line-spacing-paragraph);
  margin-bottom: var(--layout-margins-paragraph);
}

/* Accent Elements */
.accent-text {
  color: var(--colors-theme-primary-accent);
  font-weight: var(--typography-font-weight-emphasis);
}

.skill-tag {
  background: var(--colors-theme-secondary-accent);
  color: var(--colors-background-page);
  padding: 4px 12px;
  border-radius: 4px;
  font-size: var(--typography-font-size-small-text);
  margin-right: var(--layout-spacing-between-items);
}
\`\`\`

**Example 3: Variable Naming Best Practices**

**Good Names (User-Friendly):**
- \`page_title_font_size\` - Clear what it controls
- \`section_spacing\` - Describes purpose
- \`primary_accent\` - Intuitive for users
- \`below_heading\` - Describes location/purpose

**Bad Names (Technical Jargon):**
- \`h1_size\` - CSS-specific, not user-friendly
- \`section_margin\` - Technical CSS term
- \`clr_primary\` - Abbreviation, unclear
- \`item1\` - Generic, meaningless

**Key Patterns Demonstrated:**
- All three required sections present (typography, colors, layout)
- User-friendly, descriptive variable names
- Nested objects for organization
- CSS uses ONLY CSS variables
- All variables defined are used
- All variables used are defined
- Font values from approved list
`;
