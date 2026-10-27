import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { EmailModule } from '../email/email.module';
import { StorageModule } from '../storage/storage.module';
import { BlogController } from './blog.controller';
import { BlogPublishKeyGuard } from './blog-publish-key.guard';
import { BlogReportService } from './blog-report.service';
import { BlogService } from './blog.service';

/**
 * The public blog: reads for everyone; publishing, and emailing the
 * agent's report on a post, with the blog key.
 */
@Module({
  imports: [DatabaseModule, StorageModule, EmailModule],
  controllers: [BlogController],
  providers: [BlogService, BlogReportService, BlogPublishKeyGuard],
})
export class BlogModule {}
