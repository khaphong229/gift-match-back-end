import { bootstrapMicroservice } from '@app/common';
import { MatchingModule } from './matching.module';

void bootstrapMicroservice(MatchingModule, {
  serviceName: 'MatchingService-SVC3',
  title: 'GiftMatch — SVC-3: Gift Matching Service API',
  description:
    'Microservice M04 (Gợi ý quà tặng 2 tầng, Rule-based Scoring & Luồng Saga nhiều bước) — Phụ trách: Minh (DB: matching_db)',
  defaultPort: 3003,
  portEnvKey: 'MATCHING_SERVICE_PORT',
  tags: [
    {
      name: 'Gift Matching & Saga (M04)',
      description: 'Phiên gợi ý quà, chấm điểm và lưu gợi ý',
    },
    {
      name: 'Gift Matching Admin (ADM05)',
      description: 'Quản trị viên xem/xóa phiên gợi ý và thống kê',
    },
    { name: 'Health', description: 'Kiểm tra trạng thái hoạt động SVC-3' },
  ],
});
