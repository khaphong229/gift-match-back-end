import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ParseAiIntentDto {
  @ApiProperty({
    example: 'Tìm quà sinh nhật cho mẹ, thích trà thảo mộc tầm 500k',
    description: 'Nội dung tin nhắn người dùng nhập vào GiGi AI chat',
  })
  @IsString()
  @IsNotEmpty({ message: 'Nội dung tin nhắn không được để trống' })
  @MaxLength(1000, {
    message: 'Nội dung tin nhắn không được vượt quá 1000 ký tự',
  })
  message: string;
}

export interface GigiExtractedCriteria {
  relationship?: string;
  recipientName?: string;
  gender?: 'male' | 'female' | 'unknown'; // MỚI
  ageRange?: string; // MỚI: vd "50-65", "18-25"
  relationshipStage?:
    | 'new_dating'
    | 'dating'
    | 'committed'
    | 'married'
    | 'unknown'; // MỚI
  occasion?: string;
  occasionSlug?: string;
  budgetMin?: number;
  budgetMax?: number;
  interestSlugs?: string[];
  interests?: string[];
  meaningSlugs?: string[];
  meanings?: string[];
  emotionalTone?: string;
  tone?:
    | 'romantic'
    | 'formal'
    | 'casual'
    | 'nurturing'
    | 'celebratory'
    | 'healing'; // MỚI
  avoidSlugs?: string[]; // MỚI
  missingFields?: string[]; // MỚI
  confidence?: number; // MỚI: 0.0-1.0
  needsClarification?: boolean; // MỚI
  clarificationQuestion?: string; // MỚI
  greetingAdvice?: string;
}

export interface GigiAiParsedResult {
  isGiftRelated: boolean;
  refusalMessage?: string;
  extractedCriteria: GigiExtractedCriteria;
  source: 'gemini' | 'rule_based_fallback' | 'cache';
}
