import { bootstrapMicroservice } from '@app/common';
import { GatewayModule } from './gateway.module';

void bootstrapMicroservice(GatewayModule, {
  serviceName: 'ApiGateway',
  title: 'GiftMatch — API Gateway (Single Entry Point)',
  description:
    'Điểm vào duy nhất (Port 8080): Định tuyến tới 5 Microservices, áp dụng chính sách xác thực JWT tập trung & Rate Limit. Tuyệt đối không chứa logic nghiệp vụ.',
  defaultPort: 8080,
  portEnvKey: 'GATEWAY_PORT',
  rawBody: true,
  tags: [
    {
      name: 'API Gateway (Routing, JWT Policy & Health)',
      description: 'Định tuyến, kiểm tra JWT và tổng hợp sức khỏe 5 Services',
    },
  ],
});
