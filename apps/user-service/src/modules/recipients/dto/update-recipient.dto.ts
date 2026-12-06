import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';
import {
  RecipientProfileFieldsDto,
  trimString,
} from './recipient-profile-fields.dto';

/**
 * Cập nhật một phần hồ sơ người nhận. Không cho đổi chủ sở hữu (`userId`).
 * `name` và `relationship` là cột NOT NULL nên chỉ được bỏ qua, không được gửi `null`.
 */
export class UpdateRecipientDto extends RecipientProfileFieldsDto {
  @ApiPropertyOptional({ example: 'Mẹ yêu' })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: 'MOTHER' })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  relationship?: string;
}
