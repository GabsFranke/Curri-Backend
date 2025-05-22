import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AppUser } from '@prisma/client'; // Import the generated type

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
      const userData: any = {
        auth0_user_id: auth0UserId,
      };
      if (email) {
        // Only add email to data if it's defined
        userData.email = email;
      }
      // Removed console.warn as Auth0 Action should ensure email is present.
      // If email were not present, and the schema requires it, Prisma would throw an error.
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
