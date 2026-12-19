import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateEventDto {
  @ApiProperty({ example: 1, description: 'ID người dùng sở hữu sự kiện' })
  @IsInt()
  userId: number;

  @ApiProperty({
    example: 'tranghz2003@gmail.com',
    required: false,
    description: 'Email người dùng nhận thông báo',
  })
  @IsOptional()
  @IsString()
  userEmail?: string;

  @ApiProperty({
    example: 1,
    required: false,
    description:
      'ID người nhận quà (thuộc SVC-1 user-service, hoặc 0 nếu người nhận mới)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  recipientId?: number;

  @ApiProperty({
    example: 'Chị Lan',
    required: false,
    description: 'Tên người nhận quà (snapshot)',
  })
  @IsOptional()
  @IsString()
  recipientNameSnapshot?: string;

  @ApiProperty({
    example: 'Gia đình',
    required: false,
    description:
      'Mối quan hệ với người nhận (Gia đình, Bạn bè, Người yêu, Đồng nghiệp...)',
  })
  @IsOptional()
  @IsString()
  recipientRelationship?: string;

  @ApiProperty({ example: 'Sinh nhật Chị Lan', description: 'Tên sự kiện' })
  @IsString()
  @IsNotEmpty({ message: 'Tên sự kiện không được để trống' })
  @MaxLength(150, { message: 'Tên sự kiện tối đa 150 ký tự' })
  title: string;

  @ApiProperty({
    example: 'BIRTHDAY',
    description:
      'Loại sự kiện: BIRTHDAY | ANNIVERSARY | WORK_ANNIVERSARY | HOLIDAY | OTHER',
  })
  @IsString()
  @IsNotEmpty()
  eventType: string;

  @ApiProperty({
    example: 'LUNAR',
    description: 'Loại lịch: SOLAR (Dương lịch) | LUNAR (Âm lịch)',
    enum: ['SOLAR', 'LUNAR'],
  })
  @IsString()
  @IsNotEmpty()
  calendarType: 'SOLAR' | 'LUNAR';

  @ApiProperty({ example: 15, description: 'Ngày trong tháng (1 - 31)' })
  @IsInt()
  @Min(1, { message: 'Ngày phải từ 1 trở lên' })
  @Max(31, { message: 'Ngày không vượt quá 31' })
  eventDay: number;

  @ApiProperty({ example: 8, description: 'Tháng trong năm (1 - 12)' })
  @IsInt()
  @Min(1, { message: 'Tháng phải từ 1 đến 12' })
  @Max(12, { message: 'Tháng phải từ 1 đến 12' })
  eventMonth: number;

  @ApiProperty({
    example: 1985,
    required: false,
    description: 'Năm sinh / năm bắt đầu kỷ niệm (tuỳ chọn)',
  })
  @IsOptional()
  @IsInt()
  eventYear?: number;

  @ApiProperty({
    example: false,
    required: false,
    description: 'Có phải tháng Âm lịch nhuận không',
  })
  @IsOptional()
  @IsBoolean()
  isLeapLunarMonth?: boolean;

  @ApiProperty({
    example: true,
    required: false,
    description: 'Sự kiện có lặp lại hàng năm không (mặc định: true)',
  })
  @IsOptional()
  @IsBoolean()
  repeatYearly?: boolean;

  @ApiProperty({
    example: [7, 3, 1],
    required: false,
    description: 'Các mốc ngày nhắc trước (vd: 7, 3, 1 ngày)',
  })
  @IsOptional()
  @IsArray()
  remindDaysBefore?: number[];

  @ApiProperty({
    example: '08:00',
    required: false,
    description: 'Giờ gửi nhắc hẹn (hh:mm, mặc định 08:00)',
  })
  @IsOptional()
  @IsString()
  remindTime?: string;

  @ApiProperty({
    example: ['WEB_PUSH', 'EMAIL'],
    required: false,
    description: 'Kênh nhận thông báo nhắc quà',
  })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty({ message: 'Phải chọn ít nhất một kênh nhận nhắc' })
  @IsIn(['WEB_PUSH', 'EMAIL', 'IN_APP'], {
    each: true,
    message: 'Kênh nhận nhắc không hợp lệ',
  })
  notifyChannels?: string[];

  @ApiProperty({
    example: false,
    required: false,
    description: 'Sự kiện đã có quà / đã chuẩn bị quà',
  })
  @IsOptional()
  @IsBoolean()
  giftPrepared?: boolean;

  @ApiProperty({
    example: 'Chị thích trà thảo mộc, tránh nước hoa mùi gắt',
    required: false,
    description: 'Ghi chú thêm cho sự kiện',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Ghi chú tối đa 200 ký tự' })
  notes?: string;
}
