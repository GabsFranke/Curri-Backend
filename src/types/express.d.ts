import { AppUser as ActualAppUser } from '@prisma/client';

declare global {
  namespace Express {
    export interface Request {
      user?: ActualAppUser;
    }
  }
}
