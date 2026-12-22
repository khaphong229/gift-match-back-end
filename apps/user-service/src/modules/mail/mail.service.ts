import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import fs from 'fs';
import path from 'path';
import { MailData } from './interfaces/mail-data.interface';
import { MailerService } from './mailer.service';
import { Attachment } from 'nodemailer/lib/mailer';
import { AllConfigType } from '../../config/config.type';

@Injectable()
export class MailService {
  constructor(
    private readonly mailerService: MailerService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  private getTemplatePath(templateFileName: string): string {
    const candidates = [
      path.join(__dirname, 'mail-templates', templateFileName),
      path.join(
        this.configService.getOrThrow('app.workingDirectory', { infer: true }),
        'apps',
        'user-service',
        'src',
        'modules',
        'mail',
        'mail-templates',
        templateFileName,
      ),
      path.join(
        this.configService.getOrThrow('app.workingDirectory', { infer: true }),
        'src',
        'modules',
        'mail',
        'mail-templates',
        templateFileName,
      ),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return candidates[0];
  }

  private getImagePath(imageFileName: string): string {
    const candidates = [
      path.join(__dirname, 'images', imageFileName),
      path.join(
        this.configService.getOrThrow('app.workingDirectory', { infer: true }),
        'apps',
        'user-service',
        'src',
        'modules',
        'mail',
        'images',
        imageFileName,
      ),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return candidates[0];
  }

  /** Logo nhúng dạng CID (`src="cid:gigi-mark"`), hiển thị ngay cả khi client chặn ảnh từ URL ngoài. */
  private getLogoAttachment(): Attachment {
    return {
      filename: 'gigi-mark.png',
      path: this.getImagePath('gigi-mark.png'),
      cid: 'gigi-mark',
    };
  }

  sendSignUpOtp(
    mailData: MailData<{ otp: string; minutes: number }>,
  ): Promise<void> {
    return this.sendOtp(mailData, 'xác thực tài khoản');
  }

  sendPasswordResetOtp(
    mailData: MailData<{ otp: string; minutes: number }>,
  ): Promise<void> {
    return this.sendOtp(mailData, 'đặt lại mật khẩu');
  }

  private async sendOtp(
    mailData: MailData<{ otp: string; minutes: number }>,
    purpose: 'xác thực tài khoản' | 'đặt lại mật khẩu',
  ): Promise<void> {
    const emailTitle =
      purpose === 'đặt lại mật khẩu'
        ? '[GiftMatch] Mã OTP đặt lại mật khẩu'
        : '[GiftMatch] Mã xác thực OTP';

    await this.mailerService.sendMail({
      to: mailData.to,
      subject: emailTitle,
      text: `Mã ${purpose} GiftMatch của bạn là ${mailData.data.otp}. Mã có hiệu lực trong ${mailData.data.minutes} phút và chỉ dùng được một lần. Không chia sẻ mã này với bất kỳ ai.`,
      templatePath: this.getTemplatePath('activation-otp.hbs'),
      attachments: [this.getLogoAttachment()],
      context: {
        title: emailTitle,
        purpose,
        otp: mailData.data.otp,
        digits: mailData.data.otp.split(''),
        minutes: mailData.data.minutes,
        // Email gửi người dùng cuối hiển thị tên thương hiệu, không dùng APP_NAME ("GiftMatch API").
        app_name: 'GiftMatch',
      },
    });
  }

  async userSignUp(mailData: MailData<{ hash: string }>): Promise<void> {
    const emailConfirmTitle = 'Xác nhận địa chỉ Email — GiftMatch';
    const text1 = 'Chào mừng bạn đến với GiftMatch!';
    const text2 = 'Cảm ơn bạn đã đăng ký tài khoản tại';
    const text3 =
      'Vui lòng nhấn vào nút bên dưới để xác nhận địa chỉ email của bạn.';

    const url = new URL(
      this.configService.getOrThrow('app.frontendDomain', {
        infer: true,
      }) + '/confirm-email',
    );
    url.searchParams.set('hash', mailData.data.hash);

    await this.mailerService.sendMail({
      to: mailData.to,
      subject: emailConfirmTitle,
      text: `${url.toString()} ${emailConfirmTitle}`,
      templatePath: this.getTemplatePath('activation.hbs'),
      context: {
        title: emailConfirmTitle,
        url: url.toString(),
        actionTitle: emailConfirmTitle,
        app_name: this.configService.get('app.name', { infer: true }),
        text1,
        text2,
        text3,
      },
    });
  }

  async forgotPassword(
    mailData: MailData<{ hash: string; tokenExpires: number }>,
  ): Promise<void> {
    const resetPasswordTitle = '[GiftMatch] Đặt lại mật khẩu';
    // Thời hạn liên kết theo AUTH_FORGOT_TOKEN_EXPIRES_IN, làm tròn lên theo phút để hiển thị.
    const minutes = Math.max(
      1,
      Math.ceil((mailData.data.tokenExpires - Date.now()) / 60_000),
    );

    const resetPath =
      process.env.FRONTEND_RESET_PASSWORD_PATH ?? '/password-change';
    const frontendDomain = this.configService.getOrThrow('app.frontendDomain', {
      infer: true,
    });
    const url = new URL(
      `${frontendDomain}${resetPath.startsWith('/') ? resetPath : `/${resetPath}`}`,
    );
    url.searchParams.set('hash', mailData.data.hash);
    url.searchParams.set('expires', mailData.data.tokenExpires.toString());

    await this.mailerService.sendMail({
      to: mailData.to,
      subject: resetPasswordTitle,
      text: `Bạn vừa yêu cầu đặt lại mật khẩu GiftMatch. Mở liên kết sau để tạo mật khẩu mới (hiệu lực ${minutes} phút): ${url.toString()}. Nếu bạn không yêu cầu, hãy bỏ qua email này.`,
      templatePath: this.getTemplatePath('reset-password.hbs'),
      attachments: [this.getLogoAttachment()],
      context: {
        title: resetPasswordTitle,
        url: url.toString(),
        minutes,
        app_name: 'GiftMatch',
      },
    });
  }

  async confirmNewEmail(mailData: MailData<{ hash: string }>): Promise<void> {
    const emailConfirmTitle = 'Xác nhận địa chỉ Email mới — GiftMatch';
    const text1 = 'Yêu cầu thay đổi địa chỉ Email';
    const text2 = 'Bạn vừa yêu cầu cập nhật địa chỉ email mới trên';
    const text3 =
      'Vui lòng nhấn vào nút bên dưới để xác nhận địa chỉ email mới của bạn.';

    const url = new URL(
      this.configService.getOrThrow('app.frontendDomain', {
        infer: true,
      }) + '/confirm-new-email',
    );
    url.searchParams.set('hash', mailData.data.hash);

    await this.mailerService.sendMail({
      to: mailData.to,
      subject: emailConfirmTitle,
      text: `${url.toString()} ${emailConfirmTitle}`,
      templatePath: this.getTemplatePath('confirm-new-email.hbs'),
      context: {
        title: emailConfirmTitle,
        url: url.toString(),
        actionTitle: emailConfirmTitle,
        app_name: this.configService.get('app.name', { infer: true }),
        text1,
        text2,
        text3,
      },
    });
  }

  async sendSubscriptionRenewalReminder(
    mailData: MailData<{
      recipientName: string;
      planCode: string;
      planName: string;
      expiresAtFormatted: string;
      daysRemaining: number;
      renewUrl?: string;
    }>,
  ): Promise<void> {
    const appName =
      this.configService.get('app.name', { infer: true }) ?? 'GiftMatch';
    const frontendDomain = (
      this.configService.get('app.frontendDomain', { infer: true }) ??
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    const renewUrl =
      mailData.data.renewUrl?.trim() ||
      `${frontendDomain}/thanh-toan?planCode=${encodeURIComponent(mailData.data.planCode)}`;

    const emailTitle = `[${appName}] Gói ${mailData.data.planName} sắp hết hạn sau ${mailData.data.daysRemaining} ngày`;

    await this.mailerService.sendMail({
      to: mailData.to,
      subject: emailTitle,
      text: `Xin chào ${mailData.data.recipientName}, gói ${mailData.data.planName} của bạn sẽ hết hạn vào ${mailData.data.expiresAtFormatted} (còn ${mailData.data.daysRemaining} ngày). Hệ thống không tự động gia hạn; vui lòng thanh toán gia hạn bằng QR tại ${renewUrl}. Nếu không gia hạn, tài khoản sẽ tự động chuyển về gói FREE khi hết hạn.`,
      templatePath: this.getTemplatePath('subscription-renewal-reminder.hbs'),
      context: {
        title: emailTitle,
        app_name: appName,
        recipientName: mailData.data.recipientName,
        planName: mailData.data.planName,
        expiresAtFormatted: mailData.data.expiresAtFormatted,
        daysRemaining: mailData.data.daysRemaining,
        renewUrl,
      },
    });
  }
}
