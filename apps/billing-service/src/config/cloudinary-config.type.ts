/**
 * Cấu hình tích hợp Cloudinary Video Upload cho kho video nhận thưởng (`SVC-5`).
 * Thiếu thông tin xác thực => fail-closed (`503 CLOUDINARY_NOT_CONFIGURED`) khi gọi API upload.
 */
export interface CloudinaryConfig {
  readonly cloudName: string | null;
  readonly apiKey: string | null;
  readonly apiSecret: string | null;
  readonly rewardVideoFolder: string;
  readonly maxVideoBytes: number;
  readonly timeoutMs: number;
}
