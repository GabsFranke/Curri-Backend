import { Module } from '@nestjs/common';
import { TestController } from './test.controller';
import { AuthModule } from '../auth/auth.module'; // Import AuthModule

@Module({
  imports: [AuthModule], // Import AuthModule to use AuthGuard
  controllers: [TestController],
})
export class TestModule {}
