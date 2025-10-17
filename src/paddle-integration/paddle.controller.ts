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
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { LoggerService } from '../logger/logger.service';

@Controller('paddle')
@UseGuards(AuthGuard('jwt'))
export class PaddleController {
  constructor(
    private readonly paddleService: PaddleService,
    private readonly logger: LoggerService,
  ) {}
}
