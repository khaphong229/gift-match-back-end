import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Query,
  HttpStatus,
  HttpCode,
  SerializeOptions,
} from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../roles/roles.decorator';
import { RoleEnum } from '../roles/roles.enum';
import { AuthGuard } from '@nestjs/passport';
import {
  InfinityPaginationResponse,
  InfinityPaginationResponseDto,
} from '../../utils/dto/infinity-pagination-response.dto';
import { NullableType } from '../../utils/types/nullable.type';
import { QueryUserDto } from './dto/query-user.dto';
import { UserEntity } from './entities/user.entity';
import { UsersService } from './users.service';
import { RolesGuard } from '../roles/roles.guard';
import { infinityPagination } from '../../utils/infinity-pagination';

@ApiBearerAuth()
@Roles(RoleEnum.admin)
@UseGuards(AuthGuard('jwt'), RolesGuard)
@ApiTags('Users')
@Controller({
  path: 'users',
  version: '1',
})
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @ApiOperation({ summary: 'Tạo người dùng mới (Dành cho Admin)' })
  @ApiCreatedResponse({
    type: UserEntity,
  })
  @SerializeOptions({
    groups: ['admin'],
  })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() createProfileDto: CreateUserDto): Promise<UserEntity> {
    return this.usersService.create(createProfileDto);
  }

  @ApiOperation({
    summary: 'Danh sách người dùng có phân trang & lọc (Dành cho Admin)',
  })
  @ApiOkResponse({
    type: InfinityPaginationResponse(UserEntity),
  })
  @SerializeOptions({
    groups: ['admin'],
  })
  @Get()
  @HttpCode(HttpStatus.OK)
  async findAll(
    @Query() query: QueryUserDto,
  ): Promise<InfinityPaginationResponseDto<UserEntity>> {
    const page = query?.page ?? 1;
    let limit = query?.limit ?? 10;
    if (limit > 50) {
      limit = 50;
    }

    const { data, totalItems } = await this.usersService.findManyWithPagination(
      {
        filterOptions: query?.filters,
        sortOptions: query?.sort,
        paginationOptions: {
          page,
          limit,
        },
      },
    );

    return infinityPagination(data, { page, limit }, totalItems);
  }

  @ApiOperation({ summary: 'Xem chi tiết người dùng theo ID (Dành cho Admin)' })
  @ApiOkResponse({
    type: UserEntity,
  })
  @SerializeOptions({
    groups: ['admin'],
  })
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'id',
    type: String,
    required: true,
  })
  findOne(
    @Param('id') id: UserEntity['id'],
  ): Promise<NullableType<UserEntity>> {
    return this.usersService.findById(id);
  }

  @ApiOperation({
    summary: 'Cập nhật thông tin người dùng theo ID (Dành cho Admin)',
  })
  @ApiOkResponse({
    type: UserEntity,
  })
  @SerializeOptions({
    groups: ['admin'],
  })
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'id',
    type: String,
    required: true,
  })
  update(
    @Param('id') id: UserEntity['id'],
    @Body() updateProfileDto: UpdateUserDto,
  ): Promise<UserEntity | null> {
    return this.usersService.update(id, updateProfileDto);
  }

  @ApiOperation({
    summary: 'Xóa vĩnh viễn người dùng theo ID (Dành cho Admin)',
  })
  @Delete(':id')
  @ApiParam({
    name: 'id',
    type: String,
    required: true,
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: UserEntity['id']): Promise<void> {
    return this.usersService.hardRemove(id);
  }
}
