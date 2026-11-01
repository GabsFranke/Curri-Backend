import { PrismaClient, WaitlistStatus } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';
import * as dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function main() {
  try {
    const email = process.argv[2];

    if (!email) {
      console.error('❌ Error: Email address is required');
      console.log('\nUsage: npm run waitlist:reset-entry <email>');
      console.log('Example: npm run waitlist:reset-entry user@example.com');
      console.log('\nThis will reset a SIGNED_UP entry back to APPROVED status for re-testing.');
      process.exit(1);
    }

    console.log(`🔄 Resetting waitlist entry for: ${email}\n`);

    // Find the waitlist entry
    const entry = await prisma.waitlistEntry.findUnique({
      where: { email },
    });

    if (!entry) {
      console.error(`❌ No waitlist entry found for email: ${email}`);
      process.exit(1);
    }

    console.log(`📋 Current status: ${entry.status}`);

    if (entry.status !== WaitlistStatus.SIGNED_UP) {
      console.error(`❌ Entry is not in SIGNED_UP status. Current status: ${entry.status}`);
      console.log('   This script only resets SIGNED_UP entries back to APPROVED.');
      process.exit(1);
    }

    // Reset to APPROVED status
    await prisma.waitlistEntry.update({
      where: { id: entry.id },
      data: {
        status: WaitlistStatus.APPROVED,
        auth0_user_id: null,
        signed_up_at: null,
      },
    });

    console.log('✅ Entry reset successfully!');
    console.log(`\n📋 Updated status: APPROVED`);
    console.log(`   Auth0 User ID: cleared`);
    console.log(`   Signed Up At: cleared`);
    console.log(`\n⚠️  Note: You must manually delete the Auth0 user if it was created.`);

  } catch (error: any) {
    console.error('\n❌ Fatal error:', error.message);
    if (error.stack) {
      console.error('\nStack trace:', error.stack);
    }
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
