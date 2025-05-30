import { Module } from '@nestjs/common';
import { ChatService } from './chat.service';
import { DatabaseModule } from '../database/database.module';
// import { EmbeddingModule } from '../embedding/embedding.module'; // For RAG in later phase

@Module({
  imports: [
    DatabaseModule,
    // EmbeddingModule, // Add when EmbeddingService is implemented
  ],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
