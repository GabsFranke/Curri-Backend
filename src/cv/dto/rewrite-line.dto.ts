import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/** The longest instruction a rewrite takes (a quick choice key or free text). */
export const REWRITE_INSTRUCTION_MAX_LENGTH = 300;

/** The longest line a rewrite takes. */
export const REWRITE_TEXT_MAX_LENGTH = 5000;

/** The quick choices of the line menu, and what each asks of the model. */
export const REWRITE_QUICK_INSTRUCTIONS: Record<string, string> = {
  shorter: 'Make the line shorter: cut filler words and keep its key facts.',
  stronger:
    'Make the line stronger: lead with a strong action verb and the result, without adding facts.',
  more_specific:
    'Make the line more specific: use concrete details the line or the profile facts already state.',
  fix_grammar:
    'Fix the grammar, spelling and punctuation only; keep the wording otherwise.',
};

/** A dotted path into a CV's content, like `experience.0.highlights.2`. */
const CONTENT_PATH =
  /^[A-Za-z_][A-Za-z0-9_]*(\.([A-Za-z_][A-Za-z0-9_]*|\d+))*$/;

/** Some text that is not only whitespace. */
const NOT_BLANK = /\S/;

export class RewriteLineDto {
  @ApiProperty({
    description: "The line's dotted path in the CV's content",
    example: 'experience.0.highlights.2',
    maxLength: 200,
  })
  @IsString()
  @MaxLength(200)
  @Matches(CONTENT_PATH, { message: 'path must be a dotted content path' })
  path: string;

  @ApiProperty({
    description:
      "The line's text as the editor shows it; the CV must still hold exactly this text at `path`",
    maxLength: REWRITE_TEXT_MAX_LENGTH,
  })
  @IsString()
  @MaxLength(REWRITE_TEXT_MAX_LENGTH)
  @Matches(NOT_BLANK, { message: 'text must not be blank' })
  text: string;

  @ApiProperty({
    description: `A quick choice (${Object.keys(REWRITE_QUICK_INSTRUCTIONS).join(', ')}) or free text`,
    example: 'shorter',
    maxLength: REWRITE_INSTRUCTION_MAX_LENGTH,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(REWRITE_INSTRUCTION_MAX_LENGTH)
  @Matches(NOT_BLANK, { message: 'instruction must not be blank' })
  instruction: string;

  @ApiPropertyOptional({
    description:
      "The provider of the user's selected model (as on agent calls); the first configured provider when absent or not configured",
    example: 'bedrock',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  provider?: string;
}

export class RewriteLineResponseDto {
  @ApiProperty({ description: 'The rewritten line, as plain text' })
  text: string;
}
