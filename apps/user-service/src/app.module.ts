import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, DataSourceOptions } from 'typeorm';
import { UsersModule } from './modules/users/users.module';
import { FilesModule } from './modules/files/files.module';
import { AuthModule } from './modules/auth/auth.module';
import { SessionModule } from './modules/session/session.module';
import { MailModule } from './modules/mail/mail.module';
import { HomeModule } from './modules/home/home.module';
import { CrmModule } from './modules/crm/crm.module';
import { RecipientGiftsModule } from './modules/recipient-gifts/recipient-gifts.module';
import { RecipientsModule } from './modules/recipients/recipients.module';
import { WishlistsModule } from './modules/wishlists/wishlists.module';
import { TypeOrmConfigService } from './database/typeorm-config.service';
import databaseConfig from './database/config/database.config';
import authConfig from './modules/auth/config/auth.config';
import googleConfig from './modules/auth/config/google.config';
import appConfig from './config/app.config';
import mailConfig from './modules/mail/config/mail.config';
import fileConfig from './modules/files/config/file.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        databaseConfig,
        authConfig,
        googleConfig,
        appConfig,
        mailConfig,
        fileConfig,
      ],
      envFilePath: ['.env'],
    }),
    TypeOrmModule.forRootAsync({
      useClass: TypeOrmConfigService,
      dataSourceFactory: async (options?: DataSourceOptions) => {
        if (!options) {
          throw new Error('DataSourceOptions is required');
        }
        const dataSource = await new DataSource(options).initialize();
        if (options.type === 'postgres') {
          await dataSource.query(`
            DO $$
            BEGIN
              IF to_regclass('public."user"') IS NOT NULL THEN
                IF NOT EXISTS (
                  SELECT 1
                  FROM information_schema.columns
                  WHERE table_schema = 'public'
                    AND table_name = 'user'
                    AND column_name = 'full_name'
                ) THEN
                  ALTER TABLE "user" ADD COLUMN IF NOT EXISTS full_name VARCHAR(200);
                  CREATE INDEX IF NOT EXISTS idx_user_full_name ON "user"(full_name);
                END IF;
                IF NOT EXISTS (
                  SELECT 1
                  FROM information_schema.columns
                  WHERE table_schema = 'public'
                    AND table_name = 'user'
                    AND column_name = 'referred_by_code'
                ) THEN
                  ALTER TABLE "user" ADD COLUMN IF NOT EXISTS referred_by_code VARCHAR(32);
                END IF;
                UPDATE "user"
                SET full_name = NULLIF(TRIM(CONCAT_WS(' ', first_name, last_name)), '')
                WHERE full_name IS NULL
                  AND (first_name IS NOT NULL OR last_name IS NOT NULL);
              END IF;
            END $$;
          `);
        }
        return dataSource;
      },
    }),
    UsersModule,
    FilesModule,
    AuthModule,
    SessionModule,
    MailModule,
    HomeModule,
    CrmModule,
    RecipientsModule,
    RecipientGiftsModule,
    WishlistsModule,
  ],
})
export class AppModule {}
