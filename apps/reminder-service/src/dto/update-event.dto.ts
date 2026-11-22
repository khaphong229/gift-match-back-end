import { ApiProperty, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateEventDto } from './create-event.dto';

export class UpdateEventDto extends PartialType(CreateEventDto) {
  @ApiProperty({
    example: true,
    required: false,
    description: 'Trạng thái hoạt động của sự kiện / lịch nhắc',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
