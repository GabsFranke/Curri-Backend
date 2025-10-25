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

## Other Scripts

(Add documentation for other scripts as they are created)
