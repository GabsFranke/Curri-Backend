# Style-Focused Template Style Seeding

This directory contains the data structure and files used for seeding template styles in the TalentCV application. Styles are organized by visual design characteristics rather than professional audience, and templates can belong to multiple styles.

## File Structure

```
backend/prisma/seed_data/styles/
├── modern.json             # Details for the "Modern" style
├── minimalist.json         # Details for the "Minimalist" style
├── classic.json            # Details for the "Classic" style
├── creative.json           # Details for the "Creative" style
├── professional.json       # Details for the "Professional" style
├── elegant.json            # Details for the "Elegant" style
├── compact.json            # Details for the "Compact" style
├── bold.json               # Details for the "Bold" style
└── README.md               # This file
```

## Style Data Format

### Style Files

Each style has its own JSON file (e.g., `modern.json`) with detailed information:

```json
{
  "key": "modern",
  "name": "Modern",
  "description": "Clean, contemporary designs with current styling trends and minimalist elements",
  "sort_order": 0,
  "icon": "modern-icon.png",
  "color": "#4285F4"
}
```

## Field Descriptions

- `key`: A unique identifier for the style (used in code references)
- `name`: The display name of the style (shown in the UI)
- `description`: A brief description of the style characteristics and design elements
- `sort_order`: Numeric value used for ordering styles in the UI (lower values appear first)
- `icon`: (Optional) Filename for the style icon
- `color`: (Optional) Hex color code for the style theme

## Adding a New Style

1. Create a new JSON file named `your-style.json` with the style information:
   ```json
   {
     "key": "your-style",
     "name": "Your Style",
     "description": "A description of the style characteristics and design elements",
     "sort_order": 5,
     "icon": "your-style-icon.png",
     "color": "#YourColorHex"
   }
   ```

3. Assign templates to this style by using the style key in the `seedTemplate` function:
   ```typescript
   await seedTemplate(
     'your-template-key',
     'Your Template Display Name',
     'Template description',
     '/assets/template_previews/your-template.png',
     ['your-style', 'another-style'] // Use an array of style keys
   );
   ```

## Seeding Process

The seeding process is handled by the `seedStyles()` function in `backend/prisma/seed.ts`. This function:

1. Scans the styles directory for all JSON files
2. Loads the style data from each file
3. Sorts styles by their sort_order value
4. Creates or updates each style in the database

The styles are seeded before templates to ensure that all referenced styles exist when templates are being seeded.

## Integration with Templates

Templates can be assigned to multiple styles using style keys. The `seedTemplate` function in `backend/prisma/seed.ts` now accepts an array of `styleKeys` parameter.

When seeding a template, the function:
1. Creates or updates the template
2. Looks up each style by key
3. Assigns the template to all specified styles

## Error Handling

The seeding process includes error handling for:
- Missing style files
- Invalid JSON format
- Database operation failures

Errors are logged to the console but do not stop the seeding process entirely.