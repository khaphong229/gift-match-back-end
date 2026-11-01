import { NestFactory } from '@nestjs/core';
import { SeedModule } from './seed.module';
import { InitialSeedService } from './initial-seed.service';

const runSeed = async () => {
  const app = await NestFactory.create(SeedModule);
  await app.get(InitialSeedService).run();
  await app.close();
};

void runSeed();
