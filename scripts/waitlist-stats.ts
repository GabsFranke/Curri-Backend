import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

function printHelp() {
  console.log(`
Usage: npm run waitlist:stats

Displays statistics about waitlist entries grouped by status.

Options:
  --help, -h    Show this help message
  `);
}

async function main() {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--help') || args.includes('-h')) {
      printHelp();
      process.exit(0);
    }

    console.log('📊 Waitlist Statistics\n');
    console.log('─'.repeat(40));

    // Get counts by status using groupBy for efficiency (single query)
    const [statusCounts, total] = await Promise.all([
      prisma.waitlistEntry.groupBy({
        by: ['status'],
        _count: { status: true },
      }),
      prisma.waitlistEntry.count(),
    ]);

    // Extract counts from groupBy result
    const pending = statusCounts.find((s) => s.status === 'PENDING')?._count.status ?? 0;
    const approved = statusCounts.find((s) => s.status === 'APPROVED')?._count.status ?? 0;
    const signedUp = statusCounts.find((s) => s.status === 'SIGNED_UP')?._count.status ?? 0;
    const rejected = statusCounts.find((s) => s.status === 'REJECTED')?._count.status ?? 0;

    // Helper function to calculate percentage safely
    const percentage = (count: number, total: number): string => {
      return total > 0 ? ((count / total) * 100).toFixed(1) : '0.0';
    };

    // Display statistics
    console.log(`Total Entries:        ${total}`);
    console.log('─'.repeat(40));
    console.log(`Pending:              ${pending.toString().padStart(5)} (${percentage(pending, total)}%)`);
    console.log(`Approved:             ${approved.toString().padStart(5)} (${percentage(approved, total)}%)`);
    console.log(`Signed Up:            ${signedUp.toString().padStart(5)} (${percentage(signedUp, total)}%)`);
    console.log(`Rejected:             ${rejected.toString().padStart(5)} (${percentage(rejected, total)}%)`);
    console.log('─'.repeat(40));

    // Calculate conversion rate (signed up / approved)
    if (approved > 0) {
      const conversionRate = ((signedUp / approved) * 100).toFixed(1);
      console.log(`\nConversion Rate:      ${conversionRate}% (signed up / approved)`);
    }

    // Get recent activity
    const recentEntries = await prisma.waitlistEntry.count({
      where: {
        created_at: {
          gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), // Last 7 days
        },
      },
    });

    const recentSignups = await prisma.waitlistEntry.count({
      where: {
        signed_up_at: {
          gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), // Last 7 days
        },
      },
    });

    console.log(`\nLast 7 Days:`);
    console.log(`  New Entries:        ${recentEntries}`);
    console.log(`  New Signups:        ${recentSignups}`);

    console.log('');
  } catch (error: any) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
