import { Injectable } from '@nestjs/common';
import { agentKeyGuard } from '../common/guards/agent-key.guard';

/**
 * Lets a request through only with `Authorization: Bearer
 * <BLOG_PUBLISH_API_KEY>`; see `agentKeyGuard`.
 */
@Injectable()
export class BlogPublishKeyGuard extends agentKeyGuard(
  'BLOG_PUBLISH_API_KEY',
) {}
