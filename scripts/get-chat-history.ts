import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';
import * as dotenv from 'dotenv';
import * as path from 'path';
import * as fs from 'fs';

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../.env') });

const prisma = new PrismaClient({ adapter: prismaAdapter() });

interface ChatHistoryOptions {
  sessionId: string;
  outputFormat?: 'json' | 'text' | 'markdown';
  outputFile?: string;
  includeMetadata?: boolean;
}

async function getChatHistory(options: ChatHistoryOptions) {
  const { sessionId, outputFormat = 'text', outputFile, includeMetadata = true } = options;

  try {
    console.log(`Fetching chat history for session: ${sessionId}`);

    // Fetch the chat session
    const session = await prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: {
        app_user: {
          select: {
            auth0_user_id: true,
            email: true,
          },
        },
        chat_history: {
          orderBy: { timestamp: 'asc' },
        },
      },
    });

    if (!session) {
      console.error(`Session not found: ${sessionId}`);
      process.exit(1);
    }

    console.log(`Found ${session.chat_history.length} messages`);

    // Format output based on requested format
    let output: string;

    switch (outputFormat) {
      case 'json':
        output = JSON.stringify(session, null, 2);
        break;

      case 'markdown':
        output = formatAsMarkdown(session, includeMetadata);
        break;

      case 'text':
      default:
        output = formatAsText(session, includeMetadata);
        break;
    }

    // Output to file or console
    if (outputFile) {
      const outputPath = path.isAbsolute(outputFile)
        ? outputFile
        : path.join(__dirname, '..', outputFile);
      fs.writeFileSync(outputPath, output, 'utf-8');
      console.log(`✓ Chat history saved to: ${outputPath}`);
      console.log(`  Session: ${session.id}`);
      console.log(`  User: ${session.app_user.email}`);
      console.log(`  Messages: ${session.chat_history.length}`);
    } else {
      console.log('\n' + '='.repeat(80) + '\n');
      console.log(output);
    }

    return session;
  } catch (error) {
    console.error('Error fetching chat history:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

function formatAsText(session: any, includeMetadata: boolean): string {
  let output = '';

  if (includeMetadata) {
    output += `Session ID: ${session.id}\n`;
    output += `User: ${session.app_user.email} (${session.app_user.auth0_user_id})\n`;
    output += `Title: ${session.title || 'Untitled'}\n`;
    output += `Created: ${session.created_at}\n`;
    output += `Updated: ${session.updated_at}\n`;
    output += `Message Count: ${session.chat_history.length}\n`;
    if (session.graph_state_thread_id) {
      output += `Graph State Thread: ${session.graph_state_thread_id}\n`;
    }
    output += '\n' + '='.repeat(80) + '\n\n';
  }

  session.chat_history.forEach((message: any, index: number) => {
    // Extract tool name from metadata for TOOL_CALL and TOOL_RESULT, or agent name for AGENT
    let suffix = '';
    if (message.metadata) {
      if (message.role === 'TOOL_CALL' && message.metadata.tool_name) {
        suffix = ` (${message.metadata.tool_name})`;
      } else if (message.role === 'TOOL_RESULT' && message.metadata.tool_name) {
        suffix = ` (${message.metadata.tool_name})`;
      }
    }
    if (message.role === 'AGENT' && message.agent_type) {
      suffix = ` (${message.agent_type})`;
    }
    
    output += `[${index + 1}] ${message.role.toUpperCase()}${suffix} - ${message.timestamp}\n`;
    if (message.agent_type && message.role === 'AGENT') {
      output += `Agent: ${message.agent_type}\n`;
    }
    output += `${'-'.repeat(80)}\n`;
    output += `${message.content}\n`;

    if (message.metadata) {
      output += `\nMetadata:\n`;
      output += `${JSON.stringify(message.metadata, null, 2)}\n`;
    }

    if (message.credits_used) {
      output += `\nCredits Used: ${message.credits_used}\n`;
    }

    if (message.elapsed_time) {
      output += `Elapsed Time: ${message.elapsed_time}s\n`;
    }

    output += '\n' + '='.repeat(80) + '\n\n';
  });

  return output;
}

function formatAsMarkdown(session: any, includeMetadata: boolean): string {
  let output = '';

  if (includeMetadata) {
    output += `# Chat History\n\n`;
    output += `## Session Information\n\n`;
    output += `- **Session ID**: \`${session.id}\`\n`;
    output += `- **User**: ${session.app_user.email} (\`${session.app_user.auth0_user_id}\`)\n`;
    output += `- **Title**: ${session.title || 'Untitled'}\n`;
    output += `- **Created**: ${session.created_at}\n`;
    output += `- **Updated**: ${session.updated_at}\n`;
    output += `- **Message Count**: ${session.chat_history.length}\n`;
    if (session.graph_state_thread_id) {
      output += `- **Graph State Thread**: \`${session.graph_state_thread_id}\`\n`;
    }
    output += `\n---\n\n`;
  }

  output += `## Messages\n\n`;

  session.chat_history.forEach((message: any, index: number) => {
    const roleEmoji = 
      message.role === 'USER' ? '👤' : 
      message.role === 'AGENT' ? '🤖' : 
      message.role === 'TOOL_CALL' ? '🔧' :
      message.role === 'TOOL_RESULT' ? '📊' :
      message.role === 'SYSTEM' ? '⚙️' :
      message.role === 'ERROR' ? '❌' : '💬';
    
    // Extract tool name from metadata for TOOL_CALL and TOOL_RESULT
    let suffix = '';
    if (message.metadata) {
      if (message.role === 'TOOL_CALL' && message.metadata.tool_name) {
        suffix = ` (${message.metadata.tool_name})`;
      } else if (message.role === 'TOOL_RESULT' && message.metadata.tool_name) {
        suffix = ` (${message.metadata.tool_name})`;
      } else if (message.role === 'AGENT' && message.agent_type) {
        suffix = ` (${message.agent_type})`;
      }
    }
    
    output += `### ${roleEmoji} Message ${index + 1} - ${message.role}${suffix}\n\n`;
    output += `**Timestamp**: ${message.timestamp}\n`;
    
    if (message.agent_type && message.role === 'AGENT') {
      output += `**Agent**: ${message.agent_type}\n`;
    }
    
    if (message.credits_used) {
      output += `**Credits Used**: ${message.credits_used}\n`;
    }
    
    if (message.elapsed_time) {
      output += `**Elapsed Time**: ${message.elapsed_time}s\n`;
    }
    
    output += `\n${message.content}\n\n`;

    if (message.metadata) {
      output += `#### Metadata\n\n`;
      output += `\`\`\`json\n${JSON.stringify(message.metadata, null, 2)}\n\`\`\`\n\n`;
    }

    output += `---\n\n`;
  });

  return output;
}

// CLI interface
const args = process.argv.slice(2);

if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log(`
Usage: npm run get-chat-history -- <session_id> [options]

Options:
  --format <format>       Output format: json, text, markdown (default: markdown)
  --output <file>         Save output to file (default: auto-generated filename)
  --console               Output to console instead of file
  --no-metadata           Exclude session metadata from output
  --help, -h              Show this help message

Examples:
  # Save to auto-generated file (recommended for long histories)
  npm run get-chat-history -- abc123

  # Save with custom filename
  npm run get-chat-history -- abc123 --output my-chat.md

  # Output to console (for short histories)
  npm run get-chat-history -- abc123 --console

  # Save as JSON
  npm run get-chat-history -- abc123 --format json

  # Text format without metadata
  npm run get-chat-history -- abc123 --format text --no-metadata
  `);
  process.exit(0);
}

const sessionId = args[0];
const formatIndex = args.indexOf('--format');
const outputIndex = args.indexOf('--output');
const noMetadata = args.includes('--no-metadata');
const toConsole = args.includes('--console');

// Auto-generate filename if not specified and not outputting to console
let outputFile: string | undefined;
if (!toConsole) {
  if (outputIndex !== -1) {
    outputFile = args[outputIndex + 1];
  } else {
    // Auto-generate filename based on session ID and format
    const format = formatIndex !== -1 ? args[formatIndex + 1] : 'markdown';
    const extension = format === 'json' ? 'json' : format === 'markdown' ? 'md' : 'txt';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    outputFile = `logs/chat-history-${sessionId.slice(0, 8)}-${timestamp}.${extension}`;
  }
}

const options: ChatHistoryOptions = {
  sessionId,
  outputFormat: formatIndex !== -1 ? args[formatIndex + 1] as any : 'markdown',
  outputFile,
  includeMetadata: !noMetadata,
};

getChatHistory(options)
  .then(() => {
    console.log('\nDone!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('Failed to fetch chat history:', error);
    process.exit(1);
  });
