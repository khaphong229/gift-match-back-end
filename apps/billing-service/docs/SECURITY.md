# Billing (SVC-5) — Ranh giới bảo mật (Auth, Service, Webhook)

Tài liệu này mô tả hợp đồng xác thực của Billing. Những mục đánh dấu **[ĐỀ XUẤT]** là đề xuất, cần nhóm thống nhất trước khi coi là chính thức.

## 1. Phân loại endpoint

| Endpoint | Loại | Yêu cầu |
|---|---|---|
| `GET /health`, `GET /api/v1/subscriptions/plans`, `GET /api/v1/subscriptions/direct-debit/banks` | Public | Không |
| `GET /api/v1/subscriptions/me` | USER | Bearer JWT (`@UserOwned()`). `userId` query (nếu gửi) phải trùng với JWT `sub` |
| `POST /api/v1/subscriptions/direct-debit/authorize` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ tài khoản từ JWT được khởi tạo mandate; mã hoá `phone` & `tokenRef` `AES-256-GCM` (`enc:v1:...`), không trả `tokenRef`/`subscriptionId` |
| `GET /api/v1/subscriptions/direct-debit/status` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ sở hữu mandate được xem (`403 FORBIDDEN_MANDATE_OWNER`); bỏ qua query redirect trình duyệt |
| `POST /api/v1/subscriptions/direct-debit/unlink` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ sở hữu mandate được huỷ liên kết (`403 FORBIDDEN_MANDATE_OWNER`); bảo toàn gói thuê bao đã thanh toán |
| `POST /api/v1/subscriptions/checkout` | USER | Bearer JWT (`@UserOwned()`). `userId` trong body (nếu gửi) phải trùng với JWT `sub` |
| `GET /api/v1/subscriptions/checkout/:orderId` | USER | Bearer JWT (`@UserOwned()`). Chỉ chủ đơn hàng (`tx.user_id === principal.userId`) được truy cập |
| `POST /api/v1/subscriptions/trial` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Fail-closed nếu `BILLING_TRIAL_ENABLED !== 'true'`; mỗi tài khoản tối đa 1 lần trial và chưa từng trả phí (`403 TRIAL_NOT_ELIGIBLE`) |
| `POST /api/v1/subscriptions/change-plan` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Đổi gói dịch vụ của chủ tài khoản; fail-closed `422 CHANGE_PLAN_POLICY_NOT_CONFIGURED` nếu nâng cấp tức thời chưa cấu hình proration |
| `POST /api/v1/subscriptions/cancel` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Huỷ gia hạn cuối kỳ (`cancelAtPeriodEnd=true`), giữ nguyên quyền lợi đến hết `expires_at`, không tự động unlink mandate |
| `PATCH /api/v1/subscriptions/auto-renew` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Bật/tắt auto-renew; chỉ cho bật khi có mandate `DIRECT_DEBIT` `ACTIVE` và consent tường minh; `BANK_TRANSFER` không bao giờ bật được auto-renew |
| `PATCH /api/v1/subscriptions/payment-method` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chấp nhận `BANK_TRANSFER` hoặc `DIRECT_DEBIT`; `DIRECT_DEBIT` yêu cầu mandate `ACTIVE` thuộc chủ tài khoản |
| `GET /api/v1/payments/history` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ tài khoản được xem lịch sử thanh toán; giữ snapshot bất biến và che toàn bộ secret |
| `GET /api/v1/payments/:paymentId/receipt` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ giao dịch (`403 FORBIDDEN_PAYMENT_OWNER`); chỉ cấp biên nhận nội bộ cho giao dịch đã xác minh (`isLegalElectronicInvoice: false`) |
| `GET /api/v1/payments/:paymentId/status` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Trạng thái từ DB + đối soát provider; `returnUrl` không bao giờ cấp quyền `PAID` |
| `GET /api/v1/admin/billing/dashboard` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; tổng hợp thực tế từ `billing_db` (`payment_transaction`, `user_subscription`, `coin_ledger`, `user_wallet`, `coin_withdrawal_request`, `voucher_redemption`, `referral_reward_record`), hỗ trợ lọc khoảng ngày `from..to`, không SQL JOIN chéo DB |
| `GET /api/v1/admin/billing/audit-logs` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chỉ đọc (`immutable: true`) bảng `billing_audit_log` (actor, action, resource, `requestId`, timestamp, `beforeData`/`afterData` đã che secret), lọc & sắp xếp whitelist |
| `GET /api/v1/admin/payments` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; phân trang, lọc và sắp xếp whitelist (`400 INVALID_SORT_OPTION`), ẩn tuyệt đối `tokenRef`, STK đầy đủ, SĐT thô và secret |
| `GET /api/v1/admin/payments/:paymentId` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; trả chi tiết vận hành/callback/retry/outbox đã mask secret kèm `sourceOfTruth` |
| `GET /api/v1/admin/subscriptions` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; phân trang, lọc trạng thái/gói/`autoRenew`, sắp xếp whitelist và chỉ trả `mandateSummary` đã che (`maskedAccount`, `maskedPhone`) |
| `GET /api/v1/admin/referrals` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; phân trang, lọc người mời/người được mời/trạng thái/giai đoạn, tổng hợp số liệu và sắp xếp whitelist |
| `GET /api/v1/admin/wallet/ledger` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chỉ đọc (`immutable: true`) bảng `coin_ledger` toàn hệ thống, lọc/sắp xếp whitelist, không có endpoint sửa bản ghi sổ cái đã ghi |
| `GET /api/v1/admin/billing/monitoring/readiness` | ADMIN | Bearer JWT (`@AdminAuth()`). Kiểm tra readiness của `billing_db`, cờ `shuttingDown`, số lượng Outbox chờ và trạng thái Circuit Breaker |
| `GET /api/v1/admin/billing/monitoring/metrics` | ADMIN | Bearer JWT (`@AdminAuth()`). Xuất bộ đếm và gauges vận hành thời gian thực của Billing |
| `GET /api/v1/admin/billing/reconciliation/report` | ADMIN | Bearer JWT (`@AdminAuth()`). Báo cáo đối soát chỉ đọc (`mutatedDatabase: false`, không JOIN SQL chéo DB) cho 4 nhóm sai lệch dữ liệu |
| `GET /api/v1/admin/billing/failed-events` | ADMIN | Bearer JWT (`@AdminAuth()`). Tra cứu phân trang hàng đợi sự kiện lỗi bền vững `billing_failed_event_queue` (đã che bí mật/PII) |
| `POST /api/v1/admin/billing/jobs/run` | ADMIN | Bearer JWT (`@AdminAuth()`). Kích hoạt có khóa phân tán `billing_job_lock` cho 6 tác vụ nền (`RENEWAL`, `WITHDRAWAL_AUTO_REJECT`, `PAYMENT_RECONCILIATION`, `PAYOUT_RECONCILIATION`, `STUCK_PENDING`, `OUTBOX_RETRY_SYNC`) |
| `GET /api/v1/admin/subscription-plans` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; danh sách toàn bộ gói Subscription kèm `version`, `effectiveAt`, `trialDays`, `auditTrail` và ánh xạ `SVC-1` |
| `POST /api/v1/admin/subscription-plans` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; tạo gói Subscription mới, kiểm tra `priceVnd` số nguyên, `tier`, `period`, `benefits`, `trialDays`, chống trùng danh tính gói active (`409 DUPLICATE_ACTIVE_PLAN_IDENTITY`) |
| `PATCH /api/v1/admin/subscription-plans/:id` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; khóa lạc quan `expectedVersion` (`409 SUBSCRIPTION_PLAN_VERSION_CONFLICT`), không sửa snapshot lịch sử đơn/thuê bao đã trả tiền, chặn auto-renew thu giá mới khi chưa có consent, hỗ trợ `rollbackToVersion` |
| `GET /api/v1/admin/direct-debit/banks` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; xem `providerSupported`, `verifiedAt`, `source`, `enabled`, `displayOrder`, `note`, `existingMandatePolicy`, `activeMandateCount`, `version`, `auditTrail` và giữ nguyên `bankBin` dạng chuỗi có số `0` đầu |
| `POST /api/v1/admin/direct-debit/banks` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; bắt buộc bằng chứng hỗ trợ Direct Debit thật (`providerSupported=true`, `verifiedAt`, `source` chứng nhận), cấm đồng nhất `GET /v1/get-banks` Banking/VA (`422 BANKING_VA_SOURCE_NOT_ALLOWED_FOR_DIRECT_DEBIT`) |
| `PATCH /api/v1/admin/direct-debit/banks/:id` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; khóa lạc quan `expectedVersion` (`409 SUPPORTED_BANK_VERSION_CONFLICT`), chặn bật ngân hàng chưa hỗ trợ (`422 UNSUPPORTED_BANK_CANNOT_BE_ENABLED`), chặn liên kết mới khi tắt mà không tự xoá/revoke lịch sử và áp dụng `existingMandatePolicy` |
| `POST /api/v1/admin/direct-debit/banks/sync` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; đồng bộ có kiểm soát từ whitelist kiểm chứng hoặc nguồn Direct Debit riêng của Tingee, cấm dùng `GET /v1/get-banks` Banking/VA, không bao giờ tự động bật toàn bộ ngân hàng (`autoEnabledAny: false`) |
| `GET /api/v1/wallet` | USER / ADMIN | Bearer JWT (`@UserOwned({ allowAdmin: true })`). `?userId` khác chính mình chỉ ADMIN được xem |
| `GET /api/v1/wallet/ledger` | USER | Bearer JWT (`@UserOwned({ allowAdmin: false })`). Chỉ chủ ví được đọc lịch sử biến động Coin |
| `GET /api/v1/wallet/checkin/status` | USER | Bearer JWT (`@UserOwned({ allowAdmin: false })`). Chỉ chủ ví được xem trạng thái chuỗi điểm danh |
| `POST /api/v1/wallet/checkin` | USER | Bearer JWT (`@UserOwned()`). `userId` trong body (nếu gửi) phải trùng với JWT `sub` |
| `GET /api/v1/wallet/lucky-spin/config`, `GET /api/v1/wallet/lucky-spin/rewards` | Public | Không. Chỉ trả cấu hình `PUBLISHED` đang hiệu lực, ẩn trọng số xác suất trừ khi bật chính sách công khai trọng số |
| `POST /api/v1/wallet/lucky-spin` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). RNG phía server (`crypto.randomInt`) trên đúng phiên bản `PUBLISHED`, từ chối `400 CLIENT_OUTCOME_OVERRIDE_FORBIDDEN` nếu client gửi kết quả, không tạo ledger `0` khi trúng `NONE`/`EMPTY`, hỗ trợ `Idempotency-Key` |
| `GET /api/v1/wallet/lucky-spin/history` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ ví được xem lịch sử lượt quay và hạn mức trong ngày |
| `GET /api/v1/admin/lucky-spin/config` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; trả cấu hình `PUBLISHED`, bản nháp `DRAFT`, lịch sử phiên bản (`ARCHIVED`) và `billing_audit_log` |
| `PUT /api/v1/admin/lucky-spin/config` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; tạo hoặc cập nhật bản nháp `DRAFT` (`dailyFreeSpins`, `paidSpinCostCoin`, `effectiveAt`, `paidSpinEnabled`), từ chối sửa bản `PUBLISHED`/`ARCHIVED` (`409 LUCKY_SPIN_PUBLISHED_IMMUTABLE`), kiểm tra cổng phê duyệt Paid Spin trên Production |
| `GET /api/v1/admin/lucky-spin/rewards` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; xem danh sách ô thưởng kèm trọng số `probabilityWeight` và tỷ lệ phần trăm chuẩn hóa theo `configVersion` |
| `POST /api/v1/admin/lucky-spin/rewards` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chỉ thêm ô thưởng trên bản `DRAFT` (`409 LUCKY_SPIN_PUBLISHED_IMMUTABLE`), kiểm tra `probabilityWeight > 0`, `COIN > 0`, `EXTRA_SPIN > 0`, `NONE = 0`, và `VOUCHER` đang `ACTIVE` + còn mã `AVAILABLE` trong kho |
| `PATCH /api/v1/admin/lucky-spin/rewards/:id` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chỉ cập nhật ô thưởng thuộc bản `DRAFT`, giữ nguyên tuyệt đối các ô thuộc bản `PUBLISHED`/`ARCHIVED` (`409 LUCKY_SPIN_PUBLISHED_IMMUTABLE`) |
| `DELETE /api/v1/admin/lucky-spin/rewards/:id` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chỉ xóa ô thưởng thuộc bản `DRAFT` (`409 LUCKY_SPIN_PUBLISHED_IMMUTABLE`) |
| `POST /api/v1/admin/lucky-spin/publish` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; phát hành nguyên tử (`DRAFT -> PUBLISHED`, bản `PUBLISHED` cũ -> `ARCHIVED`), khóa và xác thực lại kho `VOUCHER`, đóng băng `slots_snapshot` bất biến và ghi `billing_audit_log` |
| `GET /api/v1/admin/lucky-spin/statistics` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; thống kê tổng hợp lượt quay/loại thưởng/Coin phát hành/Coin thu về theo khoảng ngày `fromDate..toDate`, `configVersion`, `mode`, kèm phân trang `page`/`limit` |
| `POST /api/v1/wallet/product-views/start` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Tạo phiên xem UUID với `started_at` phía server theo ngày `Asia/Ho_Chi_Minh`; từ chối `400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN` nếu client gửi `rewardCoin`/`elapsedSeconds` |
| `POST /api/v1/wallet/product-views/:sessionId/complete` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Khóa dòng session `FOR UPDATE`, kiểm tra chính chủ (`403 FORBIDDEN_PRODUCT_VIEW_SESSION_OWNER`), thời gian xem server (`422 VIEW_DURATION_TOO_SHORT`), hết hạn (`409 VIEW_SESSION_EXPIRED`), tối đa 1 lần/sản phẩm/ngày (`409 VIEW_ALREADY_REWARDED`), hạn mức ngày (`403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED`), cộng Coin idempotent theo `product-view-session:${sessionId}` |
| `GET /api/v1/admin/reward-videos` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; lọc trạng thái/tìm kiếm tiêu đề và phân trang danh sách video thưởng |
| `POST /api/v1/admin/reward-videos` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; kiểm tra URL `https://` thuộc allowlist CDN (`BILLING_REWARD_VIDEO_ALLOWED_HOSTS`) chống SSRF (`400 UNSAFE_MEDIA_URL`), tỷ lệ dọc `9:16` (`422 INVALID_VIDEO_ASPECT_RATIO`), `durationSeconds > 0` |
| `PATCH /api/v1/admin/reward-videos/:videoId` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; optimistic locking (`expectedVersion`, `409 REWARD_VIDEO_VERSION_CONFLICT`); pause/unpublish giữ nguyên `reward_snapshot` của các phiên xem đã hợp lệ |
| `GET /api/v1/admin/video-reward-settings` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; trả cấu hình đang `ACTIVE` và lịch sử các `version` |
| `PUT /api/v1/admin/video-reward-settings` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; tạo phiên bản cấu hình mới (`version + 1`), khóa lạc quan `expectedVersion` (`409 VIDEO_REWARD_SETTINGS_VERSION_CONFLICT`), lưu trữ bản cũ (`ARCHIVED`), ghi `billing_audit_log`, chặn bật trên Production khi chưa có `BILLING_VIDEO_REWARD_POLICY_APPROVED=true` (`403 VIDEO_REWARD_PRODUCTION_POLICY_NOT_APPROVED`) |
| `GET /api/v1/admin/coin-settings` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; xem cấu hình kiếm Gift Coin hợp nhất (Check-in/Streak, Referral, Lucky Spin), phiên bản hiệu lực (`effectiveAt`), phiên bản đặt lịch (`scheduledSettings`) và lịch sử phiên bản |
| `PUT /api/v1/admin/coin-settings` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; bắt buộc `expectedVersion` (`400 EXPECTED_VERSION_REQUIRED`, `409 COIN_SETTINGS_VERSION_CONFLICT`), kiểm tra biên số nguyên (`422 INVALID_COIN_SETTINGS_BOUNDS`), đặt lịch `effectiveAt`, chặn bật Referral / Paid Spin trên Production khi chưa phê duyệt (`403 REFERRAL_PRODUCTION_POLICY_NOT_APPROVED` / `403 PAID_SPIN_PRODUCTION_POLICY_NOT_APPROVED`), ghi `billing_audit_log` và giữ nguyên mọi snapshot lịch sử |
| `GET /api/v1/admin/coin-conversion-rules` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; xem danh sách quy tắc tỷ giá quy đổi Coin sang VNĐ hiện hành, đặt lịch và lịch sử phiên bản |
| `POST /api/v1/admin/coin-conversion-rules` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; bắt buộc `expectedVersion` (`409 CONVERSION_RULE_VERSION_CONFLICT`), tử số/mẫu số nguyên dương (`vndUnit`/`coinUnit`, nghiêm cấm số thực `400 INVALID_CONVERSION_PRECISION`), `roundingMode` (`FLOOR` \| `HALF_UP` \| `CEIL`), kiểm tra chống tràn `BigInt` (`422 CONVERSION_RULE_OVERFLOW_RISK`), chống chồng lấn khoảng hiệu lực `[effectiveAt, expiresAt)` (`409 CONVERSION_RULE_EFFECTIVE_INTERVAL_OVERLAP`), không sửa báo giá/rút tiền lịch sử |
| `GET /api/v1/admin/withdrawal-settings` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; xem cấu hình rút tiền Gift Coin (`minCoinAmount`, `maxCoinAmount`, `dailyMaxCoin`, `dailyMaxCount`, `cooldownSeconds`, `autoRejectEnabled`, `withdrawablePolicyEnabled = false` fail-closed mặc định) và lịch sử phiên bản |
| `PUT /api/v1/admin/withdrawal-settings` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; bắt buộc `expectedVersion` (`409 WITHDRAWAL_SETTINGS_VERSION_CONFLICT`), chặn wildcard `ALL`/`*` (`422 UNRESTRICTED_WITHDRAWABLE_SOURCE_FORBIDDEN`), chặn nguồn khuyến mãi `VIDEO_REWARD`/`LUCKY_SPIN` (`422 PROMO_COIN_SOURCE_NOT_WITHDRAWABLE`), chặn bật trên Production khi chưa phê duyệt (`403 WITHDRAWAL_PRODUCTION_POLICY_NOT_APPROVED`), không sửa lệnh rút tiền lịch sử |
| `GET /api/v1/videos/feed` | Public | Không. Chỉ trả danh sách video ở trạng thái `PUBLISHED` theo cursor/limit cùng snapshot cấu hình thưởng đang hiệu lực |
| `POST /api/v1/videos/:videoId/view-sessions` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Tạo phiên xem video thưởng với `started_at` phía server, chụp `reward_snapshot`, giới hạn tần suất tạo phiên theo user, chặn `400 CLIENT_VIDEO_REWARD_OVERRIDE_FORBIDDEN` và `422 VIDEO_NOT_AVAILABLE_FOR_REWARD` |
| `POST /api/v1/videos/view-sessions/:sessionId/heartbeat` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Kiểm tra chính chủ (`403 FORBIDDEN_VIDEO_SESSION_OWNER`), tiến độ đơn điệu (`422 VIDEO_HEARTBEAT_NON_MONOTONIC`), chặn cộng giờ khi tạm dừng/ẩn tab (`422 VIDEO_HEARTBEAT_NOT_PLAYING_OR_HIDDEN`), và chống nhảy cóc thời gian (`422 SYNTHETIC_WATCH_PROGRESS_LEAP`) |
| `POST /api/v1/videos/view-sessions/:sessionId/claim` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Khóa ví user `FOR UPDATE` và dòng session `FOR UPDATE`, kiểm tra chính chủ (`403 FORBIDDEN_VIDEO_SESSION_OWNER`), tối đa 1 lần/session (`409 VIDEO_SESSION_ALREADY_REWARDED`), kiểm tra `watchedSeconds >= minWatchSeconds` và thời gian thực phía server (`422 VIDEO_WATCH_DURATION_TOO_SHORT`), chính sách xem lặp (`409 VIDEO_REPEAT_REWARD_NOT_ALLOWED`), trần Coin/ngày theo `Asia/Ho_Chi_Minh` (`403 DAILY_VIDEO_REWARD_QUOTA_EXCEEDED`), cộng Coin `VIDEO_REWARD` idempotent theo `video-reward-session:${sessionId}` |
| `GET /api/v1/wallet/video-rewards/status` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ ví được xem hạn mức thưởng xem video trong ngày (`earnedToday`, `dailyLimit`, `remaining`, `balance` theo `Asia/Ho_Chi_Minh`) |
| `GET /api/v1/wallet/conversion-rate` | USER / ADMIN | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: true })`). Trả quy tắc tỷ giá Coin->VNĐ hiện hành (`version`, `effectiveAt`, `coinUnit`, `vndUnit`, `roundingMode`, `minCoinAmount`, `maxCoinAmount`, biểu phí) và trạng thái chính sách rút tiền (`withdrawablePolicyEnabled = false` fail-closed mặc định) |
| `POST /api/v1/wallet/conversion/quote` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Số học số nguyên `BigInt` (`floor(coinAmount * vndUnit / coinUnit) - fee`), chụp `ruleSnapshot` bất biến, cô lập chủ sở hữu (`403 FORBIDDEN_CONVERSION_QUOTE_OWNER`), từ chối báo giá hết hạn (`409 CONVERSION_QUOTE_OUTDATED`), tuyệt đối không khóa Coin (`coinLocked = false`) |
| `GET /api/v1/wallet/bank-accounts/supported-banks` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Trả danh sách ngân hàng đã được Admin bật (`supported_bank.enabled = true`) để khách hàng chọn khi thêm tài khoản rút tiền |
| `GET /api/v1/wallet/bank-accounts` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ sở hữu được xem; chỉ trả `maskedAccount` (`****1234`) và `last4`; fail-closed `503 BANK_ENCRYPTION_KEY_NOT_CONFIGURED` nếu thiếu khóa mã hóa |
| `POST /api/v1/wallet/bank-accounts` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Kiểm tra `bankBin` nằm trong cấu hình ngân hàng được Admin bật (`supported_bank.enabled = true`, từ chối `422 UNSUPPORTED_USER_BANK_BIN`), mã hóa `accountNumber` bằng `AES-256-GCM` (`enc:v1:...`), băm `HMAC-SHA256` chống trùng (`409 DUPLICATE_BANK_ACCOUNT`), giới hạn số lượng/user (`403 BANK_ACCOUNT_LIMIT_EXCEEDED`), không tự gán `isVerified = true` (`400 CLIENT_BANK_ACCOUNT_OVERRIDE_FORBIDDEN`) |
| `DELETE /api/v1/wallet/bank-accounts/:id` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Kiểm tra chính chủ (`403 FORBIDDEN_BANK_ACCOUNT_OWNER`), chỉ vô hiệu hóa mềm (`disabledAt`, `status = 'DISABLED'`), bảo toàn toàn bộ snapshot rút tiền lịch sử |
| `POST /api/v1/wallet/withdrawals` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Kiểm tra chính chủ báo giá (`403 FORBIDDEN_CONVERSION_QUOTE_OWNER`) & tài khoản ngân hàng (`403 FORBIDDEN_BANK_ACCOUNT_OWNER`), báo giá còn hạn (`409 CONVERSION_QUOTE_OUTDATED`), fail-closed `403 WITHDRAWAL_NOT_ALLOWED` khi policy chưa mở, kiểm tra nguồn Coin được rút (`400 INSUFFICIENT_WITHDRAWABLE_COIN`), khóa nguyên tử `available_coin -> locked_coin` + `coin_reservation` (`ACTIVE`), không tự chuyển tiền thật |
| `GET /api/v1/wallet/withdrawals` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ ví được xem lịch sử yêu cầu rút tiền có phân trang và lọc `status`; chỉ trả `maskedAccount` (`****1234`) |
| `GET /api/v1/wallet/withdrawals/:id` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Kiểm tra chính chủ (`403 FORBIDDEN_WITHDRAWAL_OWNER`); chỉ trả snapshot ngân hàng đã che (`maskedAccount`), timeline và `rejectReason` |
| `GET /api/v1/admin/withdrawals` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; lọc `status`, `userId`, `search`, phân trang danh sách yêu cầu rút tiền |
| `GET /api/v1/admin/withdrawals/:id` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; xem chi tiết yêu cầu rút tiền, lịch sử chuyển trạng thái và giao dịch chi trả (đã che `maskedAccount`) |
| `POST /api/v1/admin/withdrawals/:id/approve` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; khóa `FOR UPDATE`, kiểm tra trạng thái `PENDING` + `expectedVersion`, chuyển sang `APPROVED`, ghi audit và tự động phát lệnh chi hộ qua Tingee Direct Link (`POST /v1/direct-link/create-transfer`, `safeToRetry: false`) khi bật `TINGEE_PAYOUT_ENABLED` + `TINGEE_PAYOUT_AUTO_ON_APPROVE` |
| `POST /api/v1/admin/withdrawals/:id/reject` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chỉ cho phép từ `PENDING`, giải phóng nguyên tử `locked_coin -> available_coin` và `coin_reservation -> RELEASED` đúng 1 lần |
| `POST /api/v1/admin/withdrawals/:id/start-payout` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chuyển `APPROVED -> PROCESSING_PAYOUT` và gọi tự động Tingee Direct Link (hoặc khởi tạo giao dịch chi trả có kiểm soát khi chưa bật chi hộ tự động) |
| `POST /api/v1/admin/withdrawals/:id/mark-paid` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; ngoại lệ đối soát thủ công có kiểm toán, bắt buộc bằng chứng chuyển khoản thực (`bankTransferReference`, `payoutEvidence`), quyết toán `locked_coin` + `coin_balance` nguyên tử |
| `POST /api/v1/admin/withdrawals/auto-reject-expired` | ADMIN | Bearer JWT (`@AdminAuth()`). Distributed job lease (`withdrawal_auto_reject_job_lease`), tự động từ chối đơn `PENDING` quá hạn (`AUTO_REJECTED`) và hoàn trả `locked_coin -> available_coin` đúng 1 lần |
| `GET /api/v1/admin/vouchers` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; danh sách chương trình voucher kèm số liệu tồn kho |
| `POST /api/v1/admin/vouchers` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; tạo chương trình voucher mới, kiểm tra license cho `THIRD_PARTY`, ghi `audit_trail` |
| `PATCH /api/v1/admin/vouchers/:id` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; CAS `expectedVersion`, bất biến quyền lợi đã cam kết khi đã phát hành (`409 VOUCHER_COMMITTED_TERMS_IMMUTABLE`), ghi `audit_trail` trước/sau |
| `POST /api/v1/admin/vouchers/:id/codes/import` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; chặn mã giả/trùng lặp (`400 INVALID_VOUCHER_CODE_FORMAT`, `409 VOUCHER_CODE_ALREADY_EXISTS`), mã hóa `AES-256-GCM` (`enc:v1:...`), chỉ trả `maskedPreviewCodes` |
| `GET /api/v1/admin/voucher-redemptions` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; danh sách lịch sử đổi/sử dụng voucher, chỉ hiển thị `maskedCode` |
| `GET /api/v1/vouchers` | Public / USER | Danh sách chương trình voucher đang mở bán (`ACTIVE`, trong thời hạn hiệu lực, `available_quantity > 0`); tuyệt đối không lộ mã voucher |
| `GET /api/v1/vouchers/:id` | Public / USER | Xem chi tiết chương trình voucher công khai; khi truy vấn `user_voucher` hoặc `revealCode=true` bắt buộc Bearer JWT chính chủ, chặn user khác với `403 FORBIDDEN_VOUCHER_CODE_ACCESS` |
| `POST /api/v1/vouchers/:id/redeem` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Khóa `user_wallet`, `voucher`, `voucher_code` (`FOR UPDATE`), trừ Coin + cấp mã nguyên tử trong 1 transaction, chống oversell và hỗ trợ `Idempotency-Key` |
| `GET /api/v1/vouchers/me` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ trả danh sách voucher của chính chủ (`maskedCode` mặc định; chỉ giải mã `code` khi chính chủ truyền `revealCode=true`) |
| `GET /api/v1/referrals/me` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Cấp/tra cứu mã giới thiệu cá nhân an toàn, xem trạng thái áp mã và thống kê giới thiệu kèm snapshot cấu hình (`policyBlocked`) |
| `POST /api/v1/referrals/apply` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Cấm FE gửi điều kiện hợp lệ/Coin (`400 FE_FORGED_REFERRAL_ELIGIBILITY_FORBIDDEN`), chặn tự mời (`422 SELF_REFERRAL_FORBIDDEN`), vòng lặp (`422 REFERRAL_LOOP_DETECTED`) và nhiều người mời (`409 DUPLICATE_REFERRER_FORBIDDEN`); chỉ ghi `PENDING_ELIGIBILITY`, không tự cộng Coin |
| `GET /api/v1/referrals/history` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ ví được xem lịch sử giới thiệu có phân trang |
| `POST /api/v1/internal/referrals/eligible-event` | SERVICE | Chỉ `user-service` (`@ServiceAuth(['user-service'], { allowLegacyLocal: false })`, `x-internal-service-name` + `x-internal-service-token`). Chống phát trùng theo `eventId` bất biến và `UNIQUE(referred_user_id, reward_stage)`; nếu chính sách đang khóa (`POLICY_BLOCKED`) thì ghi nhận mà không cộng Coin thật |
| `POST /api/v1/wallet/deduct`, `POST /api/v1/wallet/refund` | SERVICE | Chỉ `matching-service` (`x-internal-service-name` + `x-internal-service-token`) |
| `POST /api/v1/wallet/events/recipient-completed` | SERVICE | Chỉ `user-service` (`x-internal-service-name` + `x-internal-service-token`) |
| `POST /api/v1/internal/subscriptions/renew` | SERVICE | Chỉ `billing-service`, `user-service`, `reminder-service` (`@ServiceAuth(['billing-service', 'user-service', 'reminder-service'])`). Cấm `BILLING_TEST_RENEWAL_HOURS` trên Production (`PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN`) |
| `POST /api/v1/payments/tingee/gateway-webhook` | WEBHOOK | `@SignedWebhook('TINGEE')`: HMAC-SHA512 trên `rawBody` (`${x-request-timestamp}:${rawBody}`). **Không dùng JWT** |
| `POST /api/v1/payments/tingee/direct-debit-webhook` | WEBHOOK | `@SignedWebhook('TINGEE')`: HMAC-SHA512 trên `rawBody` (`${x-request-timestamp}:${rawBody}`), phân luồng `type=register\|transaction` qua `TingeeWebhookRouter` đơn nhất. **Không dùng JWT** |
| `POST /api/v1/payments/tingee/payout-webhook` | WEBHOOK | `@SignedWebhook('TINGEE')`: HMAC-SHA512 trên `rawBody` (`${x-request-timestamp}:${rawBody}`), quyết toán kết quả chi hộ rút tiền Tingee Direct Link (`WD...`). **Không dùng JWT** |
| `POST /api/v1/payments/webhook` | WEBHOOK | `@SignedWebhook('AUTO')`: chữ ký `HMAC-SHA512` của Tingee trên `rawBody` (hoặc `LEGACY_MOCK` chỉ trong môi trường local/test; đã gỡ bỏ `SePay`/`PayOS`). **Không dùng JWT** |

## 2. JWT (USER/ADMIN)

- JWT do **user-service** phát hành, ký HS256 bằng `AUTH_JWT_SECRET`, payload `{ id, role: { id }, sessionId, iat, exp }`. Billing tự verify chữ ký và hạn dùng (`exp`), **không tin Gateway**.
- `userId` lấy **duy nhất** từ claim `id`. Header `x-user-id` nếu có mà khác JWT thì trả 403 `SPOOFED_IDENTITY_HEADER`. Header `x-user-role` **không bao giờ** được dùng.
- Vai trò lấy từ claim `role.id` (1 = ADMIN, 2 = USER). Role không xác định thì token bị từ chối.
- Refresh token và token confirm-email/forgot-password ký bằng secret khác, lại không có `id`/`role`, nên đều bị từ chối.

**BLOCKER ngoài scope (secret JWT):**
- Gateway có giá trị dự phòng `AUTH_JWT_SECRET ?? 'secret_jwt_giftmatch_mvp'`, docker-compose cũng có default tương tự. Nếu biến môi trường bị bỏ trống, Gateway sẽ verify bằng secret khác với user-service.
- Billing chỉ dùng `AUTH_JWT_SECRET`, tức cùng nguồn với user-service. Production bắt buộc secret mạnh (≥ 32 ký tự, không phải placeholder), nếu không thì service không khởi động.
- Cần nhóm Gateway bỏ giá trị dự phòng.
- Billing không kiểm tra session đã logout, vì muốn vậy phải gọi SVC-1. Token còn hiệu lực cho đến khi hết `exp`.

## 3. Service-to-service [ĐỀ XUẤT]

Bên gọi gửi 2 header:

```
x-internal-service-name: matching-service
x-internal-service-token: <token riêng của service>
```

Cấu hình bên Billing: `BILLING_INTERNAL_SERVICE_TOKENS="matching-service:<token>,user-service:<token>"`.
- Billing chỉ lưu SHA-256 của token và so sánh hằng thời gian.
- Production yêu cầu token ≥ 32 ký tự. Chưa cấu hình token thì mọi request đều bị từ chối.
- JWT của người dùng (kể cả ADMIN) **không** gọi được endpoint SERVICE.

**Hệ quả tương thích:** hiện SVC-1 (`crm.controller.ts`) và SVC-3 (`matching.controller.ts`) **chưa gửi** các header này, nên các lời gọi deduct/refund/recipient-completed sẽ nhận 401 cho đến khi hai service cập nhật.

**Cờ legacy chỉ dùng local:** `BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS=true` cho phép gọi không cần token khi thỏa **tất cả** điều kiện sau:
- `NODE_ENV` khác production. Nếu production bật cờ này, service không khởi động.
- Request đến từ loopback.
- Route có khai báo cho phép legacy.
- Request không mang `Authorization` hoặc `x-user-id`.

Mỗi lần dùng cờ đều ghi cảnh báo vào log. Không được dùng cờ này trên môi trường chia sẻ.

## 4. Webhook provider (`Tingee` độc quyền)

- **Tingee (`TINGEE`)**: `x-signature` = `HMAC-SHA512(TINGEE_WEBHOOK_SECRET_TOKEN || TINGEE_SECRET_TOKEN, "${x-request-timestamp}:${rawBody}")`, so sánh hằng thời gian (`crypto.timingSafeEqual`). Nếu có cấu hình `TINGEE_WEBHOOK_CLIENT_ID` (hoặc `TINGEE_CLIENT_ID`), header `x-client-id` (nếu gửi) phải khớp chính xác (`WEBHOOK_MERCHANT_MISMATCH`).
- Đã gỡ bỏ hoàn toàn `SePay` và `PayOS` khỏi runtime guard/verifier; mọi biến/payload legacy bị từ chối fail-closed.
- Mọi endpoint webhook đều được kiểm tra:
  - Giới hạn body `BILLING_WEBHOOK_MAX_BODY_BYTES` (mặc định 64KB).
  - Cửa sổ thời gian `BILLING_WEBHOOK_MAX_AGE_SECONDS` (mặc định 86400 giây).
  - Độ lệch thời gian tương lai tối đa `BILLING_WEBHOOK_MAX_FUTURE_SKEW_SECONDS` (mặc định 300 giây).
- Chưa cấu hình khoá thì từ chối (`WEBHOOK_PROVIDER_NOT_CONFIGURED`).
- Webhook nên trỏ trực tiếp vào Billing hoặc đi qua proxy bảo toàn nguyên vẹn `rawBody` cùng các header `x-signature`, `x-request-timestamp`, `x-client-id` (xem chi tiết tại [TINGEE_FULL_MIGRATION_HANDOFF.md](./TINGEE_FULL_MIGRATION_HANDOFF.md)).

## 5. Log và URL

- `log-mask.util`: che token/JWT/Bearer/Apikey, secret và số tài khoản ngân hàng (chỉ giữ 4 số cuối).
- `structured-logger.util` (`BillingStructuredLogger`): ghi log JSON có gắn `requestId` / `traceId` từ `AsyncLocalStorage`, tự động loại bỏ/che sâu `tokenRef`, `encrypted_token_ref`, secret/header xác thực, số tài khoản ngân hàng đầy đủ, số điện thoại và email PII trước khi xuất ra stdout hoặc lưu vào `billing_failed_event_queue`.
- `return-url.util`:
  - `validateReturnUrl` chỉ chấp nhận https, host khớp chính xác `BILLING_RETURN_URL_ALLOWED_HOSTS`, không có thông tin đăng nhập, không dùng IP literal. Allowlist rỗng thì từ chối tất cả.
  - `assertSafeOutboundUrl` chặn SSRF: bắt buộc https, chặn IP nội bộ/metadata, yêu cầu host nằm trong allowlist.

## 6. Vận hành Tác vụ nền & Hàng đợi Sự kiện lỗi

- Mọi tác vụ nền (`RENEWAL`, `WITHDRAWAL_AUTO_REJECT`, `PAYMENT_RECONCILIATION`, `PAYOUT_RECONCILIATION`, `STUCK_PENDING`, `OUTBOX_RETRY_SYNC`) đều bắt buộc đi qua khóa phân tán `billing_job_lock` (`fence_token`) kết hợp khóa trong tiến trình và cơ chế chờ thoát an toàn (`OnApplicationShutdown`).
- Đối soát dữ liệu liên dịch vụ (`GET /api/v1/admin/billing/reconciliation/report`) hoàn toàn chỉ đọc (`mutatedDatabase: false`), không tự động sửa dữ liệu lệch seed và không JOIN SQL chéo sang DB khác. Xem chi tiết tại [OPERATIONS_RESILIENCE.md](./OPERATIONS_RESILIENCE.md).

