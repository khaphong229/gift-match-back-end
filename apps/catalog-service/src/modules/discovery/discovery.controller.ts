import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '@app/common';
import { DiscoveryService } from './discovery.service';

@ApiTags('Catalog & Discovery (M03 & M07)')
@Controller({ path: 'discovery', version: '1' })
export class DiscoveryController {
  constructor(private readonly discoveryService: DiscoveryService) {}

  @Get('home')
  @ResponseMessage('Lấy dữ liệu trang chủ Discovery thành công')
  @ApiOperation({
    summary:
      'Trang chủ Daily Discovery (Today Meaning, Featured Deals, Daily Gift Ideas, Trending, Collections)',
  })
  getDiscoveryHome() {
    return this.discoveryService.getDiscoveryHome();
  }
}
