import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ResilientHttpService } from '@app/common';
import { UserEntity } from '../users/entities/user.entity';
import { WishlistItemEntity } from './entities/wishlist-item.entity';
import { WishlistShareEntity } from './entities/wishlist-share.entity';
import { WishlistsController } from './wishlists.controller';
import { WishlistsService } from './wishlists.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      WishlistItemEntity,
      WishlistShareEntity,
      UserEntity,
    ]),
  ],
  controllers: [WishlistsController],
  providers: [WishlistsService, ResilientHttpService],
})
export class WishlistsModule {}
