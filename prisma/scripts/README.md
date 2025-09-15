# Template Management Scripts

This directory contains scripts for managing templates in the TalentCV application.

## Scripts

### 1. Extract Templates Script (`extract-templates.ts`)

#### Purpose
Extract templates from the database to the file system for backup or sharing purposes.

#### Usage
```bash
# Extract a single template
npm run extract:templates -- <template-id>

# Extract multiple templates
npm run extract:templates -- <template-id-1> <template-id-2> <template-id-3>
```

#### Description
The script extracts one or more templates from the database and saves them as files in the `backend/prisma/seed_data/templates` directory. Each template is saved in its own folder with the following structure:

```
backend/prisma/seed_data/templates/<template-seed-key>/
├── index.ts              # Template metadata
├── style-variables.json  # Style variables as JSON
├── styles.css            # Base CSS styles
└── template.html         # HTML template
```

#### Features
- Creates a directory for each template using its `seed_key` or a generated name based on the template name
- Extracts all template data including HTML, CSS, and style variables
- Generates an `index.ts` file with proper metadata format
- Handles multiple template IDs in a single run
- Provides detailed logging of the extraction process

#### Examples
```bash
# Extract a template with ID 'abc123'
npm run extract:templates -- abc123

# Extract multiple templates
npm run extract:templates -- abc123 def456 ghi789
```

### 2. Delete User Templates Script (`delete-user-templates.ts`)

#### Purpose
Delete all templates owned by a specific user.

#### Usage
```bash
# Delete all templates for a user
npm run delete:user:templates -- <auth0-user-id>
```

#### Description
The script finds and deletes all templates owned by the specified user ID. It also deletes the associated style relations automatically due to cascade delete.

#### Features
- Lists all templates that will be deleted before confirming
- Provides feedback on the number of templates deleted
- Handles database errors gracefully
- Provides detailed logging of the deletion process

#### Examples
```bash
# Delete all templates for user with Auth0 ID 'auth0|123456789'
npm run delete:user:templates -- auth0|123456789
```

### 3. Delete All Styles Script (`delete-all-styles.ts`)

#### Purpose
Delete all styles from the TemplateStyles table. This is useful for clearing out old test styles before seeding new ones.

#### Usage
```bash
# Delete all styles
npm run delete:all:styles
```

#### Description
The script deletes all styles from the TemplateStyles table. This is intended as a one-time utility script for clearing test data before seeding new styles.

#### Features
- Counts and displays how many styles will be deleted before proceeding
- Provides feedback on the number of styles deleted
- Handles database errors gracefully
- Includes safety warnings about the irreversible nature of the operation

#### Examples
```bash
# Delete all styles (use with caution)
npm run delete:all:styles
```

### 4. Delete All Templates Script (`delete-all-templates.ts`)

#### Purpose
Delete all templates and their style relations from the database. This is useful for clearing template data before making schema changes to the TemplateStyle model.

#### Usage
```bash
# Delete all templates and style relations
npm run delete:all:templates
```

#### Description
The script deletes all templates and their associated style relations from the database. This is intended as a utility script for preparing the database for schema changes.

#### Features
- Deletes all style relations first (due to foreign key constraints)
- Then deletes all templates
- Provides feedback on the number of items deleted
- Handles database errors gracefully
- Includes safety warnings about the irreversible nature of the operation

#### Examples
```bash
# Delete all templates and style relations (use with caution)
npm run delete:all:templates
```

## Important Notes

1. **Backup Before Deleting**: The delete operation is irreversible. Always backup your data before running the delete script.

2. **Permissions**: Ensure you have the necessary database permissions to read and delete templates.

3. **Dependencies**: These scripts require `ts-node` to be installed and configured in your project.

4. **Database Connection**: The scripts use the same database connection configuration as your Prisma setup.

5. **TemplateStyle Model Changes**: The TemplateStyle model has been updated to use the style name as the ID instead of a generated UUID. This makes it easier to reference styles by their names in the seed script and other parts of the application.

## Error Handling

Both scripts include comprehensive error handling:

- Invalid input arguments
- Database connection issues
- Missing templates or users
- File system errors (for extract script)
- Permission issues

## Integration with Seed Process

The extracted templates can be used with the seed process. The `index.ts` file generated by the extract script follows the same format as the seed templates, making it easy to include extracted templates in your seeding process.

The seed script has been updated to use the new metadata format with `styleIds` instead of `category_id` and includes support for the `seed_key` field.