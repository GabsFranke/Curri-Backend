# CV Scripts

This directory contains utility scripts for managing CV templates and related data.

## Thumbnail Generation Script

### Overview
The `generate-all-thumbnails.ts` script generates thumbnail images for CV templates. It can be used to:
- Generate thumbnails for templates that don't have them yet
- Regenerate all thumbnails (useful after template system updates)
- Batch process existing templates

### Usage

#### Generate Missing Thumbnails Only
This will only generate thumbnails for templates that don't have a `preview_image_url`:

```bash
npm run generate:thumbnails
```

#### Regenerate All Thumbnails (Force)
This will regenerate thumbnails for ALL templates, even if they already have one:

```bash
npm run regenerate:thumbnails
```

#### Direct Execution
You can also run the script directly with ts-node:

```bash
# Generate missing only
npx ts-node -r tsconfig-paths/register src/cv/scripts/generate-all-thumbnails.ts

# Force regenerate all
npx ts-node -r tsconfig-paths/register src/cv/scripts/generate-all-thumbnails.ts --force
```

### What It Does

1. **Connects to Database**: Creates NestJS application context
2. **Fetches Templates**: Retrieves all templates from database
3. **Processes Each Template**:
   - Checks if thumbnail exists (unless --force flag is used)
   - Loads dummy CV data
   - Compiles template with dummy data
   - Generates thumbnail image using Puppeteer
   - Uploads to cloud storage
   - Updates database with thumbnail URL
4. **Reports Results**: Shows summary of success/failure/skipped

### Output Example

```
Starting thumbnail generation for templates without thumbnails...
Found 15 templates
🔄 Generating thumbnail for: Modern Professional (abc-123-def)
✅ Successfully generated thumbnail for: Modern Professional
⏭️  Skipping Classic Resume (xyz-789-ghi) - thumbnail already exists
🔄 Generating thumbnail for: Creative Design (jkl-456-mno)
✅ Successfully generated thumbnail for: Creative Design
...

=== Thumbnail Generation Summary ===
Mode: Generate Missing
Total templates: 15
✅ Successfully generated: 8
⏭️  Skipped (already exists): 6
❌ Failed: 1
====================================
```

### Performance

- **Processing Time**: ~2-5 seconds per template
- **Delay Between Templates**: 1 second (to avoid overwhelming system)
- **Total Time**: For 20 templates, expect ~2-3 minutes

### Error Handling

The script will:
- Continue processing even if individual templates fail
- Log detailed error messages for failed templates
- Show summary of all failures at the end
- Exit with code 1 if any fatal error occurs

### Common Issues

#### Issue: "Template not found"
**Cause**: Template was deleted between fetch and processing  
**Solution**: Re-run the script

#### Issue: "Failed to generate CSS"
**Cause**: Invalid style_variables in template  
**Solution**: Check template data, fix manually, then regenerate

#### Issue: "Storage upload failed"
**Cause**: Storage service configuration or connectivity issue  
**Solution**: Check storage service logs and configuration

#### Issue: "Puppeteer launch failed"
**Cause**: Missing Chrome/Chromium dependencies  
**Solution**: Install required system dependencies for Puppeteer

### When to Use

#### Generate Missing Thumbnails
Use `npm run generate:thumbnails` when:
- Setting up a new environment
- After importing templates from another system
- After database restore
- Periodically to catch any missing thumbnails

#### Regenerate All Thumbnails
Use `npm run regenerate:thumbnails` when:
- Dummy CV data has been updated
- Thumbnail generation logic has been improved
- Template rendering has been fixed
- Thumbnail quality settings have changed
- Storage paths have changed

### Best Practices

1. **Run During Low Traffic**: Thumbnail generation is resource-intensive
2. **Monitor Logs**: Watch for errors during processing
3. **Check Storage**: Verify thumbnails are uploaded correctly
4. **Test First**: Run on a few templates first in development
5. **Backup First**: Consider backing up database before force regeneration

### Integration with CI/CD

You can integrate this script into your deployment pipeline:

```yaml
# Example GitHub Actions workflow
- name: Generate Missing Thumbnails
  run: |
    cd backend
    npm run generate:thumbnails
```

### Monitoring

Check logs for:
- Generation success rate
- Processing time per template
- Storage upload success
- Error patterns

### Future Enhancements

Potential improvements:
- Parallel processing (with concurrency limit)
- Progress bar for better UX
- Selective regeneration by template ID
- Dry-run mode to preview what would be generated
- Email notification on completion
- Webhook notification for CI/CD integration

## Thumbnail Cleanup Script

### Overview
The `cleanup-orphaned-thumbnails.ts` script identifies and removes orphaned thumbnail files from storage. Orphaned thumbnails can occur when:
- Template deletion fails after thumbnail upload
- Thumbnail generation errors leave partial files
- Manual database operations bypass cleanup
- Old thumbnails aren't removed during regeneration (legacy issue)

### Usage

#### Dry Run (List Orphans Only)
This will scan storage and list orphaned thumbnails without deleting them:

```bash
npm run cleanup:thumbnails
```

#### Delete Orphaned Thumbnails
This will actually delete the orphaned files:

```bash
npm run cleanup:thumbnails -- --delete
```

#### Direct Execution
You can also run the script directly with ts-node:

```bash
# Dry run
npx ts-node -r tsconfig-paths/register src/cv/scripts/cleanup-orphaned-thumbnails.ts

# Delete orphans
npx ts-node -r tsconfig-paths/register src/cv/scripts/cleanup-orphaned-thumbnails.ts --delete
```

### What It Does

1. **Fetches Valid Thumbnails**: Retrieves all `preview_image_url` values from database
2. **Lists Storage Files**: Scans the `thumbnails/` directory in storage
3. **Identifies Orphans**: Finds files in storage that aren't referenced in database
4. **Reports or Deletes**: Either lists orphans (dry run) or deletes them (with --delete flag)

### Output Example

```
🔍 Starting orphaned thumbnail detection (DRY RUN)...
   Use --delete flag to actually remove orphaned files
Found 45 templates with 45 valid thumbnails
Found 52 thumbnail files in storage

📋 Found 7 orphaned thumbnail(s):
   1. https://storage.googleapis.com/.../template-abc-123-1234567890.jpg
   2. https://storage.googleapis.com/.../template-def-456-1234567891.jpg
   ...

💡 Run with --delete flag to remove these files
```

With `--delete` flag:

```
🗑️  Starting orphaned thumbnail DELETION...
Found 45 templates with 45 valid thumbnails
Found 52 thumbnail files in storage

📋 Found 7 orphaned thumbnail(s):
   ...

🗑️  Deleting orphaned thumbnails...
   ✅ Deleted: https://storage.googleapis.com/.../template-abc-123-1234567890.jpg
   ✅ Deleted: https://storage.googleapis.com/.../template-def-456-1234567891.jpg
   ...

=== Cleanup Summary ===
Total orphaned: 7
✅ Successfully deleted: 7
❌ Failed to delete: 0
=======================
```

### When to Use

Run this script:
- **After template regeneration**: Clean up old timestamped thumbnails
- **Periodically**: Monthly or quarterly maintenance
- **After bulk operations**: After deleting many templates
- **Storage audit**: When investigating storage usage
- **Before migration**: Clean up before moving to new storage

### Best Practices

1. **Always Dry Run First**: Check what will be deleted before using --delete
2. **Run During Low Traffic**: Avoid running during peak hours
3. **Monitor Storage Costs**: Regular cleanup helps control storage costs
4. **Keep Logs**: Save output for audit trail
5. **Schedule Regularly**: Consider adding to cron/scheduled tasks

### Safety Features

- **Dry run by default**: Won't delete anything without explicit --delete flag
- **Detailed logging**: Shows exactly what will be/was deleted
- **Error handling**: Continues processing even if individual deletions fail
- **Summary report**: Clear overview of what happened

### Integration with Cron

Example cron job for monthly cleanup:

```bash
# Run cleanup on first day of month at 2 AM
0 2 1 * * cd /path/to/backend && npm run cleanup:thumbnails -- --delete >> /var/log/thumbnail-cleanup.log 2>&1
```

### Storage Savings

Typical savings:
- **Per thumbnail**: ~50-150 KB (JPEG)
- **100 orphaned thumbnails**: ~5-15 MB
- **1000 orphaned thumbnails**: ~50-150 MB

### Monitoring

Track:
- Number of orphaned files found
- Storage space reclaimed
- Deletion success rate
- Time to complete

## Persona Portraits

Template previews (the gallery's card and page images, and the template editor) show a made-up person's CV: one of the 30 personas in `src/cv/sample-cv/personas/`. A Curri template takes the persona at its place among Curri's templates, so the gallery's templates show different people. A user's template takes one from its id. Each persona's photo is `src/cv/assets/personas/<id>.webp` (480 by 600). Until that file exists, the photo spot shows the grey silhouette.

The photos are free Unsplash photos (the Unsplash License allows commercial use without credit). `src/cv/sample-cv/portrait-sources.ts` lists each persona's photo: its Unsplash page, its CDN address, the photographer and where the crop sits. `fetch-persona-portraits.ts` downloads them from Unsplash's image CDN, which needs no key, and writes the WebPs:

```bash
npm run personas:photos                        # the missing ones
npm run personas:photos -- --force             # all of them again
npm run personas:photos -- --only maya-chen    # some of them (comma-separated ids)
```

To change a photo, change its entry in `portrait-sources.ts`, run the script with `--only <id> --force`, and commit the WebP. Then deploy and run `npm run regenerate:thumbnails` so the gallery's images show it.

## Other Scripts

(Add documentation for other scripts as they are created)

## Home Page Sample Session (`landing:samples`)

Renders the home page's sample session ahead of time, with no database and no
running server:

```bash
npm run landing:samples
npm run landing:samples -- --out=<dir>
```

The content is in `landing-samples/samples.ts`: three built-in personas, each
tailored to a posting, with the template seed folders to show and the order
Curri writes the CV in. For each persona it writes, into
`frontend/public/landing-sample/` (or `--out`):

- `<persona>.json`: the persona's name and photo (a data URI, written once),
  the templates, and the chat rows (tool name, label and input of each write).
- `<persona>/<slug>.json`: the template's CSS, its style variables and one
  HTML frame for each step (frame 0 is the empty CV, frame k has the first k
  writes). The photo is the token `__CURRI_SAMPLE_PHOTO__` in the frames.
- `<persona>/<slug>.webp`: a 600 px thumbnail of page 1 of the finished CV.

The home page reads only these files and never calls the backend. Output is
deterministic, so a rerun with no change gives no diff. Rerun it after changing
one of these templates, a persona or `samples.ts`, and commit the frontend files.
