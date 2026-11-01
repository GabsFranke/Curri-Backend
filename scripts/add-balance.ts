import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function addBalance(email: string, amountCents: number) {
  try {
    // Find user by email
    const user = await prisma.appUser.findUnique({
      where: { email },
      select: {
        auth0_user_id: true,
        email: true,
        purchased_balance_usd_cents: true,
      },
    });

    if (!user) {
      console.error(`❌ User not found with email: ${email}`);
      process.exit(1);
    }

    const previousPurchasedBalance = user.purchased_balance_usd_cents
      ? new Prisma.Decimal(user.purchased_balance_usd_cents.toString())
      : new Prisma.Decimal(0);

    // Update both purchased balance and total balance
    const updatedUser = await prisma.appUser.update({
      where: { auth0_user_id: user.auth0_user_id },
      data: {
        purchased_balance_usd_cents: {
          increment: amountCents,
        },
        balance_usd_cents: {
          increment: amountCents,
        },
      },
    });

    const newPurchasedBalance = new Prisma.Decimal(
      updatedUser.purchased_balance_usd_cents.toString(),
    );
    const newTotalBalance = new Prisma.Decimal(
      updatedUser.balance_usd_cents.toString(),
    );

    console.log('✅ Balance updated successfully!');
    console.log('-----------------------------------');
    console.log(`User: ${updatedUser.email}`);
    console.log(
      `Previous Purchased Balance: $${previousPurchasedBalance.dividedBy(100).toFixed(2)}`,
    );
    console.log(`Amount Added: $${(amountCents / 100).toFixed(2)}`);
    console.log(
      `New Purchased Balance: $${newPurchasedBalance.dividedBy(100).toFixed(2)}`,
    );
    console.log(
      `New Total Balance: $${newTotalBalance.dividedBy(100).toFixed(2)}`,
    );
    console.log('-----------------------------------');
  } catch (error) {
    console.error('❌ Error updating balance:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

// Parse command line arguments
const args = process.argv.slice(2);

if (args.length !== 2) {
  console.error('Usage: npm run add-balance <email> <amount_in_dollars>');
  console.error('Example: npm run add-balance user@example.com 10.50');
  process.exit(1);
}

const [email, amountStr] = args;
const amountDollars = parseFloat(amountStr);

if (isNaN(amountDollars) || amountDollars <= 0) {
  console.error('❌ Amount must be a positive number');
  process.exit(1);
}

const amountCents = Math.round(amountDollars * 100);

console.log(`Adding $${amountDollars.toFixed(2)} to ${email}...`);
addBalance(email, amountCents);
