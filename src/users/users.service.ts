import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AppUser, Prisma } from '@prisma/client'; // Import the generated type and Prisma

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  // Finds a user by Auth0 ID, or creates one if it doesn't exist
  async findOrCreate(auth0UserId: string, email: string): Promise<AppUser> {
    // TODO: Implement logic to find user by auth0UserId
    // If user exists, return it
    // If user does not exist, create a new AppUser record with auth0UserId and email
    console.log(
      `findOrCreate called for Auth0 user: ${auth0UserId}, email: ${email}`,
    );
    // Placeholder implementation:
    let user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });

    if (!user) {
      const userData: Prisma.AppUserCreateInput = {
        auth0_user_id: auth0UserId,
        // email is a required field in the AppUser model based on typical setups,
        // and the findOrCreate signature implies it will always be provided.
        // If email can be undefined and is optional in the DB,
        // this logic would need adjustment and the model would need to reflect that.
        email: email,
      };
      // The `if (email)` check for adding to userData is removed because:
      // 1. The `email` parameter in `findOrCreate(auth0UserId: string, email: string)` is typed as `string`,
      //    implying it's always provided and not undefined/null.
      // 2. If `email` were optional in the database schema and could be omitted,
      //    the `Prisma.AppUserCreateInput` type would allow `email?: string | null`.
      //    However, the current function signature `email: string` suggests it's mandatory.
      // 3. The previous log message "Auth0 Action should ensure email is present" also supports this.

      user = await this.prisma.appUser.create({
        data: userData,
      });
      console.log(`Created new user record for Auth0 user: ${auth0UserId}`);
    } else {
      console.log(`Found existing user record for Auth0 user: ${auth0UserId}`);
    }

    return user;
  }

  // Finds a user by Auth0 ID
  async findByAuth0Id(auth0UserId: string): Promise<AppUser | null> {
    // TODO: Implement logic to find user by auth0UserId
    console.log(`findByAuth0Id called for Auth0 user: ${auth0UserId}`);
    return this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
  }

  // TODO: Add other necessary user management methods (e.g., update, delete) later
}
