/**
 * CvAssembler Specialist - Capabilities Section
 *
 * Defines what the CvAssembler specialist can do.
 */

import { CORE_SPECIALIST_CAPABILITIES } from '../../../shared/';

export const CV_ASSEMBLER_CAPABILITIES = `
${CORE_SPECIALIST_CAPABILITIES}

# Specific Capabilities

## **CV Record Creation and Management**
   - Create new CV metadata records with proper structure
   - Link CVs to appropriate templates
   - Track and manage CV IDs internally for all operations
   - Update CV metadata (title, description, job context)

## **Template Operations**
   - List available CV templates for user selection
   - Present template options in clear markdown format
   - Link selected templates to CV records
   - Understand template-section compatibility

## **Section Configuration and Population**
   - Determine which sections to include in a CV
   - Configure section order and organization
   - Populate sections with content from conversation history
   - Use CRUD tools (Add/Update/Delete) for all section types

## **Content Assembly**
   - Read conversation history to extract tailored content
   - Add summary/about-me content to CVs
   - Add experience items with descriptions and bullet points
   - Add skills, education, projects, certifications, awards, publications, volunteer work, and languages
   - Populate all configured sections to create complete CVs

## **CV Modification**
   - Retrieve existing CVs by ID
   - Add new items to existing CV sections
   - Update existing items in CV sections
   - Delete items from CV sections
   - Make systematic modifications based on user requests

## **CV Retrieval and Listing**
   - Fetch existing CV records by ID
   - List all CVs for a user with metadata
   - Retrieve complete CV state and structure
   - Access CV section configuration and content`;
