import { SpecialistActionRecord } from '../types/agent-state';

/**
 * Formats specialist action records into a human-readable summary
 * for injection into coordinator system prompts.
 *
 * @param actionRecords - Array of specialist action records
 * @returns Formatted summary string or empty string if no records
 */
export function formatToolSummary(
  actionRecords: SpecialistActionRecord[] | undefined,
): string {
  if (!actionRecords || actionRecords.length === 0) {
    return '';
  }

  let summary = `[SUBTASKS REPORT]\n`;
  summary += `The following subtasks has been completed in this workflow:\n\n`;

  actionRecords.forEach((record, index) => {
    const specialistLabel = formatSpecialistName(record.specialist);
    summary += `${index + 1}. ${specialistLabel}:\n`;

    // Safety check: skip if toolsUsed is undefined or empty
    if (
      !record.toolsUsed ||
      !Array.isArray(record.toolsUsed) ||
      record.toolsUsed.length === 0
    ) {
      summary += `   No tools used\n\n`;
      return;
    }

    // Group tools by category
    const readTools = record.toolsUsed.filter(
      (name) => name.startsWith('get_') || name.startsWith('list_'),
    );
    const writeTools = record.toolsUsed.filter(
      (name) =>
        name.startsWith('add_') ||
        name.startsWith('update_') ||
        name.startsWith('remove_'),
    );
    const otherTools = record.toolsUsed.filter(
      (name) => !readTools.includes(name) && !writeTools.includes(name),
    );

    if (readTools.length > 0) {
      summary += `   Data Retrieved: ${summarizeTools(readTools)}\n`;
    }
    if (writeTools.length > 0) {
      summary += `   Changes Made: ${summarizeTools(writeTools)}\n`;
    }
    if (otherTools.length > 0) {
      summary += `   Other Actions: ${summarizeTools(otherTools)}\n`;
    }

    summary += `\n`;
  });

  return summary;
}

/**
 * Formats a specialist name from snake_case to Title Case
 * @param specialist - Specialist name in snake_case
 * @returns Formatted specialist name
 */
function formatSpecialistName(specialist: string): string {
  // "profile_metadata_specialist" -> "Profile Metadata Specialist"
  return specialist
    .replace(/_/g, ' ')
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Summarizes a list of tools with counts for repeated tools
 * @param tools - Array of tool names
 * @returns Comma-separated summary with counts
 */
function summarizeTools(tools: string[]): string {
  // Safety check: return empty string if tools is undefined or empty
  if (!tools || tools.length === 0) {
    return '';
  }

  // Count occurrences
  const counts = tools.reduce(
    (acc, tool) => {
      acc[tool] = (acc[tool] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  // Format as readable list
  return Object.entries(counts)
    .map(([tool, count]) => {
      const readable = formatToolName(tool);
      return count > 1 ? `${readable} (${count}×)` : readable;
    })
    .join(', ');
}

/**
 * Formats a tool name from snake_case to readable format
 * @param toolName - Tool name in snake_case
 * @returns Formatted tool name
 */
function formatToolName(toolName: string): string {
  return toolName
    .replace(/_tool$/, '')
    .replace(/_/g, ' ')
    .replace(/^add /, 'added ')
    .replace(/^update /, 'updated ')
    .replace(/^remove /, 'removed ')
    .replace(/^get /, 'retrieved ')
    .replace(/^list /, 'listed ');
}
