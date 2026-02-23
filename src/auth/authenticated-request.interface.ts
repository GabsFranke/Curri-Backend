import type { Request } from 'express';;
import { AppUser } from '@prisma/client'; // Assuming AppUser is the correct type from Prisma

export interface AuthenticatedRequest extends Request {
  user: AppUser; // This will be populated by JwtStrategy.validate()
}
