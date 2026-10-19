import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { HomeService } from './home.service';
import { HomeController } from './home.controller';

describe('HomeModule', () => {
  let homeService: HomeService;
  let homeController: HomeController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HomeController],
      providers: [
        HomeService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue('GiftMatch API'),
          },
        },
      ],
    }).compile();

    homeService = module.get<HomeService>(HomeService);
    homeController = module.get<HomeController>(HomeController);
  });

  it('should return application name from HomeService', () => {
    expect(homeService.appInfo()).toEqual({ name: 'GiftMatch API' });
  });

  it('should return application info from HomeController', () => {
    expect(homeController.appInfo()).toEqual({ name: 'GiftMatch API' });
  });
});
