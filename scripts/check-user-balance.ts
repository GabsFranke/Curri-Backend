import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function main() {
  const emailOrAuth0Id = process.argv[2];
  
  if (!emailOrAuth0Id) {
    console.log('❌ Usage: npx ts-node scripts/check-user-balance.ts <email-or-auth0-id>');
    console.log('   Example: npx ts-node scripts/check-user-balance.ts maya.demo@curri.demo');
    console.log('   Example: npx ts-node scripts/check-user-balance.ts auth0|123456789');
    return;
  }
  
  console.log(`Searching for user: ${emailOrAuth0Id}\n`);
  
  // Try to find by email first, then by auth0_user_id
  let user = await prisma.appUser.findUnique({
    where: { email: emailOrAuth0Id },
  });
  
  if (!user) {
    user = await prisma.appUser.findUnique({
      where: { auth0_user_id: emailOrAuth0Id },
    });
  }
  
  if (!user) {
    console.log('❌ User not found');
    console.log('   Tried searching by email and Auth0 ID');
    return;
  }
  
  console.log('✅ User found:');
  console.log(`  Auth0 ID: ${user.auth0_user_id}`);
  console.log(`  Email: ${user.email}`);
  console.log(`  Total Balance: $${(Number(user.balance_usd_cents) / 100).toFixed(2)}`);
  console.log(`  Purchased Balance: $${(Number(user.purchased_balance_usd_cents) / 100).toFixed(2)}`);
  console.log(`  Subscription Balance: $${(Number(user.subscription_balance_usd_cents) / 100).toFixed(2)}`);
  
  // Check transactions
  const transactions = await prisma.transaction.findMany({
    where: { auth0_user_id: user.auth0_user_id },
    orderBy: { created_at: 'desc' },
    take: 10,
  });
  
  console.log(`\n📊 Recent transactions (showing ${transactions.length}):`);
  if (transactions.length === 0) {
    console.log('  No transactions found');
  } else {
    transactions.forEach((tx, index) => {
      console.log(`\n  ${index + 1}. ${tx.type}: $${(Number(tx.amount_cents) / 100).toFixed(2)}`);
      console.log(`     Description: ${tx.description}`);
      console.log(`     Balance after: $${(Number(tx.balance_after_cents) / 100).toFixed(2)}`);
      console.log(`     Date: ${tx.created_at.toISOString()}`);
    });
  }
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
