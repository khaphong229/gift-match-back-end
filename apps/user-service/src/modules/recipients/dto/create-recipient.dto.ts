import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  RecipientProfileFieldsDto,
  trimString,
} from './recipient-profile-fields.dto';

export const MAX_INT4 = 2_147_483_647;

/**
 * Không nhận `userId` từ body: chủ sở hữu hồ sơ lấy từ JWT của người gọi.
 * `userId` cũ client còn gửi sẽ bị ValidationPipe (`whitelist: true`) loại bỏ.
 */
export class CreateRecipientDto extends RecipientProfileFieldsDto {
  @ApiProperty({ example: 'Mẹ' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({ example: 'MOTHER' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  relationship: string;
}
