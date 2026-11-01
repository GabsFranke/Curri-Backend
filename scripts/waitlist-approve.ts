import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';
import { WaitlistService } from '../src/waitlist/waitlist.service';
import { LoggerService } from '../src/logger/logger.service';
import { EmailService } from '../src/email/email.service';
import { Auth0ManagementService } from '../src/auth/auth0-management.service';
import { BillingService } from '../src/billing/billing.service';
import { ConfigService } from '@nestjs/config';
import * as dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const prisma = new PrismaClient({ adapter: prismaAdapter() });

interface ApproveOptions {
  first?: number;
  emails?: string[];
  ids?: string[];
}

function parseArgs(): ApproveOptions {
  const args = process.argv.slice(2);
  const options: ApproveOptions = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg.startsWith('--first=')) {
      const first = parseInt(arg.split('=')[1], 10);
      if (isNaN(first) || first <= 0) {
        console.error(`Invalid first value: ${arg.split('=')[1]}. Must be a positive number`);
        process.exit(1);
      }
      options.first = first;
    } else if (arg.startsWith('--emails=')) {
      const emails = arg.split('=')[1].split(',').map((e) => e.trim());
      if (emails.length === 0 || emails.some((e) => !e)) {
        console.error('Invalid emails format. Use: --emails=email1@example.com,email2@example.com');
        process.exit(1);
      }
      options.emails = emails;
    } else if (arg.startsWith('--ids=')) {
      const ids = arg.split('=')[1].split(',').map((id) => id.trim());
      if (ids.length === 0 || ids.some((id) => !id)) {
        console.error('Invalid ids format. Use: --ids=uuid1,uuid2');
        process.exit(1);
      }
      options.ids = ids;
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      printHelp();
      process.exit(1);
    }
  }

  // Validate that at least one option is provided
  if (!options.first && !options.emails && !options.ids) {
    console.error('Error: You must specify at least one of: --first, --emails, or --ids');
    printHelp();
    process.exit(1);
  }

  // Validate that only one option is provided
  const optionsCount = [options.first, options.emails, options.ids].filter(Boolean).length;
  if (optionsCount > 1) {
    console.error('Error: You can only specify one of: --first, --emails, or --ids');
    printHelp();
    process.exit(1);
  }

  return options;
}

function printHelp() {
  console.log(`
Usage: npm run waitlist:approve [options]

Options:
  --first=<N>                  Approve the first N pending entries (oldest first)
  --emails=<email1,email2>     Approve specific entries by email (comma-separated)
  --ids=<id1,id2>              Approve specific entries by ID (comma-separated)
  --help, -h                   Show this help message

Examples:
  npm run waitlist:approve -- --first=10
  npm run waitlist:approve -- --emails=user1@example.com,user2@example.com
  npm run waitlist:approve -- --ids=uuid1,uuid2

Note: You must specify exactly one of the three options.
  `);
}

async function main() {
  try {
    const options = parseArgs();

    console.log('🎫 Approving waitlist entries...\n');

    // Create minimal config service for email service
    const configService = {
      get: (key: string, defaultValue?: any) => {
        // Email service configuration
        if (key === 'EMAIL_SERVICE') return process.env.EMAIL_SERVICE;
        if (key === 'EMAIL_FROM') return process.env.EMAIL_FROM || defaultValue;
        if (key === 'EMAIL_FROM_NAME') return process.env.EMAIL_FROM_NAME || defaultValue;
        if (key === 'FRONTEND_URL') return process.env.FRONTEND_URL || defaultValue;
        
        // SMTP configuration
        if (key === 'SMTP_HOST') return process.env.SMTP_HOST;
        if (key === 'SMTP_PORT') return process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : defaultValue;
        if (key === 'SMTP_SECURE') return process.env.SMTP_SECURE === 'true';
        if (key === 'SMTP_USER') return process.env.SMTP_USER;
        if (key === 'SMTP_PASS') return process.env.SMTP_PASS;
        
        // Gmail configuration
        if (key === 'GMAIL_USER') return process.env.GMAIL_USER;
        if (key === 'GMAIL_APP_PASSWORD') return process.env.GMAIL_APP_PASSWORD;
        
        // Auth0 Management API configuration
        if (key === 'AUTH0_M2M_DOMAIN') return process.env.AUTH0_M2M_DOMAIN;
        if (key === 'AUTH0_M2M_CLIENT_ID') return process.env.AUTH0_M2M_CLIENT_ID;
        if (key === 'AUTH0_M2M_CLIENT_SECRET') return process.env.AUTH0_M2M_CLIENT_SECRET;
        
        return defaultValue;
      },
    } as ConfigService;

    // Create logger service
    const loggerService = new LoggerService('WaitlistApproveScript');

    // Create email service
    const emailService = new EmailService(configService, loggerService);

    // Create Auth0 management service
    const auth0LoggerService = new LoggerService('Auth0ManagementService');
    const auth0ManagementService = new Auth0ManagementService(configService, auth0LoggerService);

    // Create billing service
    const billingLoggerService = new LoggerService('BillingService');
    const billingService = new BillingService(prisma as any, configService, billingLoggerService);

    // Verify email service is ready
    console.log('🔌 Verifying email service connection...');
    const isEmailReady = await emailService.verifyConnection();
    if (!isEmailReady) {
      console.error('❌ Email service connection failed. Please check your email configuration.');
      console.error('   Required environment variables:');
      console.error('   - EMAIL_SERVICE (smtp or gmail)');
      console.error('   - For Gmail: GMAIL_USER, GMAIL_APP_PASSWORD');
      console.error('   - For SMTP: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS');
      process.exit(1);
    }
    console.log('✅ Email service ready\n');

    // Create waitlist service
    const waitlistService = new WaitlistService(
      prisma as any,
      loggerService,
      emailService,
      auth0ManagementService,
      billingService,
    );

    // Determine which approval method to use
    let result: { approved: number; errors: string[] };

    if (options.first) {
      console.log(`Approving first ${options.first} pending entries...\n`);
      result = await waitlistService.approve(undefined, undefined, options.first);
    } else if (options.emails) {
      console.log(`Approving entries for emails: ${options.emails.join(', ')}\n`);
      result = await waitlistService.approve(undefined, options.emails, undefined);
    } else if (options.ids) {
      console.log(`Approving entries for IDs: ${options.ids.join(', ')}\n`);
      result = await waitlistService.approve(options.ids, undefined, undefined);
    } else {
      throw new Error('No approval criteria specified');
    }

    // Display results
    console.log('─'.repeat(60));
    console.log('📊 Approval Summary');
    console.log('─'.repeat(60));
    console.log(`✅ Successfully approved: ${result.approved}`);
    console.log(`❌ Errors: ${result.errors.length}`);
    console.log('─'.repeat(60));

    if (result.errors.length > 0) {
      console.log('\n⚠️  Errors encountered:');
      result.errors.forEach((error, index) => {
        console.log(`  ${index + 1}. ${error}`);
      });
    }

    if (result.approved > 0) {
      console.log(`\n✉️  ${result.approved} invitation email(s) sent successfully!`);
    }

    console.log('');

    // Exit with error code if there were errors
    if (result.errors.length > 0) {
      process.exit(1);
    }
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
