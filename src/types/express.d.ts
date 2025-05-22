// Import your AppUser type. Adjust the path as necessary.
// If your UsersService.findOrCreate returns a Prisma model,
// you might import it from '@prisma/client' or your specific user entity definition.
// For example: import { User as AppUser } from '@prisma/client';
// Or if you have a DTO/interface:
// import { AppUser } from '../users/users.interface'; // or users.dto.ts

// Placeholder - replace with your actual AppUser type import
interface AppUser {
  id: string; // or auth0_user_id
  email: string;
  // Add other properties that your UsersService.findOrCreate returns
  // and that you expect in req.user
}

declare namespace Express {
  export interface Request {
    user?: AppUser; // Use your actual AppUser type here
  }
}
