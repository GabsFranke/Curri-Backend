import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { DatabaseModule } from '../database/database.module'; // Import DatabaseModule

@Module({
  imports: [DatabaseModule], // Import DatabaseModule to make PrismaService available
  providers: [UsersService],
  exports: [UsersService], // Export UsersService so other modules can use it
})
export class UsersModule {}
