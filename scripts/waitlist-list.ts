import 'dotenv/config';
import { PrismaClient, WaitlistStatus } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

interface ListOptions {
  status?: WaitlistStatus;
  limit?: number;
}

function parseArgs(): ListOptions {
  const args = process.argv.slice(2);
  const options: ListOptions = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg.startsWith('--status=')) {
      const status = arg.split('=')[1].toUpperCase();
      if (
        status === 'PENDING' ||
        status === 'APPROVED' ||
        status === 'SIGNED_UP' ||
        status === 'REJECTED'
      ) {
        options.status = status as WaitlistStatus;
      } else {
        console.error(
          `Invalid status: ${status}. Must be one of: PENDING, APPROVED, SIGNED_UP, REJECTED`,
        );
        process.exit(1);
      }
    } else if (arg.startsWith('--limit=')) {
      const limit = parseInt(arg.split('=')[1], 10);
      if (isNaN(limit) || limit <= 0) {
        console.error(`Invalid limit: ${arg.split('=')[1]}. Must be a positive number`);
        process.exit(1);
      }
      options.limit = limit;
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      printHelp();
      process.exit(1);
    }
  }

  return options;
}

function printHelp() {
  console.log(`
Usage: npm run waitlist:list [options]

Options:
  --status=<STATUS>    Filter by status (PENDING, APPROVED, SIGNED_UP, REJECTED)
  --limit=<NUMBER>     Maximum number of entries to display (default: 50)
  --help, -h           Show this help message

Examples:
  npm run waitlist:list
  npm run waitlist:list -- --status=PENDING
  npm run waitlist:list -- --status=APPROVED --limit=10
  `);
}

function formatDate(date: Date | null): string {
  if (!date) return '-';
  return date.toISOString().split('T')[0]; // YYYY-MM-DD format
}

function truncate(str: string | null, maxLength: number): string {
  if (!str) return '-';
  if (str.length <= maxLength) return str;
  return str.substring(0, maxLength - 3) + '...';
}

function printTable(entries: any[]) {
  if (entries.length === 0) {
    console.log('\nNo entries found.\n');
    return;
  }

  // Table headers
  const headers = ['Email', 'Name', 'Status', 'Created', 'Invited', 'Signed Up'];
  const colWidths = [30, 20, 12, 12, 12, 12];

  // Print header
  console.log('\n' + '─'.repeat(colWidths.reduce((a, b) => a + b, 0) + headers.length * 3));
  console.log(
    headers.map((h, i) => h.padEnd(colWidths[i])).join(' │ '),
  );
  console.log('─'.repeat(colWidths.reduce((a, b) => a + b, 0) + headers.length * 3));

  // Print rows
  entries.forEach((entry) => {
    const row = [
      truncate(entry.email, colWidths[0]),
      truncate(entry.name, colWidths[1]),
      entry.status.padEnd(colWidths[2]),
      formatDate(entry.created_at).padEnd(colWidths[3]),
      formatDate(entry.invited_at).padEnd(colWidths[4]),
      formatDate(entry.signed_up_at).padEnd(colWidths[5]),
    ];
    console.log(row.join(' │ '));
  });

  console.log('─'.repeat(colWidths.reduce((a, b) => a + b, 0) + headers.length * 3));
  console.log(`\nTotal: ${entries.length} entries\n`);
}

async function main() {
  try {
    const options = parseArgs();

    console.log('📋 Listing waitlist entries...');
    if (options.status) {
      console.log(`   Filter: status = ${options.status}`);
    }
    if (options.limit) {
      console.log(`   Limit: ${options.limit}`);
    }

    const where = options.status ? { status: options.status } : {};
    const limit = options.limit || 50;

    const entries = await prisma.waitlistEntry.findMany({
      where,
      orderBy: { created_at: 'desc' },
      take: limit,
    });

    printTable(entries);

    // Print summary statistics
    const stats = await prisma.waitlistEntry.groupBy({
      by: ['status'],
      _count: true,
    });

    console.log('Summary by status:');
    stats.forEach((stat) => {
      console.log(`  ${stat.status}: ${stat._count}`);
    });
    console.log('');
  } catch (error: any) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
