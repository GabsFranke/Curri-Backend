import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function clearWaitlist() {
  try {
    console.log('🗑️  Clearing waitlist...');

    const result = await prisma.waitlistEntry.deleteMany({});

    console.log(`✅ Deleted ${result.count} waitlist entries`);
    console.log('✨ Waitlist cleared successfully!');
  } catch (error) {
    console.error('❌ Error clearing waitlist:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

clearWaitlist();
