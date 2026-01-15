import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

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

    // Get counts by status
    const [pending, approved, signedUp, rejected, total] = await Promise.all([
      prisma.waitlistEntry.count({ where: { status: 'PENDING' } }),
      prisma.waitlistEntry.count({ where: { status: 'APPROVED' } }),
      prisma.waitlistEntry.count({ where: { status: 'SIGNED_UP' } }),
      prisma.waitlistEntry.count({ where: { status: 'REJECTED' } }),
      prisma.waitlistEntry.count(),
    ]);

    // Display statistics
    console.log(`Total Entries:        ${total}`);
    console.log('─'.repeat(40));
    console.log(`Pending:              ${pending.toString().padStart(5)} (${((pending / total) * 100).toFixed(1)}%)`);
    console.log(`Approved:             ${approved.toString().padStart(5)} (${((approved / total) * 100).toFixed(1)}%)`);
    console.log(`Signed Up:            ${signedUp.toString().padStart(5)} (${((signedUp / total) * 100).toFixed(1)}%)`);
    console.log(`Rejected:             ${rejected.toString().padStart(5)} (${((rejected / total) * 100).toFixed(1)}%)`);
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
