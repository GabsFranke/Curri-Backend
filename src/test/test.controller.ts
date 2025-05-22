import { Controller, Get, UseGuards, Req } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport'; // Comment out or remove original
// import { DebuggingJwtAuthGuard } from '../auth/debugging-jwt-auth.guard'; // Import the new guard
import { Request } from 'express'; // Import Request type

@Controller('test')
export class TestController {
  @UseGuards(AuthGuard('jwt')) // Apply the new Debugging JWT AuthGuard
  @Get('protected')
  getProtectedData(@Req() req: Request) {
    // The user object (returned by JwtStrategy.validate) is attached to the request
    return {
      message: 'This is protected data!',
      user: req.user, // Contains the AppUser object from JwtStrategy
    };
  }

  @Get('public')
  getPublicData() {
    return { message: 'This is public data!' };
  }
}
