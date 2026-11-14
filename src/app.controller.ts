import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get()
  getHealth() {
    return {
      status: 'ok',
      service: 'Curri API',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
    };
  }
}
