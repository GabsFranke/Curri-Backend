import { ChatRole, Prisma } from '@prisma/client';
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsOptional,
  IsObject,
  IsNumber,
} from 'class-validator';

export class AddChatMessageDto {
  @IsString()
  @IsNotEmpty()
  auth0_user_id: string;

  @IsString()
  @IsNotEmpty()
  session_id: string;

  @IsEnum(ChatRole)
  @IsNotEmpty()
  role: ChatRole;

  @IsString()
  @IsNotEmpty()
  content: string;

  @IsString()
  @IsOptional()
  agent_type?: string;

  @IsObject()
  @IsOptional()
  metadata?: Record<string, unknown>;

  @IsNumber()
  @IsOptional()
  elapsed_time?: number;

  @IsOptional()
  credits_used?: Prisma.Decimal;
}
