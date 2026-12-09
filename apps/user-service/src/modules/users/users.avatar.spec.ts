import { ValidationPipe } from '@nestjs/common';
import { Repository } from 'typeorm';
import { AuthUpdateDto } from '../auth/dto/auth-update.dto';
import { FileEntity } from '../files/entities/file.entity';
import { FilesService } from '../files/files.service';
import validationOptions from '../../utils/validation-options';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserEntity } from './entities/user.entity';
import { UsersService } from './users.service';

describe('User avatar validation & UsersService sync', () => {
  const pipe = new ValidationPipe(validationOptions);

  it('should accept both https and local http upload URLs in AuthUpdateDto, CreateUserDto, and UpdateUserDto', async () => {
    const authHttps = (await pipe.transform(
      { avatarUrl: 'https://cdn.example.com/api/v1/files/a.png' },
      { type: 'body', metatype: AuthUpdateDto },
    )) as AuthUpdateDto;
    expect(authHttps.avatarUrl).toBe(
      'https://cdn.example.com/api/v1/files/a.png',
    );

    const authLocal = (await pipe.transform(
      { avatarUrl: 'http://localhost:8080/api/v1/files/a.png' },
      { type: 'body', metatype: AuthUpdateDto },
    )) as AuthUpdateDto;
    expect(authLocal.avatarUrl).toBe(
      'http://localhost:8080/api/v1/files/a.png',
    );

    const createDto = (await pipe.transform(
      {
        email: 'admin-create@example.com',
        password: 'Password123',
        avatarUrl: 'http://localhost:8080/api/v1/files/b.png',
      },
      { type: 'body', metatype: CreateUserDto },
    )) as CreateUserDto;
    expect(createDto.avatarUrl).toBe(
      'http://localhost:8080/api/v1/files/b.png',
    );

    const updateDto = (await pipe.transform(
      { avatarUrl: 'https://cdn.example.com/avatar.webp' },
      { type: 'body', metatype: UpdateUserDto },
    )) as UpdateUserDto;
    expect(updateDto.avatarUrl).toBe('https://cdn.example.com/avatar.webp');

    const clearedDto = (await pipe.transform(
      { avatarUrl: null },
      { type: 'body', metatype: UpdateUserDto },
    )) as UpdateUserDto;
    expect(clearedDto.avatarUrl).toBeNull();
  });

  it('should reject invalid or non-http(s) avatarUrl in AuthUpdateDto and UpdateUserDto', async () => {
    await expect(
      pipe.transform(
        { avatarUrl: 'javascript:alert(1)' },
        { type: 'body', metatype: AuthUpdateDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { avatarUrl: '/api/v1/files/relative.png' },
        { type: 'body', metatype: UpdateUserDto },
      ),
    ).rejects.toThrow();
  });

  it('should sync avatarUrl when photo is assigned or when avatarUrl is cleared in UsersService', async () => {
    const fileEntity = {
      id: 'file-uuid-1',
      path: '/api/v1/files/avatar-1.png',
    } as FileEntity;

    const existingUser = {
      id: 7,
      email: 'user7@example.com',
      avatarUrl: 'https://lh3.googleusercontent.com/old',
      photo: fileEntity,
    } as UserEntity;

    const usersRepository = {
      findOne: jest.fn(
        ({ where }: { where: { id?: number; email?: string } }) =>
          Promise.resolve(where.email ? null : existingUser),
      ),
      create: jest.fn((input: Partial<UserEntity>) => input as UserEntity),
      save: jest.fn((entity: UserEntity) => Promise.resolve(entity)),
    } as unknown as Repository<UserEntity>;

    const filesService = {
      findById: jest.fn().mockResolvedValue(fileEntity),
      resolvePublicUrl: jest.fn(
        (file: Pick<FileEntity, 'path'>) => `http://localhost:8080${file.path}`,
      ),
    } as unknown as FilesService;

    const service = new UsersService(usersRepository, filesService);

    const created = await service.create({
      email: 'new@example.com',
      photo: { id: 'file-uuid-1', path: '' },
    });
    expect(created.avatarUrl).toBe(
      'http://localhost:8080/api/v1/files/avatar-1.png',
    );

    const updatedWithPhotoOnly = await service.update(7, {
      photo: { id: 'file-uuid-1', path: '' },
    });
    expect(updatedWithPhotoOnly?.avatarUrl).toBe(
      'http://localhost:8080/api/v1/files/avatar-1.png',
    );

    const cleared = await service.update(7, { avatarUrl: null });
    expect(cleared?.avatarUrl).toBeNull();
    expect(cleared?.photo).toBeNull();
  });
});
