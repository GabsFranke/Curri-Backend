import { Controller, Get, UseGuards, Req } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';;

@Controller('test')
export class TestController {
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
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
