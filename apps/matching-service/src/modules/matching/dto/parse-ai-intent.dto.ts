import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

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

  @ApiProperty({
    example: 1,
    required: false,
    description:
      'ID người dùng (fallback khi gọi trực tiếp không qua API Gateway JWT; ưu tiên header x-user-id)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({
    example: true,
    required: false,
    description:
      'Tự động đối chiếu hồ sơ CRM và tạo hồ sơ mới nếu phát hiện người nhận mới (mặc định: true khi có userId)',
  })
  @IsOptional()
  @IsBoolean()
  autoCreateRecipient?: boolean;
}

export interface GigiExtractedCriteria {
  recipientId?: number;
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

export interface CrmRecipientSummary {
  id: number;
  userId: number;
  name: string;
  relationship: string;
  gender?: string;
  ageGroup?: string;
  interestSlugs?: string[];
  avoidSlugs?: string[];
  budgetMin?: number;
  budgetMax?: number;
  completenessScore?: number;
  notes?: string;
}

export interface SuggestedRecipientPayload {
  userId: number;
  name: string;
  relationship: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  ageGroup?: string;
  interestSlugs: string[];
  avoidSlugs: string[];
  budgetMin?: number;
  budgetMax?: number;
  notes?: string;
}

export type ChatRecipientResolutionStatus =
  | 'MATCHED_EXISTING'
  | 'CREATED_NEW'
  | 'AMBIGUOUS'
  | 'NEEDS_CREATION'
  | 'QUOTA_EXCEEDED'
  | 'SKIPPED'
  | 'UNAVAILABLE';

export interface ChatRecipientResolution {
  status: ChatRecipientResolutionStatus;
  autoCreated: boolean;
  recipientId?: number;
  recipient?: CrmRecipientSummary;
  matchReason?: 'NAME_MATCH' | 'RELATIONSHIP_MATCH';
  candidates?: Array<{ id: number; name: string; relationship: string }>;
  suggestedProfile?: SuggestedRecipientPayload;
  message?: string;
}

export interface GigiAiParsedResult {
  isGiftRelated: boolean;
  refusalMessage?: string;
  extractedCriteria: GigiExtractedCriteria;
  recipientResolution?: ChatRecipientResolution;
  source: 'gemini' | 'rule_based_fallback' | 'cache';
}
