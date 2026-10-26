import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';
import { BlogController } from './blog.controller';
import { BlogPublishKeyGuard } from './blog-publish-key.guard';
import { BlogService } from './blog.service';

/** The public blog: reads for everyone, publishing with the blog key. */
@Module({
  imports: [DatabaseModule, StorageModule],
  controllers: [BlogController],
  providers: [BlogService, BlogPublishKeyGuard],
})
export class BlogModule {}
