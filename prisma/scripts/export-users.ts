import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

interface UserExportData {
  auth0_user_id: string;
  email: string;
  balance_usd_cents: string;
  purchased_balance_usd_cents: string;
  subscription_balance_usd_cents: string;
  created_at: string;
  updated_at: string;
}

async function showLatestActiveUsers() {
  try {
    console.log('\n🔥 Latest Active Users (by most recent activity):\n');

    // Find users with recent chat activity
    const activeUsers = await prisma.appUser.findMany({
      select: {
        auth0_user_id: true,
        email: true,
        balance_usd_cents: true,
        created_at: true,
        chat_history: {
          select: {
            timestamp: true,
          },
          orderBy: {
            timestamp: 'desc',
          },
          take: 1,
        },
      },
      where: {
        chat_history: {
          some: {},
        },
      },
      take: 10,
    });

    // Sort by most recent chat activity
    const sortedUsers = activeUsers
      .map((user) => ({
        ...user,
        last_activity: user.chat_history[0]?.timestamp || user.created_at,
      }))
      .sort((a, b) => b.last_activity.getTime() - a.last_activity.getTime())
      .slice(0, 10);

    if (sortedUsers.length === 0) {
      console.log('⚠️  No active users found\n');
      return;
    }

    // Calculate column widths
    const idWidth = 35;
    const emailWidth = Math.max(
      30,
      ...sortedUsers.map((u) => u.email.length),
    );
    const balanceWidth = 15;
    const dateWidth = 20;

    // Print header
    const header = `${'User ID'.padEnd(idWidth)} | ${'Email'.padEnd(emailWidth)} | ${'Balance'.padEnd(balanceWidth)} | ${'Last Activity'.padEnd(dateWidth)}`;
    console.log(header);
    console.log('-'.repeat(header.length));

    // Print rows
    for (const user of sortedUsers) {
      const userId = user.auth0_user_id.substring(0, 33) + '...';
      const balance = `$${(Number(user.balance_usd_cents) / 100).toFixed(2)}`;
      const lastActivity = user.last_activity.toISOString().replace('T', ' ').substring(0, 19);

      console.log(
        `${userId.padEnd(idWidth)} | ${user.email.padEnd(emailWidth)} | ${balance.padEnd(balanceWidth)} | ${lastActivity.padEnd(dateWidth)}`,
      );
    }
    console.log('');
  } catch (error) {
    console.error('❌ Error fetching active users:', error);
    throw error;
  }
}

async function countUsers() {
  try {
    const count = await prisma.appUser.count();
    console.log(`\n📊 Total users: ${count}\n`);

    // Fetch newest 10 users
    const newestUsers = await prisma.appUser.findMany({
      select: {
        auth0_user_id: true,
        email: true,
        balance_usd_cents: true,
        purchased_balance_usd_cents: true,
        subscription_balance_usd_cents: true,
        created_at: true,
      },
      orderBy: {
        created_at: 'desc',
      },
      take: 10,
    });

    if (newestUsers.length > 0) {
      console.log('👥 Newest 10 Users:\n');

      // Calculate column widths
      const idWidth = 35;
      const emailWidth = Math.max(
        30,
        ...newestUsers.map((u) => u.email.length),
      );
      const balanceWidth = 15;
      const dateWidth = 12;

      // Print header
      const header = `${'User ID'.padEnd(idWidth)} | ${'Email'.padEnd(emailWidth)} | ${'Total'.padEnd(balanceWidth)} | ${'Purchased'.padEnd(balanceWidth)} | ${'Subscription'.padEnd(balanceWidth)} | ${'Created'.padEnd(dateWidth)}`;
      console.log(header);
      console.log('-'.repeat(header.length));

      // Print rows
      for (const user of newestUsers) {
        const userId = user.auth0_user_id.substring(0, 33) + '...';
        const totalBalance = `$${(Number(user.balance_usd_cents) / 100).toFixed(2)}`;
        const purchasedBalance = `$${(Number(user.purchased_balance_usd_cents) / 100).toFixed(2)}`;
        const subscriptionBalance = `$${(Number(user.subscription_balance_usd_cents) / 100).toFixed(2)}`;
        const createdAt = user.created_at.toISOString().split('T')[0];

        console.log(
          `${userId.padEnd(idWidth)} | ${user.email.padEnd(emailWidth)} | ${totalBalance.padEnd(balanceWidth)} | ${purchasedBalance.padEnd(balanceWidth)} | ${subscriptionBalance.padEnd(balanceWidth)} | ${createdAt.padEnd(dateWidth)}`,
        );
      }
      console.log('');
    }

    return count;
  } catch (error) {
    console.error('❌ Error counting users:', error);
    throw error;
  }
}

async function exportUsersToCSV(outputPath?: string) {
  try {
    console.log('📥 Fetching users from database...');

    const users = await prisma.appUser.findMany({
      select: {
        auth0_user_id: true,
        email: true,
        balance_usd_cents: true,
        purchased_balance_usd_cents: true,
        subscription_balance_usd_cents: true,
        created_at: true,
        updated_at: true,
      },
      orderBy: {
        created_at: 'desc',
      },
    });

    console.log(`✅ Found ${users.length} users`);

    if (users.length === 0) {
      console.log('⚠️  No users to export');
      return;
    }

    // Convert to CSV format
    const headers = [
      'auth0_user_id',
      'email',
      'balance_usd_cents',
      'purchased_balance_usd_cents',
      'subscription_balance_usd_cents',
      'created_at',
      'updated_at',
    ];

    const csvRows = [headers.join(',')];

    for (const user of users) {
      const row = [
        user.auth0_user_id,
        user.email,
        user.balance_usd_cents.toString(),
        user.purchased_balance_usd_cents.toString(),
        user.subscription_balance_usd_cents.toString(),
        user.created_at.toISOString(),
        user.updated_at.toISOString(),
      ];
      csvRows.push(row.join(','));
    }

    const csvContent = csvRows.join('\n');

    // Determine output path
    const defaultPath = path.join(
      __dirname,
      '..',
      '..',
      'exports',
      `users-export-${new Date().toISOString().split('T')[0]}.csv`,
    );
    const finalPath = outputPath || defaultPath;

    // Ensure exports directory exists
    const exportsDir = path.dirname(finalPath);
    if (!fs.existsSync(exportsDir)) {
      fs.mkdirSync(exportsDir, { recursive: true });
    }

    // Write to file
    fs.writeFileSync(finalPath, csvContent, 'utf-8');

    console.log(`\n✅ Successfully exported ${users.length} users to:`);
    console.log(`   ${finalPath}\n`);

    // Display summary statistics
    const totalBalance = users.reduce(
      (sum, user) => sum + Number(user.balance_usd_cents),
      0,
    );
    const totalPurchased = users.reduce(
      (sum, user) => sum + Number(user.purchased_balance_usd_cents),
      0,
    );
    const totalSubscription = users.reduce(
      (sum, user) => sum + Number(user.subscription_balance_usd_cents),
      0,
    );

    console.log('📈 Summary Statistics:');
    console.log(`   Total Balance: $${(totalBalance / 100).toFixed(2)}`);
    console.log(
      `   Total Purchased Balance: $${(totalPurchased / 100).toFixed(2)}`,
    );
    console.log(
      `   Total Subscription Balance: $${(totalSubscription / 100).toFixed(2)}`,
    );
    console.log(
      `   Average Balance per User: $${(totalBalance / users.length / 100).toFixed(2)}\n`,
    );
  } catch (error) {
    console.error('❌ Error exporting users:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

// Parse command line arguments
const args = process.argv.slice(2);
const command = args[0];
const outputPath = args[1];

async function main() {
  if (!command || command === 'count') {
    await countUsers();
  } else if (command === 'active') {
    await showLatestActiveUsers();
  } else if (command === 'export') {
    await exportUsersToCSV(outputPath);
  } else {
    console.log('Usage:');
    console.log('  npm run users:count              # Count total users');
    console.log('  npm run users:active             # Show latest active users');
    console.log('  npm run users:export             # Export users to CSV');
    console.log(
      '  npm run users:export <path>      # Export users to specific path',
    );
    console.log('');
    console.log('Examples:');
    console.log('  npm run users:count');
    console.log('  npm run users:active');
    console.log('  npm run users:export');
    console.log('  npm run users:export ./my-export.csv');
    process.exit(1);
  }
}

main();
