import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

interface RequestWithUser {
  user?: {
    sub: string;
  };
  ip: string;
}

@Injectable()
export class CustomThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: RequestWithUser): Promise<string> {
    // Use user ID if authenticated, otherwise fall back to IP
    return Promise.resolve(req.user?.sub || req.ip);
  }
}
