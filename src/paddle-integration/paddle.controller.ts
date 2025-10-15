import {
  Controller,
  Post,
  Body,
  UseGuards,
  Req,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PaddleService } from './paddle.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { LoggerService } from '../logger/logger.service';

@Controller('paddle')
@UseGuards(AuthGuard('jwt'))
export class PaddleController {
  constructor(
    private readonly paddleService: PaddleService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Create a Paddle checkout session for purchasing credits
   * @param req The authenticated request
   * @param dto The checkout creation data containing price ID
   * @returns Object containing the checkout URL for redirect
   */
  @Post('checkout')
  async createCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateCheckoutDto,
  ): Promise<{ checkoutUrl: string }> {
    const auth0UserId = req.user.auth0_user_id;
    const email = req.user.email;

    if (!email) {
      this.logger.error(
        `User ${auth0UserId} does not have an email address`,
      );
      throw new HttpException(
        'User email is required for checkout',
        HttpStatus.BAD_REQUEST,
      );
    }

    this.logger.log(
      `Creating Paddle checkout for user ${auth0UserId} with price ID ${dto.priceId}`,
    );

    try {
      const result = await this.paddleService.createTransaction(
        auth0UserId,
        email,
        dto.priceId,
      );

      this.logger.log(
        `Successfully created checkout for user ${auth0UserId}`,
      );

      return result;
    } catch (error) {
      this.logger.error(
        `Failed to create checkout for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );

      throw new HttpException(
        'Failed to create checkout session',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
