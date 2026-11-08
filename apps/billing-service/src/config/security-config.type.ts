export interface SecurityConfig {
  /**
   * Secret xác minh JWT do user-service phát hành (AUTH_JWT_SECRET).
   * null (chỉ ngoài production) = chưa cấu hình -> các guard JWT ở bước sau phải từ chối (fail closed).
   */
  jwtSecret: string | null;
  /** true nếu secret là placeholder/yếu (chỉ cho phép ngoài production). */
  jwtSecretIsWeak: boolean;
}
