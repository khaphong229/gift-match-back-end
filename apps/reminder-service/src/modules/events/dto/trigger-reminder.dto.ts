import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

/** Tham số giả lập sự cố catalog-service khi gửi nhắc thủ công (phục vụ kịch bản kiểm thử lỗi) */
export class TriggerReminderDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'Yêu cầu catalog-service giả lập sập (503) → reminder vẫn gửi với SENT_WITH_FALLBACK',
  })
  @IsOptional()
  @IsBoolean()
  simulateCatalogFail?: boolean;

  @ApiPropertyOptional({
    example: 5000,
    description:
      'Yêu cầu catalog-service trả lời chậm N ms (> 1500ms sẽ bị timeout ở phía reminder)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  simulateCatalogDelayMs?: number;
}

export class TriggerCronScanDto {
  @ApiPropertyOptional({
    example: true,
    description: 'Gửi cho mọi sự kiện đang bật, không cần đúng ngày mốc',
  })
  @IsOptional()
  @IsBoolean()
  forceAll?: boolean;

  @ApiPropertyOptional({
    example: false,
    description: 'Giả lập catalog-service sập trong lần quét này',
  })
  @IsOptional()
  @IsBoolean()
  simulateCatalogFail?: boolean;
}
