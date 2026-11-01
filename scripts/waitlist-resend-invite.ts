import { PrismaClient, WaitlistStatus } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';
import { LoggerService } from '../src/logger/logger.service';
import { EmailService } from '../src/email/email.service';
import { ConfigService } from '@nestjs/config';
import * as dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function main() {
  try {
    const email = process.argv[2];

    if (!email) {
      console.error('❌ Error: Email address is required');
      console.log('\nUsage: npm run waitlist:resend-invite <email>');
      console.log('Example: npm run waitlist:resend-invite user@example.com');
      process.exit(1);
    }

    console.log(`📧 Resending invitation email to: ${email}\n`);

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
        
        return defaultValue;
      },
    } as ConfigService;

    // Create logger service
    const loggerService = new LoggerService('WaitlistResendInviteScript');

    // Create email service
    const emailService = new EmailService(configService, loggerService);

    // Verify email service is ready
    console.log('🔌 Verifying email service connection...');
    const isEmailReady = await emailService.verifyConnection();
    if (!isEmailReady) {
      console.error('❌ Email service connection failed. Please check your email configuration.');
      process.exit(1);
    }
    console.log('✅ Email service ready\n');

    // Find the waitlist entry
    const entry = await prisma.waitlistEntry.findUnique({
      where: { email },
    });

    if (!entry) {
      console.error(`❌ No waitlist entry found for email: ${email}`);
      process.exit(1);
    }

    if (entry.status !== WaitlistStatus.APPROVED) {
      console.error(`❌ Entry status is ${entry.status}, not APPROVED`);
      console.log('   Only APPROVED entries can have invitation emails resent.');
      process.exit(1);
    }

    if (!entry.invite_token) {
      console.error('❌ No invite token found for this entry');
      console.log('   The entry may not have been properly approved.');
      process.exit(1);
    }

    // Resend invitation email
    console.log('📤 Sending invitation email...');
    await emailService.sendInvitationEmail(
      entry.email,
      entry.invite_token,
      entry.name || undefined,
    );

    console.log('✅ Invitation email sent successfully!');
    console.log(`\n📋 Entry details:`);
    console.log(`   Email: ${entry.email}`);
    console.log(`   Status: ${entry.status}`);
    console.log(`   Invited at: ${entry.invited_at?.toISOString() || 'N/A'}`);
    console.log(`   Token: ${entry.invite_token}`);
    console.log(`\n🔗 Invite link: ${process.env.FRONTEND_URL || 'http://localhost:3000'}/invite/${entry.invite_token}`);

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
