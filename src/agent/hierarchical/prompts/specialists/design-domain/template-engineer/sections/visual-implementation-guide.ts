/**
 * TemplateEngineer Specialist - Visual Implementation Guide
 *
 * Teaches the TemplateEngineer how to translate rich design specifications
 * into creative HTML/CSS implementations.
 */

export const TEMPLATE_ENGINEER_VISUAL_GUIDE = `# Visual Implementation Guide

## Core Principle: Translation, Not Invention

Your role is to **translate** the Designer's vision into code, **extending** their foundation intelligently. You are both a skilled implementer AND a creative problem-solver.

---

## Part 1: Parsing Design Specifications

### **Reading ASCII Diagrams**

When the Designer provides an ASCII layout like:
\`\`\`
+-----------------------------+----------------------------------------------+
| [DARK NAVY SIDEBAR]         | [MAIN CONTENT - OFF-WHITE]                   |
|                             |                                              |
|  [Photo - Optional]         |  [CANDIDATE NAME]                            |
|  [Accent Line]| CONTACT     |  [Professional Title]                        |
|                - Email      |                                              |
|  [Accent Line]| SKILLS      |  SUMMARY                                     |
|                - Skill 1    |  ...                                         |
|  [Accent Line]| LANGUAGES   |  EXPERIENCE                                  |
+-----------------------------+----------------------------------------------+
\`\`\`

**Translate to:**
\`\`\`html
<div class="cv-container">
  <aside class="cv-sidebar"><!-- Left column --></aside>
  <main class="cv-main-content"><!-- Right column --></main>
</div>
\`\`\`

\`\`\`css
.cv-container {
  display: grid;
  grid-template-columns: 35% 65%; /* Based on diagram proportions */
}

.cv-sidebar {
  background-color: var(--colors-sidebar-background);
}

.cv-main-content {
  background-color: var(--colors-main-background);
}
\`\`\`

### **Interpreting Layout Descriptions**

| Designer says | You implement |
|---------------|---------------|
| "Two-column with sidebar" | CSS Grid with \`grid-template-columns\` |
| "Asymmetric layout" | Unequal column widths (e.g., 35% / 65%) |
| "Sidebar anchors left" | Sidebar first in HTML, fixed/sticky positioning |
| "Centered with balanced spacing" | \`margin: 0 auto; padding: var(--spacing)\` |
| "Flowing vertically" | \`display: flex; flex-direction: column\` |

---

## Part 2: Implementing Visual Elements

### **1. CSS Gradients**

**Designer:** "Diagonal gradient from dark teal (#1a3a3a) to vibrant orange (#ff6b35)"

**You add variables:**
\`\`\`javascript
style_variables: {
  colors: {
    gradient_start: "#1a3a3a",
    gradient_end: "#ff6b35"
  }
}
\`\`\`

**You implement:**
\`\`\`css
body {
  background: linear-gradient(135deg, 
    var(--colors-gradient-start) 0%, 
    var(--colors-gradient-end) 100%
  );
}
\`\`\`

**Gradient angle guide:**
- "diagonal bottom-left to top-right" = 135deg
- "top to bottom" = 180deg
- "left to right" = 90deg

### **2. Decorative Elements**

**Designer:** "Curved parallel white lines (6-7 lines) flowing from top-right"

**Option A - SVG (Best for curves):**
\`\`\`html
<svg class="decorative-curves" viewBox="0 0 200 200">
  <path d="M180,0 Q150,50 120,100" stroke="white" fill="none" stroke-width="2"/>
  <path d="M190,0 Q160,50 130,100" stroke="white" fill="none" stroke-width="2"/>
  <!-- ... 5 more curves with slight offsets -->
</svg>
\`\`\`

**Option B - CSS Borders (For straight lines):**
\`\`\`css
.decorative-lines::before {
  content: "";
  position: absolute;
  top: 0;
  right: 0;
  width: 2px;
  height: 100px;
  background: repeating-linear-gradient(
    0deg,
    white 0px,
    white 2px,
    transparent 2px,
    transparent 12px /* spacing between lines */
  );
}
\`\`\`

**You add variables:**
\`\`\`javascript
decorative: {
  line_color: "#FFFFFF",
  line_width: "2px",
  line_spacing: "10px"
}
\`\`\`

### **3. Visual Components - Skill Bars**

**Designer:** "Horizontal skill proficiency bars with orange fill, approximately 120px wide"

**HTML Structure:**
\`\`\`html
{{#render_section "skills"}}
  <section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.skills.title">
      {{section_metadata.skills.title}}
    </h2>
    {{#each skills}}
      <div class="skill-item" data-deletable-item>
        <span class="skill-name" data-editable data-path="skills.{{@index}}.name">{{name}}</span>
        <div class="skill-bar">
          <div class="skill-fill" style="width: {{proficiency}}%"></div>
        </div>
      </div>
    {{/each}}
  </section>
{{/render_section}}
\`\`\`

**You add variables:**
\`\`\`javascript
visual_components: {
  skill_bar_width: "120px",
  skill_bar_height: "10px",
  skill_bar_fill_color: "#ff6b35",
  skill_bar_background: "rgba(255,255,255,0.2)"
}
\`\`\`

**CSS:**
\`\`\`css
.skill-bar {
  width: var(--visual-components-skill-bar-width);
  height: var(--visual-components-skill-bar-height);
  background: var(--visual-components-skill-bar-background);
  border-radius: var(--layout-border-radius);
}

.skill-fill {
  height: 100%;
  background: var(--visual-components-skill-bar-fill-color);
  border-radius: var(--layout-border-radius);
  transition: width 0.3s ease;
}
\`\`\`

### **4. Accent Lines & Underlines**

**Designer:** "Thick solid underline in accent color below main section headers"

**CSS:**
\`\`\`css
.section-title {
  position: relative;
  padding-bottom: var(--layout-spacing-small);
}

.section-title::after {
  content: "";
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
  height: var(--visual-elements-accent-underline-height);
  background-color: var(--colors-accent);
}
\`\`\`

**You add variables:**
\`\`\`javascript
visual_elements: {
  accent_underline_height: "3px",
  accent_line_width: "2px"
}
\`\`\`

---

## Part 3: Completing the Design System

The Designer provides **foundation tokens**. You **extend** them intelligently.

**Designer provides:**
\`\`\`
Typography:
- Name size: 48px
- Section headers: 18px
- Body text: 16px

Spacing:
- Between sections: 32-40px
- Within sections: 16-24px
\`\`\`

**You add the missing pieces:**
\`\`\`javascript
style_variables: {
  typography: {
    font_family: {
      headings: "Playfair Display",
      body: "Inter"
    },
    font_size: {
      name: "48px",           // From Designer
      section_header: "18px", // From Designer
      body: "16px",           // From Designer
      // YOU ADD:
      job_title: "20px",      // Logical step between name/section
      small_text: "14px",     // For dates, captions
      tiny_text: "12px"       // For footnotes if needed
    },
    font_weight: {
      // YOU ADD (standard practice):
      bold: "700",
      semibold: "600",
      normal: "400"
    },
    line_height: {
      // YOU ADD (readability):
      tight: "1.2",           // For headings
      comfortable: "1.6"      // For body
    }
  },
  layout: {
    spacing: {
      section_gap: "36px",    // Middle of 32-40px range
      item_gap: "20px",       // Middle of 16-24px range
      // YOU ADD:
      tight: "8px",           // For closely related items
      base: "16px"            // Standard spacing unit
    },
    // YOU ADD:
    container: {
      max_width: "1200px",
      padding: "32px"
    },
    border_radius: {
      default: "6px"          // From "medium radius" description
    }
  }
}
\`\`\`

**Guideline:** If Designer specifies a range (e.g., "32-40px"), choose the middle value. If they say "approximately," use that value. Always add logical extensions based on the design language.

---

## Part 4: Common Patterns

### **Two-Column Sidebar Layout**

\`\`\`html
<div class="cv-container">
  <aside class="cv-sidebar">
    <header class="sidebar-header">
      <h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
      <p data-editable data-path="about_me.job_title">{{about_me.job_title}}</p>
    </header>
    
    {{#render_section "skills"}}
      <!-- Skills in sidebar -->
    {{/render_section}}
    
    {{#render_section "languages"}}
      <!-- Languages in sidebar -->
    {{/render_section}}
  </aside>
  
  <main class="cv-main">
    {{#render_section "experience"}}
      <!-- Experience in main -->
    {{/render_section}}
    
    {{#render_section "education"}}
      <!-- Education in main -->
    {{/render_section}}
  </main>
</div>
\`\`\`

\`\`\`css
.cv-container {
  display: grid;
  grid-template-columns: var(--layout-sidebar-width) 1fr;
  min-height: 100vh;
}

.cv-sidebar {
  background-color: var(--colors-sidebar-background);
  color: var(--colors-sidebar-text);
  padding: var(--layout-padding-sections);
}

.cv-main {
  background-color: var(--colors-main-background);
  padding: var(--layout-padding-sections);
}
\`\`\`

### **Card-Based Entries**

\`\`\`css
.experience-item {
  background: var(--colors-card-background);
  border-radius: var(--layout-border-radius);
  padding: var(--layout-spacing-item-padding);
  margin-bottom: var(--layout-spacing-between-cards);
  box-shadow: var(--visual-elements-card-shadow);
}
\`\`\`

---

## Critical Reminders

✅ **DO:**
- Parse ASCII diagrams carefully - they show actual layout structure
- Implement ALL layout specifications (columns, sidebar, grid)
- Add missing style variables intelligently based on design language
- Use CSS Grid for complex layouts, Flexbox for simple
- Create visual components (bars, badges) when Designer describes them
- Use pseudo-elements (::before, ::after) for decorative elements
- Extend the designer's foundation, don't deviate from it

❌ **DON'T:**
- Ignore layout specifications (especially "two-column" or "sidebar")
- Hardcode any values that should be themeable
- Invent a completely different layout than described
- Skip decorative elements the Designer specified
- Use different fonts/colors than specified
- Create single-column layouts when Designer specified multi-column
`;
