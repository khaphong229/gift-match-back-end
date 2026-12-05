import request from 'supertest';
import {
  ADMIN_1,
  bearer,
  BillingTestApp,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  DEFAULT_SIM_PLANS,
  SimCoinWithdrawalRequestRow,
  SimDirectDebitMandateRow,
  SimLedgerRow,
  SimPaymentTransactionRow,
  SimReferralRewardRecordRow,
  SimUserSubscriptionRow,
  SimVoucherRedemptionRow,
  SimWalletRow,
  USER_7,
} from '../../billing-test-app';
import { SubscriptionModule } from '../../../src/modules/subscription/subscription.module';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';
import { AdminReportingModule } from '../../../src/modules/admin-reporting/admin-billing-reporting.module';

describe('Prompt 37 — Admin Dashboard, Payments, Subscriptions, Referrals, Wallet Ledger & Audit Logs', () => {
  let ctx: BillingTestApp;

  const dynEncToken = ['enc', 'v1', 'mandate_tok_alpha_998877'].join(':');
  const dynEncPhone = ['enc', 'v1', 'phone_cipher_alpha_112233'].join(':');
  const dynEncVoucher = ['enc', 'v1', 'voucher_cipher_alpha_445566'].join(':');
  const dynRawTokenRef = ['tok', 'ref', 'live', '991122334455'].join('_');
  const dynWebhookSecret = ['whsec', 'tingee', 'alpha', '8877665544'].join('_');
  const dynJwtLike = [
    'eyJhbGciOiJIUzI1NiJ9',
    'eyJzdWIiOiI3In0',
    'sig_part_37',
  ].join('.');
  const dynFullBankAcc = ['1903', '8877', '6655', '6789'].join('');
  const dynRawPhone = ['091', '234', '5789'].join('');
  const dynServiceToken = [
    'svc_tok',
    'matching',
    '0123456789abcdef0123456789',
  ].join('_');

  const paymentOctId = '11111111-1111-4111-8111-111111111101';
  const paymentNovInitialId = '11111111-1111-4111-8111-111111111102';
  const paymentNovRenewalId = '11111111-1111-4111-8111-111111111103';
  const paymentNovPendingId = '11111111-1111-4111-8111-111111111104';
  const paymentNovFailedId = '11111111-1111-4111-8111-111111111105';
  const paymentNovExpiredId = '11111111-1111-4111-8111-111111111106';

  const withdrawalPendingId = '22222222-2222-4222-8222-222222222201';
  const withdrawalPaidId = '22222222-2222-4222-8222-222222222202';
  const withdrawalRejectedId = '22222222-2222-4222-8222-222222222203';
  const withdrawalAutoRejectedId = '22222222-2222-4222-8222-222222222204';

  async function setupAppWithFixtures(): Promise<BillingTestApp> {
    const wallets: SimWalletRow[] = [
      {
        user_id: 1,
        coin_balance: 500,
        locked_coin: 100,
        available_coin: 400,
        current_streak: 3,
        last_checkin_date: '2026-11-10',
      },
      {
        user_id: 7,
        coin_balance: 250,
        locked_coin: 50,
        available_coin: 200,
        current_streak: 1,
        last_checkin_date: '2026-11-10',
      },
    ];

    const ledgers: SimLedgerRow[] = [
      {
        id: '101',
        user_id: 7,
        amount: 40,
        balance_after: 40,
        reason_code: 'DAILY_CHECKIN',
        ref_type: 'DAILY_CHECKIN',
        ref_id: 'checkin:7:2026-10-15',
        idempotency_key: 'idem-led-101',
        description: 'Điểm danh tháng 10',
        created_at: new Date('2026-10-15T03:00:00.000Z'),
      },
      {
        id: '102',
        user_id: 7,
        amount: 150,
        balance_after: 190,
        reason_code: 'REFERRAL_REWARD_REFERRER',
        ref_type: 'REFERRAL',
        ref_id: 'ref-rec-1',
        idempotency_key: 'idem-led-102',
        description: `Thưởng giới thiệu kèm Bearer ${dynJwtLike} và STK ${dynFullBankAcc} (SVC-1)`,
        created_at: new Date('2026-11-05T08:00:00.000Z'),
      },
      {
        id: '103',
        user_id: 7,
        amount: -30,
        balance_after: 160,
        reason_code: 'MATCHING_DEDUCT',
        ref_type: 'MATCHING',
        ref_id: 'match-session-77',
        idempotency_key: 'idem-led-103',
        description: 'Trừ Coin gợi ý quà tặng theo yêu cầu service nội bộ',
        created_at: new Date('2026-11-06T09:00:00.000Z'),
      },
      {
        id: '104',
        user_id: 1,
        amount: -80,
        balance_after: 500,
        reason_code: 'COIN_WITHDRAWAL',
        ref_type: 'WITHDRAWAL',
        ref_id: withdrawalPaidId,
        idempotency_key: 'idem-led-104',
        description: 'Quyết toán rút Coin đã chuyển khoản',
        created_at: new Date('2026-11-08T10:00:00.000Z'),
      },
    ];

    const subscriptions: SimUserSubscriptionRow[] = [
      {
        id: 1,
        user_id: 7,
        plan_id: 2,
        status: 'ACTIVE',
        started_at: new Date('2026-11-02T00:00:00.000Z'),
        expires_at: new Date('2026-12-02T00:00:00.000Z'),
        auto_renew: true,
        next_billing_at: new Date('2026-12-02T00:00:00.000Z'),
        preferred_provider: 'TINGEE',
        renewal_metadata: {
          mandateId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd01',
          tokenRef: dynRawTokenRef,
          accountNumber: dynFullBankAcc,
        },
        cancelled_at: null,
        created_at: new Date('2026-11-02T00:00:00.000Z'),
        updated_at: new Date('2026-11-02T00:00:00.000Z'),
      },
      {
        id: 2,
        user_id: 1,
        plan_id: 3,
        status: 'PAST_DUE',
        started_at: new Date('2026-11-04T00:00:00.000Z'),
        expires_at: new Date('2027-11-04T00:00:00.000Z'),
        auto_renew: true,
        next_billing_at: new Date('2026-11-12T00:00:00.000Z'),
        preferred_provider: 'TINGEE',
        renewal_metadata: { retryCount: 1 },
        cancelled_at: null,
        created_at: new Date('2026-11-04T00:00:00.000Z'),
        updated_at: new Date('2026-11-10T00:00:00.000Z'),
      },
      {
        id: 3,
        user_id: 2,
        plan_id: 2,
        status: 'CANCELLED',
        started_at: new Date('2026-10-10T00:00:00.000Z'),
        expires_at: new Date('2026-11-10T00:00:00.000Z'),
        auto_renew: false,
        next_billing_at: null,
        preferred_provider: 'SEPAY',
        renewal_metadata: null,
        cancelled_at: new Date('2026-10-20T00:00:00.000Z'),
        created_at: new Date('2026-10-10T00:00:00.000Z'),
        updated_at: new Date('2026-10-20T00:00:00.000Z'),
      },
    ];

    const payments: SimPaymentTransactionRow[] = [
      {
        id: paymentOctId,
        user_id: 2,
        subscription_id: 3,
        plan_id: 2,
        order_code: 'GMOCT0001',
        transaction_type: 'INITIAL',
        amount: 49000,
        amount_paid: 49000,
        provider: 'SEPAY',
        provider_tx_id: 'SEPAY-OCT-01',
        payment_data: { paymentMethod: 'BANK_TRANSFER' },
        plan_snapshot: { code: 'PLUS_MONTHLY', price: 49000 },
        expires_at: null,
        status: 'PAID',
        paid_at: new Date('2026-10-10T01:00:00.000Z'),
        raw_webhook_payload: { apiKey: dynWebhookSecret },
        deleted_at: null,
        created_at: new Date('2026-10-10T00:55:00.000Z'),
        updated_at: new Date('2026-10-10T01:00:00.000Z'),
      },
      {
        id: paymentNovInitialId,
        user_id: 7,
        subscription_id: 1,
        plan_id: 2,
        order_code: 'GMNOV0002',
        transaction_type: 'INITIAL',
        amount: 49000,
        amount_paid: 49000,
        provider: 'TINGEE',
        provider_tx_id: 'TINGEE-NOV-02',
        payment_data: {
          paymentMethod: 'BANK_TRANSFER',
          tokenRef: dynRawTokenRef,
          accountNumber: dynFullBankAcc,
          phone: dynRawPhone,
          webhookSecret: dynWebhookSecret,
        },
        plan_snapshot: { code: 'PLUS_MONTHLY', price: 49000 },
        expires_at: null,
        status: 'PAID',
        paid_at: new Date('2026-11-02T02:00:00.000Z'),
        raw_webhook_payload: {
          signature: dynWebhookSecret,
          tokenRef: dynRawTokenRef,
          accountNumber: dynFullBankAcc,
        },
        deleted_at: null,
        created_at: new Date('2026-11-02T01:55:00.000Z'),
        updated_at: new Date('2026-11-02T02:00:00.000Z'),
      },
      {
        id: paymentNovRenewalId,
        user_id: 1,
        subscription_id: 2,
        plan_id: 3,
        order_code: 'GMNOV0003',
        transaction_type: 'RENEWAL',
        amount: 399000,
        amount_paid: 399000,
        provider: 'TINGEE',
        provider_tx_id: 'TINGEE-NOV-03',
        payment_data: { paymentMethod: 'DIRECT_DEBIT' },
        plan_snapshot: { code: 'PRO_YEARLY', price: 399000 },
        expires_at: null,
        status: 'PAID_PENDING_SYNC',
        paid_at: new Date('2026-11-04T03:00:00.000Z'),
        raw_webhook_payload: null,
        deleted_at: null,
        created_at: new Date('2026-11-04T02:58:00.000Z'),
        updated_at: new Date('2026-11-04T03:00:00.000Z'),
      },
      {
        id: paymentNovPendingId,
        user_id: 7,
        subscription_id: null,
        plan_id: 3,
        order_code: 'GMNOV0004',
        transaction_type: 'INITIAL',
        amount: 399000,
        amount_paid: 0,
        provider: 'PAYOS',
        provider_tx_id: null,
        payment_data: { paymentMethod: 'BANK_TRANSFER' },
        plan_snapshot: { code: 'PRO_YEARLY', price: 399000 },
        expires_at: new Date('2026-11-12T00:00:00.000Z'),
        status: 'PENDING',
        paid_at: null,
        raw_webhook_payload: null,
        deleted_at: null,
        created_at: new Date('2026-11-09T04:00:00.000Z'),
        updated_at: new Date('2026-11-09T04:00:00.000Z'),
      },
      {
        id: paymentNovFailedId,
        user_id: 7,
        subscription_id: null,
        plan_id: 2,
        order_code: 'GMNOV0005',
        transaction_type: 'INITIAL',
        amount: 49000,
        amount_paid: 0,
        provider: 'TINGEE',
        provider_tx_id: null,
        payment_data: { paymentMethod: 'DIRECT_DEBIT' },
        plan_snapshot: { code: 'PLUS_MONTHLY', price: 49000 },
        expires_at: null,
        status: 'FAILED',
        paid_at: null,
        raw_webhook_payload: null,
        deleted_at: null,
        created_at: new Date('2026-11-09T05:00:00.000Z'),
        updated_at: new Date('2026-11-09T05:00:00.000Z'),
      },
      {
        id: paymentNovExpiredId,
        user_id: 1,
        subscription_id: null,
        plan_id: 2,
        order_code: 'GMNOV0006',
        transaction_type: 'INITIAL',
        amount: 49000,
        amount_paid: 0,
        provider: 'SEPAY',
        provider_tx_id: null,
        payment_data: { paymentMethod: 'BANK_TRANSFER' },
        plan_snapshot: { code: 'PLUS_MONTHLY', price: 49000 },
        expires_at: new Date('2026-11-09T06:00:00.000Z'),
        status: 'EXPIRED',
        paid_at: null,
        raw_webhook_payload: null,
        deleted_at: null,
        created_at: new Date('2026-11-09T05:30:00.000Z'),
        updated_at: new Date('2026-11-09T06:00:00.000Z'),
      },
    ];

    const mandates: SimDirectDebitMandateRow[] = [
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddd01',
        user_id: 7,
        provider: 'TINGEE',
        provider_request_id: 'dd-req-user7-01',
        subscription_id: '1',
        encrypted_token_ref: dynEncToken,
        encrypted_phone: dynEncPhone,
        masked_phone: '******789',
        bank_bin: '970436',
        bank_code: 'VCB',
        bank_name: 'Vietcombank',
        masked_account: '****6789',
        account_holder_name: 'NGUYEN VAN A',
        return_url: 'https://app.giftmatch.vn/billing/return',
        authorization_url:
          'https://tingee.vn/authorize?secretSession=sensitive_auth_99',
        status: 'ACTIVE',
        activation_source: 'WEBHOOK',
        requires_account_confirmation_per_charge: false,
        charge_confirmation_state: 'CONFIRMED',
        requires_reconciliation: false,
        last_reconciliation_error: null,
        activated_at: new Date('2026-11-02T00:00:00.000Z'),
        revoked_at: null,
        revoke_reason: null,
        expires_at: null,
        audit_metadata: { tokenRef: dynRawTokenRef },
        created_at: new Date('2026-11-02T00:00:00.000Z'),
        updated_at: new Date('2026-11-02T00:00:00.000Z'),
      },
    ];

    const dataSource = createInMemoryWalletDataSource(
      wallets,
      ledgers,
      [],
      DEFAULT_SIM_PLANS,
      subscriptions,
      payments,
      [],
      mandates,
    );

    const appCtx = await createBillingTestApp({
      imports: [AdminReportingModule, SubscriptionModule, WalletModule],
      dataSource,
      env: {
        BILLING_INTERNAL_SERVICE_TOKENS: `matching-service:${dynServiceToken}`,
      },
    });

    const withdrawals: SimCoinWithdrawalRequestRow[] = [
      {
        id: withdrawalPendingId,
        user_id: 7,
        quote_id: '33333333-3333-4333-8333-333333333301',
        bank_account_id: '44444444-4444-4444-8444-444444444401',
        reservation_id: '55555555-5555-4555-8555-555555555501',
        coin_amount: 50,
        rate_version: 1,
        coin_unit: 1,
        vnd_unit: 1000,
        gross_vnd: 50000,
        fee_vnd: 2000,
        net_vnd: 48000,
        status: 'PENDING',
        bank_account_snapshot: {
          bankAccountId: '44444444-4444-4444-8444-444444444401',
          bankBIN: '970436',
          bankName: 'Vietcombank',
          accountName: 'NGUYEN VAN A',
          maskedAccount: '****6789',
          last4: '6789',
          accountNumber: dynFullBankAcc,
          account_number_encrypted: dynEncToken,
        },
        quote_snapshot: { rateVersion: 1 },
        timeline: [],
        reject_reason: null,
        reviewed_by_admin_id: null,
        reviewed_at: null,
        completed_at: null,
        paid_at: null,
        pending_expire_at: new Date('2026-11-20T00:00:00.000Z'),
        bank_transfer_reference: null,
        payout_evidence: null,
        capture_ledger_id: null,
        idempotency_key: 'idem-wd-pending',
        request_fingerprint: null,
        version: 1,
        created_at: new Date('2026-11-07T10:00:00.000Z'),
        updated_at: new Date('2026-11-07T10:00:00.000Z'),
      },
      {
        id: withdrawalPaidId,
        user_id: 1,
        quote_id: '33333333-3333-4333-8333-333333333302',
        bank_account_id: '44444444-4444-4444-8444-444444444402',
        reservation_id: '55555555-5555-4555-8555-555555555502',
        coin_amount: 80,
        rate_version: 1,
        coin_unit: 1,
        vnd_unit: 1000,
        gross_vnd: 80000,
        fee_vnd: 3000,
        net_vnd: 77000,
        status: 'PAID',
        bank_account_snapshot: {
          bankAccountId: '44444444-4444-4444-8444-444444444402',
          bankBIN: '970436',
          bankName: 'Vietcombank',
          accountName: 'TRAN THI B',
          maskedAccount: '****6789',
          last4: '6789',
        },
        quote_snapshot: { rateVersion: 1 },
        timeline: [
          {
            status: 'PAID',
            fromStatus: 'PROCESSING_PAYOUT',
            toStatus: 'PAID',
            action: 'ADMIN_MARKED_WITHDRAWAL_PAID',
            actorAdminId: 1,
            note: `Chuyển khoản tới STK ${dynFullBankAcc} với Bearer ${dynJwtLike}`,
            at: '2026-11-08T10:00:00.000Z',
          },
        ],
        reject_reason: null,
        reviewed_by_admin_id: 1,
        reviewed_at: new Date('2026-11-08T09:50:00.000Z'),
        completed_at: new Date('2026-11-08T10:00:00.000Z'),
        paid_at: new Date('2026-11-08T10:00:00.000Z'),
        pending_expire_at: null,
        bank_transfer_reference: 'VCB-FT-20261108-01',
        payout_evidence: {
          summary: `UNC chuyển khoản tới ${dynFullBankAcc}`,
          accountNumber: dynFullBankAcc,
          apiKey: dynWebhookSecret,
          confirmedManualBankTransfer: true,
        },
        capture_ledger_id: '104',
        idempotency_key: 'idem-wd-paid',
        request_fingerprint: null,
        version: 3,
        created_at: new Date('2026-11-08T09:30:00.000Z'),
        updated_at: new Date('2026-11-08T10:00:00.000Z'),
      },
      {
        id: withdrawalRejectedId,
        user_id: 7,
        quote_id: '33333333-3333-4333-8333-333333333303',
        bank_account_id: '44444444-4444-4444-8444-444444444401',
        reservation_id: '55555555-5555-4555-8555-555555555503',
        coin_amount: 60,
        rate_version: 1,
        coin_unit: 1,
        vnd_unit: 1000,
        gross_vnd: 60000,
        fee_vnd: 0,
        net_vnd: 60000,
        status: 'REJECTED',
        bank_account_snapshot: { maskedAccount: '****6789', last4: '6789' },
        quote_snapshot: { rateVersion: 1 },
        timeline: [],
        reject_reason: 'Sai tên thụ hưởng',
        reviewed_by_admin_id: 1,
        reviewed_at: new Date('2026-10-20T10:00:00.000Z'),
        completed_at: new Date('2026-10-20T10:00:00.000Z'),
        paid_at: null,
        pending_expire_at: null,
        bank_transfer_reference: null,
        payout_evidence: null,
        capture_ledger_id: null,
        idempotency_key: 'idem-wd-rej',
        request_fingerprint: null,
        version: 2,
        created_at: new Date('2026-10-20T09:00:00.000Z'),
        updated_at: new Date('2026-10-20T10:00:00.000Z'),
      },
      {
        id: withdrawalAutoRejectedId,
        user_id: 2,
        quote_id: '33333333-3333-4333-8333-333333333304',
        bank_account_id: '44444444-4444-4444-8444-444444444403',
        reservation_id: '55555555-5555-4555-8555-555555555504',
        coin_amount: 70,
        rate_version: 1,
        coin_unit: 1,
        vnd_unit: 1000,
        gross_vnd: 70000,
        fee_vnd: 0,
        net_vnd: 70000,
        status: 'AUTO_REJECTED',
        bank_account_snapshot: { maskedAccount: '****6789', last4: '6789' },
        quote_snapshot: { rateVersion: 1 },
        timeline: [],
        reject_reason: 'Quá hạn PENDING',
        reviewed_by_admin_id: null,
        reviewed_at: new Date('2026-11-09T10:00:00.000Z'),
        completed_at: new Date('2026-11-09T10:00:00.000Z'),
        paid_at: null,
        pending_expire_at: new Date('2026-11-09T09:00:00.000Z'),
        bank_transfer_reference: null,
        payout_evidence: null,
        capture_ledger_id: null,
        idempotency_key: 'idem-wd-autorej',
        request_fingerprint: null,
        version: 2,
        created_at: new Date('2026-11-08T08:00:00.000Z'),
        updated_at: new Date('2026-11-09T10:00:00.000Z'),
      },
    ];

    for (const wd of withdrawals) {
      await dataSource.manager.query('/* TEST_SEED_WITHDRAWAL_REQUEST */', [
        wd,
      ]);
    }

    const voucherRedemptions: SimVoucherRedemptionRow[] = [
      {
        id: '66666666-6666-4666-8666-666666666601',
        user_voucher_id: '77777777-7777-4777-8777-777777777701',
        voucher_id: '88888888-8888-4888-8888-888888888801',
        voucher_code_id: '99999999-9999-4999-8999-999999999901',
        user_id: 7,
        cost_coin: 100,
        debit_ledger_id: '105',
        masked_code: 'GM****AB12',
        voucher_title_snapshot: 'Voucher Highlands 50K',
        benefit_snapshot: { discountVnd: 50000 },
        conditions_snapshot: { minOrderVnd: 100000 },
        status: 'ISSUED',
        channel: 'WALLET_EXCHANGE',
        order_or_usage_ref: null,
        redeemed_at: new Date('2026-11-06T12:00:00.000Z'),
        used_at: null,
        idempotency_key: 'idem-vr-01',
        audit_metadata: {},
        version: 1,
        created_at: new Date('2026-11-06T12:00:00.000Z'),
        updated_at: new Date('2026-11-06T12:00:00.000Z'),
      },
      {
        id: '66666666-6666-4666-8666-666666666602',
        user_voucher_id: '77777777-7777-4777-8777-777777777702',
        voucher_id: '88888888-8888-4888-8888-888888888801',
        voucher_code_id: '99999999-9999-4999-8999-999999999902',
        user_id: 1,
        cost_coin: 0,
        debit_ledger_id: null,
        masked_code: 'GM****CD34',
        voucher_title_snapshot: 'Voucher Lucky Spin 20K',
        benefit_snapshot: { discountVnd: 20000 },
        conditions_snapshot: {},
        status: 'USED',
        channel: 'LUCKY_SPIN',
        order_or_usage_ref: 'ORDER-99',
        redeemed_at: new Date('2026-10-18T12:00:00.000Z'),
        used_at: new Date('2026-10-19T12:00:00.000Z'),
        idempotency_key: 'idem-vr-02',
        audit_metadata: {},
        version: 2,
        created_at: new Date('2026-10-18T12:00:00.000Z'),
        updated_at: new Date('2026-10-19T12:00:00.000Z'),
      },
    ];

    for (const vr of voucherRedemptions) {
      await dataSource.manager.query('/* TEST_SEED_VOUCHER_REDEMPTION */', [
        vr,
      ]);
    }

    const referralRecords: SimReferralRewardRecordRow[] = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
        referrer_user_id: 1,
        referred_user_id: 7,
        referral_code: 'GMREF001',
        reward_stage: 'FIRST_QUALIFIED_ACTION',
        event_id: 'evt-ref-01',
        source_service: 'user-service',
        config_version: 2,
        reward_snapshot: {
          referrerCoin: 150,
          refereeCoin: 50,
          secretToken: dynWebhookSecret,
        },
        status: 'REWARDED',
        referrer_coins_rewarded: 150,
        referee_coins_rewarded: 50,
        referrer_ledger_id: '102',
        referee_ledger_id: '106',
        idempotency_key: 'idem-ref-01',
        qualified_at: new Date('2026-11-05T07:59:00.000Z'),
        rewarded_at: new Date('2026-11-05T08:00:00.000Z'),
        created_at: new Date('2026-11-05T07:59:00.000Z'),
        updated_at: new Date('2026-11-05T08:00:00.000Z'),
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
        referrer_user_id: 1,
        referred_user_id: 8,
        referral_code: 'GMREF001',
        reward_stage: 'FIRST_QUALIFIED_ACTION',
        event_id: null,
        source_service: 'billing-service',
        config_version: 2,
        reward_snapshot: { referrerCoin: 50, refereeCoin: 20 },
        status: 'PENDING_ELIGIBILITY',
        referrer_coins_rewarded: 0,
        referee_coins_rewarded: 0,
        referrer_ledger_id: null,
        referee_ledger_id: null,
        idempotency_key: 'idem-ref-02',
        qualified_at: null,
        rewarded_at: null,
        created_at: new Date('2026-11-09T08:00:00.000Z'),
        updated_at: new Date('2026-11-09T08:00:00.000Z'),
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
        referrer_user_id: 7,
        referred_user_id: 9,
        referral_code: 'GMREF007',
        reward_stage: 'REGISTERED',
        event_id: 'evt-ref-03',
        source_service: 'user-service',
        config_version: 1,
        reward_snapshot: { policyBlocked: true },
        status: 'POLICY_BLOCKED',
        referrer_coins_rewarded: 0,
        referee_coins_rewarded: 0,
        referrer_ledger_id: null,
        referee_ledger_id: null,
        idempotency_key: 'idem-ref-03',
        qualified_at: new Date('2026-10-12T08:00:00.000Z'),
        rewarded_at: null,
        created_at: new Date('2026-10-12T08:00:00.000Z'),
        updated_at: new Date('2026-10-12T08:00:00.000Z'),
      },
    ];

    for (const rr of referralRecords) {
      await dataSource.manager.query('/* TEST_SEED_REFERRAL_RECORD */', [rr]);
    }

    await dataSource.manager.query('/* TEST_SEED_AUDIT_LOG */', [
      {
        id: 1,
        actor_type: 'ADMIN',
        actor_id: '1',
        action: 'LEGACY_SENSITIVE_IMPORT',
        entity_type: 'VOUCHER_CODE',
        entity_id: '88888888-8888-4888-8888-888888888801',
        request_id: 'req-seed-audit-001',
        before_data: {
          tokenRef: dynRawTokenRef,
          accountNumber: dynFullBankAcc,
          phone: dynRawPhone,
        },
        after_data: {
          code_encrypted: dynEncVoucher,
          checksumKey: dynWebhookSecret,
          note: `Authorization Bearer ${dynJwtLike}`,
        },
        metadata: {
          secretToken: dynWebhookSecret,
          encrypted_token_ref: dynEncToken,
        },
        created_at: new Date('2026-11-03T10:00:00.000Z'),
      },
    ]);

    return appCtx;
  }

  beforeEach(async () => {
    ctx = await setupAppWithFixtures();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it('should reject non-admin', async () => {
    const protectedEndpoints = [
      '/api/v1/admin/billing/dashboard',
      '/api/v1/admin/payments',
      `/api/v1/admin/payments/${paymentNovInitialId}`,
      '/api/v1/admin/subscriptions',
      '/api/v1/admin/referrals',
      '/api/v1/admin/wallet/ledger',
      '/api/v1/admin/billing/audit-logs',
      `/api/v1/admin/withdrawals/${withdrawalPaidId}`,
    ];

    const userToken = bearer(USER_7);
    const adminToken = bearer(ADMIN_1);

    for (const endpoint of protectedEndpoints) {
      const unauthRes = await request(ctx.app.getHttpServer()).get(endpoint);
      expect(unauthRes.status).toBe(401);

      const userRes = await request(ctx.app.getHttpServer())
        .get(endpoint)
        .set('Authorization', userToken);
      expect(userRes.status).toBe(403);
      expect(userRes.body.errorCode).toBe('FORBIDDEN_ROLE');

      const serviceRes = await request(ctx.app.getHttpServer())
        .get(endpoint)
        .set('x-internal-service-name', 'matching-service')
        .set('x-internal-service-token', dynServiceToken);
      expect(serviceRes.status).toBe(401);

      const spoofedAdminRes = await request(ctx.app.getHttpServer())
        .get(endpoint)
        .set('Authorization', adminToken)
        .set('x-user-id', '999');
      expect(spoofedAdminRes.status).toBe(403);
      expect(spoofedAdminRes.body.errorCode).toBe('SPOOFED_IDENTITY_HEADER');
    }
  });

  it('should aggregate DB numbers correctly', async () => {
    const adminToken = bearer(ADMIN_1);

    // 1. All-time aggregates directly from billing_db
    const allRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/dashboard')
      .set('Authorization', adminToken)
      .expect(200);

    expect(allRes.body.sourceOfTruth).toBe('billing_db');
    expect(allRes.body.revenue).toMatchObject({
      sourceOfTruth: 'billing_db.payment_transaction',
      currency: 'VND',
      verifiedPaidAmountVnd: 497000, // 49000 (Oct) + 49000 (Nov Initial) + 399000 (Nov Renewal)
      verifiedPaidCount: 3,
      pendingCount: 1,
      pendingAmountVnd: 399000,
      failedCount: 1,
      expiredCount: 1,
      initialPaidAmountVnd: 98000,
      renewalPaidAmountVnd: 399000,
    });
    expect(allRes.body.revenue.byProvider).toEqual([
      { provider: 'TINGEE', paidCount: 2, paidAmountVnd: 448000 },
      { provider: 'SEPAY', paidCount: 1, paidAmountVnd: 49000 },
    ]);

    expect(allRes.body.subscriptions).toMatchObject({
      sourceOfTruth: 'billing_db.user_subscription',
      totalSubscriptions: 3,
      activeCount: 1,
      pastDueCount: 1,
      cancelledCount: 1,
      autoRenewEnabledCount: 2,
    });

    expect(allRes.body.coins).toMatchObject({
      sourceOfTruth: 'billing_db.coin_ledger',
      totalCoinsIssued: 190, // 40 + 150
      creditTransactionCount: 2,
      totalCoinsSpent: 110, // 30 + 80
      debitTransactionCount: 2,
      netCoinDelta: 80,
      walletSnapshot: {
        sourceOfTruth: 'billing_db.user_wallet',
        walletCount: 2,
        totalCoinBalance: 750,
        totalLockedCoin: 150,
        totalAvailableCoin: 600,
      },
    });

    expect(allRes.body.withdrawals).toMatchObject({
      sourceOfTruth: 'billing_db.coin_withdrawal_request',
      totalRequests: 4,
      pendingCount: 1,
      pendingCoinAmount: 50,
      pendingNetVnd: 48000,
      paidCount: 1,
      paidCoinAmount: 80,
      paidNetVnd: 77000,
      rejectedCount: 1,
      autoRejectedCount: 1,
      rejectedTotalCoinAmount: 130,
    });

    expect(allRes.body.voucherRedemptions).toMatchObject({
      sourceOfTruth: 'billing_db.voucher_redemption',
      totalRedemptions: 2,
      issuedCount: 1,
      usedCount: 1,
      walletExchangeCount: 1,
      luckySpinCount: 1,
      totalCoinsSpent: 100,
    });

    expect(allRes.body.referrals).toMatchObject({
      sourceOfTruth: 'billing_db.referral_reward_record',
      totalRecords: 3,
      rewardedCount: 1,
      pendingEligibilityCount: 1,
      policyBlockedCount: 1,
      totalReferrerCoinsRewarded: 150,
      totalRefereeCoinsRewarded: 50,
    });
    expect(allRes.body.crossServiceSummary).toMatchObject({
      enabled: false,
      status: 'NOT_REQUESTED',
      fallbackUsed: false,
      sourceOfTruth: 'billing_db',
    });

    // 2. Time-filtered Dashboard (November 2026 only — excludes October records)
    const novRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/dashboard')
      .query({ from: '2026-11-01', to: '2026-11-30' })
      .set('Authorization', adminToken)
      .expect(200);

    expect(novRes.body.revenue.verifiedPaidAmountVnd).toBe(448000); // 49000 + 399000
    expect(novRes.body.revenue.verifiedPaidCount).toBe(2);
    expect(novRes.body.subscriptions.totalSubscriptions).toBe(2);
    expect(novRes.body.subscriptions.cancelledCount).toBe(0);
    expect(novRes.body.coins.totalCoinsIssued).toBe(150);
    expect(novRes.body.coins.totalCoinsSpent).toBe(110);
    expect(novRes.body.withdrawals.totalRequests).toBe(3);
    expect(novRes.body.withdrawals.rejectedCount).toBe(0);
    expect(novRes.body.withdrawals.autoRejectedCount).toBe(1);
    expect(novRes.body.voucherRedemptions.totalRedemptions).toBe(1);
    expect(novRes.body.voucherRedemptions.totalCoinsSpent).toBe(100);
    expect(novRes.body.referrals.totalRecords).toBe(2);
    expect(novRes.body.referrals.policyBlockedCount).toBe(0);

    // 3. Optional cross-service HTTP summary via ResilientHttpService degrades gracefully when SVC-1 fails
    const requestSpy = jest
      .spyOn(ctx.http, 'request')
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:3001'));

    const fallbackRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/dashboard')
      .query({ includeCrossServiceUserSummary: 'true' })
      .set('Authorization', adminToken)
      .expect(200);

    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(fallbackRes.body.revenue.verifiedPaidAmountVnd).toBe(497000);
    expect(fallbackRes.body.crossServiceSummary).toMatchObject({
      enabled: true,
      status: 'FALLBACK_UNAVAILABLE',
      fallbackUsed: true,
      sourceOfTruth: 'billing_db',
      data: null,
    });

    // 4. Date filter validation
    const invalidRangeRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/dashboard')
      .query({ from: '2026-11-30', to: '2026-11-01' })
      .set('Authorization', adminToken);
    expect(invalidRangeRes.status).toBe(400);
    expect(invalidRangeRes.body.errorCode).toBe('INVALID_DATE_RANGE');

    const invalidDateRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/dashboard')
      .query({ from: '2026-02-31' })
      .set('Authorization', adminToken);
    expect(invalidDateRes.status).toBe(400);
    expect(invalidDateRes.body.errorCode).toBe('INVALID_DATE_FILTER');
  });

  it('should filter sensitive info', async () => {
    const adminToken = bearer(ADMIN_1);

    const [
      paymentsListRes,
      paymentDetailRes,
      subscriptionsRes,
      referralsRes,
      ledgerRes,
      auditLogsRes,
      withdrawalDetailRes,
    ] = await Promise.all([
      request(ctx.app.getHttpServer())
        .get('/api/v1/admin/payments')
        .set('Authorization', adminToken)
        .expect(200),
      request(ctx.app.getHttpServer())
        .get(`/api/v1/admin/payments/${paymentNovInitialId}`)
        .set('Authorization', adminToken)
        .expect(200),
      request(ctx.app.getHttpServer())
        .get('/api/v1/admin/subscriptions')
        .set('Authorization', adminToken)
        .expect(200),
      request(ctx.app.getHttpServer())
        .get('/api/v1/admin/referrals')
        .set('Authorization', adminToken)
        .expect(200),
      request(ctx.app.getHttpServer())
        .get('/api/v1/admin/wallet/ledger')
        .set('Authorization', adminToken)
        .expect(200),
      request(ctx.app.getHttpServer())
        .get('/api/v1/admin/billing/audit-logs')
        .set('Authorization', adminToken)
        .expect(200),
      request(ctx.app.getHttpServer())
        .get(`/api/v1/admin/withdrawals/${withdrawalPaidId}`)
        .set('Authorization', adminToken)
        .expect(200),
    ]);

    const forbiddenSubstrings = [
      dynEncToken,
      dynEncPhone,
      dynEncVoucher,
      dynRawTokenRef,
      dynWebhookSecret,
      dynJwtLike,
      dynFullBankAcc,
      dynRawPhone,
      'sensitive_auth_99',
    ];

    const responsesToInspect = [
      { name: 'GET /admin/payments', body: paymentsListRes.body },
      { name: 'GET /admin/payments/:paymentId', body: paymentDetailRes.body },
      { name: 'GET /admin/subscriptions', body: subscriptionsRes.body },
      { name: 'GET /admin/referrals', body: referralsRes.body },
      { name: 'GET /admin/wallet/ledger', body: ledgerRes.body },
      { name: 'GET /admin/billing/audit-logs', body: auditLogsRes.body },
      { name: 'GET /admin/withdrawals/:id', body: withdrawalDetailRes.body },
    ];

    for (const entry of responsesToInspect) {
      const serialized = JSON.stringify(entry.body);
      for (const secret of forbiddenSubstrings) {
        expect({
          endpoint: entry.name,
          leaked: serialized.includes(secret),
        }).toEqual({
          endpoint: entry.name,
          leaked: false,
        });
      }
      expect(serialized).not.toContain('encrypted_token_ref');
      expect(serialized).not.toContain('encrypted_phone');
      expect(serialized).not.toContain('raw_webhook_payload');
    }

    // Masked fields and sourceOfTruth remain intact for Admin operations
    expect(paymentsListRes.body.sourceOfTruth).toBe(
      'billing_db.payment_transaction',
    );
    expect(paymentDetailRes.body.sourceOfTruth).toBe(
      'billing_db.payment_transaction',
    );
    expect(subscriptionsRes.body.sourceOfTruth).toBe(
      'billing_db.user_subscription',
    );
    const activeSub = subscriptionsRes.body.items.find(
      (s: { subscriptionId: number }) => s.subscriptionId === 1,
    );
    expect(activeSub.mandateSummary).toEqual({
      mandateId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd01',
      provider: 'TINGEE',
      status: 'ACTIVE',
      bankBin: '970436',
      bankCode: 'VCB',
      bankName: 'Vietcombank',
      maskedAccount: '****6789',
      maskedPhone: '******789',
    });

    expect(withdrawalDetailRes.body.sourceOfTruth).toBe(
      'billing_db.coin_withdrawal_request',
    );
    expect(withdrawalDetailRes.body.bankAccountSnapshot.maskedAccount).toBe(
      '****6789',
    );
    expect(withdrawalDetailRes.body.payoutEvidence.accountNumber).toBe(
      '****6789',
    );
    expect(withdrawalDetailRes.body.payoutEvidence.apiKey).toBe('[REDACTED]');
  });

  it('should support paging, filtering, and whitelisted sort while rejecting non-whitelisted sort', async () => {
    const adminToken = bearer(ADMIN_1);

    // 1. Payments paging + filter + whitelisted sort
    const paidPayments = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/payments')
      .query({ status: 'PAID', sort: 'createdAt:asc', page: 1, limit: 1 })
      .set('Authorization', adminToken)
      .expect(200);

    expect(paidPayments.body.meta).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
      sort: 'createdAt:asc',
    });
    expect(paidPayments.body.items[0].orderCode).toBe('GMOCT0001');

    // 2. Subscriptions filter by autoRenew + status
    const activeAutoRenewSubs = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/subscriptions')
      .query({ status: 'ACTIVE', autoRenew: 'true', sort: 'expiresAt:asc' })
      .set('Authorization', adminToken)
      .expect(200);

    expect(activeAutoRenewSubs.body.meta.total).toBe(1);
    expect(activeAutoRenewSubs.body.items[0].planCode).toBe('PLUS_MONTHLY');

    // 3. Referrals filter + summary + sort
    const referralsRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/referrals')
      .query({ referrerUserId: 1, sort: 'referrerCoinsRewarded:desc' })
      .set('Authorization', adminToken)
      .expect(200);

    expect(referralsRes.body.sourceOfTruth).toBe(
      'billing_db.referral_reward_record',
    );
    expect(referralsRes.body.summary).toMatchObject({
      totalRecords: 2,
      rewardedCount: 1,
      pendingEligibilityCount: 1,
      totalReferrerCoinsRewarded: 150,
    });
    expect(referralsRes.body.items[0].status).toBe('REWARDED');

    // 4. Wallet ledger filter by DEBIT + sort by amount:asc
    const debitLedgerRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/wallet/ledger')
      .query({ type: 'DEBIT', sort: 'amount:asc' })
      .set('Authorization', adminToken)
      .expect(200);

    expect(debitLedgerRes.body.sourceOfTruth).toBe('billing_db.coin_ledger');
    expect(debitLedgerRes.body.immutable).toBe(true);
    expect(
      debitLedgerRes.body.items.map((i: { amount: number }) => i.amount),
    ).toEqual([-80, -30]);

    // 5. Reject unwhitelisted / SQL-injection sort across all 5 list endpoints
    const listEndpoints = [
      '/api/v1/admin/payments',
      '/api/v1/admin/subscriptions',
      '/api/v1/admin/referrals',
      '/api/v1/admin/wallet/ledger',
      '/api/v1/admin/billing/audit-logs',
    ];
    for (const endpoint of listEndpoints) {
      const badSortRes = await request(ctx.app.getHttpServer())
        .get(endpoint)
        .query({ sort: 'createdAt:desc;DROP TABLE coin_ledger' })
        .set('Authorization', adminToken);
      expect(badSortRes.status).toBe(400);
      expect(badSortRes.body.errorCode).toBe('INVALID_SORT_OPTION');
    }
  });

  it('should enforce read-only ledger/audit logs and capture audit trail with requestId across plan, config, referral, withdrawal, and payout mutations', async () => {
    const adminToken = bearer(ADMIN_1);

    // 1. Admin wallet ledger & audit logs are strictly read-only (no write/mutate routes exist)
    for (const readOnlyPath of [
      '/api/v1/admin/wallet/ledger',
      '/api/v1/admin/billing/audit-logs',
    ]) {
      const postRes = await request(ctx.app.getHttpServer())
        .post(readOnlyPath)
        .set('Authorization', adminToken)
        .send({ amount: 999999 });
      expect(postRes.status).toBe(404);

      const patchRes = await request(ctx.app.getHttpServer())
        .patch(`${readOnlyPath}/101`)
        .set('Authorization', adminToken)
        .send({ amount: 999999 });
      expect(patchRes.status).toBe(404);

      const deleteRes = await request(ctx.app.getHttpServer())
        .delete(`${readOnlyPath}/101`)
        .set('Authorization', adminToken);
      expect(deleteRes.status).toBe(404);
    }

    // 2. Plan mutation with x-request-id
    await request(ctx.app.getHttpServer())
      .post('/api/v1/admin/subscription-plans')
      .set('Authorization', adminToken)
      .set('x-request-id', 'req-plan-create-37')
      .send({
        code: 'PRO_MONTHLY',
        tier: 'PRO',
        name: 'Gói GiftMatch Pro Tháng',
        description: 'Gói 30 ngày Pro kiểm toán Prompt 37',
        priceVnd: 79000,
        billingCycleDays: 30,
        trialDays: 0,
        isActive: true,
        benefits: {
          maxRecipients: 200,
          dailyFreeSpins: 5,
          bonusCoins: 300,
        },
      })
      .expect(201);

    // 3. Coin & Referral config mutation with x-request-id
    await request(ctx.app.getHttpServer())
      .put('/api/v1/admin/coin-settings')
      .set('Authorization', adminToken)
      .set('x-request-id', 'req-referral-cfg-37')
      .send({
        expectedVersion: 1,
        changeReason: 'Cập nhật cấu hình thưởng giới thiệu phục vụ kiểm toán',
        referral: {
          enabled: true,
          eligibleStage: 'FIRST_QUALIFIED_ACTION',
          referrerRewardCoin: 60,
          refereeRewardCoin: 25,
        },
      })
      .expect(200);

    // 4. Withdrawal + Payout mutations (approve -> start-payout -> mark-paid) with x-request-id
    await ctx.dataSource.manager.query(
      `INSERT INTO coin_reservation (
         id, user_id, amount, status, purpose, ref_type, ref_id, idempotency_key, version, created_at, updated_at
       ) VALUES ($1, $2, $3, 'ACTIVE', 'COIN_WITHDRAWAL', 'WITHDRAWAL', $4, $5, 1, $6, $6)`,
      [
        '55555555-5555-4555-8555-555555555501',
        7,
        50,
        withdrawalPendingId,
        'idem-res-wd-pending',
        new Date('2026-11-07T10:00:00.000Z'),
      ],
    );

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/admin/withdrawals/${withdrawalPendingId}/approve`)
      .set('Authorization', adminToken)
      .set('x-request-id', 'req-wd-approve-37')
      .send({ reason: 'Đã đối chiếu nguồn Coin hợp lệ', skipAutoPayout: true })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/admin/withdrawals/${withdrawalPendingId}/start-payout`)
      .set('Authorization', adminToken)
      .set('x-request-id', 'req-payout-start-37')
      .send({ payoutChannel: 'MANUAL_BANK_TRANSFER' })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/admin/withdrawals/${withdrawalPendingId}/mark-paid`)
      .set('Authorization', adminToken)
      .set('x-request-id', 'req-payout-paid-37')
      .send({
        bankTransferReference: 'VCB-FT-370001',
        paidAt: '2026-11-11T09:30:00.000Z',
        confirmedManualBankTransfer: true,
        evidence: 'UNC chuyển khoản ngân hàng VCB-FT-370001',
      })
      .expect(200);

    // 5. Verify Audit Logs endpoint returns actor, action, resource, requestId, timestamp across all categories
    const allAuditRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/audit-logs')
      .set('Authorization', adminToken)
      .expect(200);

    expect(allAuditRes.body.sourceOfTruth).toBe('billing_db.billing_audit_log');
    expect(allAuditRes.body.immutable).toBe(true);
    const recordedActions = allAuditRes.body.items.map(
      (i: { action: string }) => i.action,
    );
    expect(recordedActions).toEqual(
      expect.arrayContaining([
        'SUBSCRIPTION_PLAN_CREATED',
        'UPDATE_COIN_SETTINGS',
        'UPDATE_REFERRAL_REWARD_CONFIG',
        'APPROVE_WITHDRAWAL',
        'START_WITHDRAWAL_PAYOUT',
        'MARK_WITHDRAWAL_PAID',
      ]),
    );

    const payoutAuditRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/audit-logs')
      .query({ category: 'PAYOUT', requestId: 'req-payout-paid-37' })
      .set('Authorization', adminToken)
      .expect(200);

    expect(payoutAuditRes.body.meta.total).toBe(1);
    expect(payoutAuditRes.body.items[0]).toMatchObject({
      actorType: 'ADMIN',
      actorId: '1',
      action: 'MARK_WITHDRAWAL_PAID',
      entityType: 'COIN_PAYOUT_TRANSACTION',
      requestId: 'req-payout-paid-37',
    });
    expect(payoutAuditRes.body.items[0].resource).toMatch(
      /^COIN_PAYOUT_TRANSACTION:/,
    );
    expect(typeof payoutAuditRes.body.items[0].timestamp).toBe('string');

    const referralAuditRes = await request(ctx.app.getHttpServer())
      .get('/api/v1/admin/billing/audit-logs')
      .query({ category: 'REFERRAL' })
      .set('Authorization', adminToken)
      .expect(200);

    expect(referralAuditRes.body.meta.total).toBe(1);
    expect(referralAuditRes.body.items[0]).toMatchObject({
      actorType: 'ADMIN',
      actorId: '1',
      action: 'UPDATE_REFERRAL_REWARD_CONFIG',
      entityType: 'REFERRAL_REWARD_CONFIG',
      requestId: 'req-referral-cfg-37',
    });
  });

  it('should enrich user fullName and email via HTTP user-service across admin payments, subscriptions, withdrawals, and voucher redemptions with safe fallback', async () => {
    const adminToken = bearer(ADMIN_1);
    const profiles: Record<number, { fullName: string; email: string }> = {
      1: { fullName: 'Dương Văn Tú', email: 'tu.user@giftmatch.vn' },
      2: { fullName: 'Admin Phong', email: 'admin@giftmatch.vn' },
      7: { fullName: 'Phúc Mai', email: 'maidinhphuc2005@gmail.com' },
    };

    const requestSpy = jest
      .spyOn(ctx.http, 'request')
      .mockImplementation((opts) => {
        const match = /\/api\/v1\/users\/(\d+)$/.exec(opts.url);
        const uid = match ? Number(match[1]) : 0;
        const profile = profiles[uid];
        if (profile && opts.headers?.Authorization === adminToken) {
          return Promise.resolve({
            data: {
              success: true,
              statusCode: 200,
              message: 'Thành công',
              data: {
                id: uid,
                fullName: profile.fullName,
                email: profile.email,
              },
            },
            telemetry: {
              serviceName: 'user-service',
              attempts: 1,
              durationMs: 3,
              circuitState: 'CLOSED',
            },
          });
        }
        return Promise.reject(new Error(`Unexpected SVC-1 call: ${opts.url}`));
      });

    try {
      const paymentsRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/payments')
        .query({ userId: 7 })
        .set('Authorization', adminToken)
        .expect(200);
      expect(paymentsRes.body.items[0]).toMatchObject({
        userId: 7,
        userFullName: 'Phúc Mai',
        userEmail: 'maidinhphuc2005@gmail.com',
        user: {
          userId: 7,
          fullName: 'Phúc Mai',
          email: 'maidinhphuc2005@gmail.com',
        },
      });

      const paymentDetailRes = await request(ctx.app.getHttpServer())
        .get(`/api/v1/admin/payments/${paymentNovInitialId}`)
        .set('Authorization', adminToken)
        .expect(200);
      expect(paymentDetailRes.body).toMatchObject({
        userId: 7,
        userFullName: 'Phúc Mai',
        userEmail: 'maidinhphuc2005@gmail.com',
        user: {
          userId: 7,
          fullName: 'Phúc Mai',
          email: 'maidinhphuc2005@gmail.com',
        },
      });

      // Unified payment search by #userId, planCode, userFullName, and userEmail
      const searchByUserIdRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/payments')
        .query({ search: '#7' })
        .set('Authorization', adminToken)
        .expect(200);
      expect(searchByUserIdRes.body.items.length).toBeGreaterThan(0);
      expect(
        searchByUserIdRes.body.items.every(
          (item: { userId: number }) => item.userId === 7,
        ),
      ).toBe(true);

      const searchByPlanCodeRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/payments')
        .query({ search: 'PRO_YEARLY' })
        .set('Authorization', adminToken)
        .expect(200);
      expect(searchByPlanCodeRes.body.items.length).toBeGreaterThan(0);
      expect(
        searchByPlanCodeRes.body.items.every(
          (item: { planCode: string }) => item.planCode === 'PRO_YEARLY',
        ),
      ).toBe(true);

      const searchByUserNameRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/payments')
        .query({ search: 'Phúc Mai' })
        .set('Authorization', adminToken)
        .expect(200);
      expect(searchByUserNameRes.body.items.length).toBeGreaterThan(0);
      expect(
        searchByUserNameRes.body.items.every(
          (item: { userId: number }) => item.userId === 7,
        ),
      ).toBe(true);

      const searchByUserEmailRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/payments')
        .query({ search: 'maidinhphuc2005@gmail.com' })
        .set('Authorization', adminToken)
        .expect(200);
      expect(searchByUserEmailRes.body.items.length).toBeGreaterThan(0);
      expect(
        searchByUserEmailRes.body.items.every(
          (item: { userId: number }) => item.userId === 7,
        ),
      ).toBe(true);

      const subsRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/subscriptions')
        .query({ userId: 7 })
        .set('Authorization', adminToken)
        .expect(200);
      expect(subsRes.body.items[0]).toMatchObject({
        userId: 7,
        userFullName: 'Phúc Mai',
        userEmail: 'maidinhphuc2005@gmail.com',
      });

      const withdrawalsRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/withdrawals')
        .query({ userId: 7 })
        .set('Authorization', adminToken)
        .expect(200);
      expect(withdrawalsRes.body.items[0]).toMatchObject({
        userId: 7,
        userFullName: 'Phúc Mai',
        userEmail: 'maidinhphuc2005@gmail.com',
        user: {
          userId: 7,
          fullName: 'Phúc Mai',
          email: 'maidinhphuc2005@gmail.com',
        },
      });

      const withdrawalDetailRes = await request(ctx.app.getHttpServer())
        .get(`/api/v1/admin/withdrawals/${withdrawalPendingId}`)
        .set('Authorization', adminToken)
        .expect(200);
      expect(withdrawalDetailRes.body).toMatchObject({
        userId: 7,
        userFullName: 'Phúc Mai',
        userEmail: 'maidinhphuc2005@gmail.com',
      });

      const redemptionsRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/voucher-redemptions')
        .query({ userId: 7 })
        .set('Authorization', adminToken)
        .expect(200);
      expect(redemptionsRes.body.items[0]).toMatchObject({
        userId: 7,
        userFullName: 'Phúc Mai',
        userEmail: 'maidinhphuc2005@gmail.com',
        user: {
          userId: 7,
          fullName: 'Phúc Mai',
          email: 'maidinhphuc2005@gmail.com',
        },
      });

      // Fallback safely when SVC-1 is unreachable
      requestSpy.mockRejectedValue(new Error('ECONNREFUSED user-service:3001'));

      const fallbackRedemptionsRes = await request(ctx.app.getHttpServer())
        .get('/api/v1/admin/voucher-redemptions')
        .query({ userId: 7 })
        .set('Authorization', adminToken)
        .expect(200);
      expect(fallbackRedemptionsRes.body.items[0]).toMatchObject({
        userId: 7,
        user: null,
        userFullName: null,
        userEmail: null,
      });
    } finally {
      requestSpy.mockRestore();
    }
  });
});
