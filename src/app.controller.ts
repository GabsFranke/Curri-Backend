import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHealth() {
    return {
      status: 'ok',
      service: 'Curri API',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
    };
  }

  @Get('hello')
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('error')
  throwError(): void {
    throw new HttpException('This is a test error', HttpStatus.BAD_REQUEST);
  }
}
