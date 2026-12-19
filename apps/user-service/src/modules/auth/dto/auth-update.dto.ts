import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { FileDto } from '../../files/dto/file.dto';
import { Transform } from 'class-transformer';
import { lowerCaseTransformer } from '../../../utils/transformers/lower-case.transformer';

export class AuthUpdateDto {
  @ApiPropertyOptional({ type: () => FileDto })
  @IsOptional()
  photo?: FileDto | null;

  @ApiPropertyOptional({ example: 'John' })
  @IsOptional()
  @IsNotEmpty({ message: 'mustBeNotEmpty' })
  firstName?: string;

  @ApiPropertyOptional({ example: 'Doe' })
  @IsOptional()
  @IsNotEmpty({ message: 'mustBeNotEmpty' })
  lastName?: string;

  @ApiPropertyOptional({ example: 'John Doe' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fullName?: string;

  @ApiPropertyOptional({
    example: 'https://lh3.googleusercontent.com/a/xyz=s96-c',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsUrl(
    {
      protocols: ['https', 'http'],
      require_protocol: true,
      require_tld: false,
    },
    { message: 'invalidAvatarUrl' },
  )
  @MaxLength(2048)
  avatarUrl?: string | null;

  @ApiPropertyOptional({ example: true, type: Boolean })
  @IsOptional()
  @IsBoolean()
  isOnboarded?: boolean;

  @ApiPropertyOptional({ example: '0901234567', type: String, nullable: true })
  @IsOptional()
  @Matches(/^(0|\+84)\d{9}$/, { message: 'invalidPhone' })
  phone?: string | null;

  @ApiPropertyOptional({ example: '1995-10-25', type: String, nullable: true })
  @IsOptional()
  @IsDateString({}, { message: 'invalidBirthDate' })
  birthDate?: Date | null;

  @ApiPropertyOptional({
    example: 'male',
    enum: ['male', 'female', 'other'],
    nullable: true,
  })
  @IsOptional()
  @IsIn(['male', 'female', 'other'], { message: 'invalidGender' })
  gender?: string | null;

  @ApiPropertyOptional({ example: 'new.email@example.com' })
  @IsOptional()
  @IsNotEmpty()
  @IsEmail()
  @Transform(lowerCaseTransformer)
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNotEmpty()
  @MinLength(6)
  @MaxLength(64, { message: 'Mật khẩu không được vượt quá 64 ký tự' })
  password?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNotEmpty({ message: 'mustBeNotEmpty' })
  oldPassword?: string;
}
