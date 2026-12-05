import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import { ChatRecipientResolverService } from '../services/chat-recipient-resolver.service';

describe('ChatRecipientResolverService', () => {
  let resolver: ChatRecipientResolverService;
  let resilientHttp: ResilientHttpService;
  let configService: ConfigService;

  const mockTelemetry = {
    serviceName: 'user-service',
    attempts: 1,
    durationMs: 5,
    circuitState: 'CLOSED' as const,
  };

  beforeEach(() => {
    resilientHttp = new ResilientHttpService();
    configService = {
      get: jest.fn((key: string) => {
        if (key === 'app') {
          return { userServiceUrl: 'http://user-service:3001' };
        }
        return undefined;
      }),
    } as unknown as ConfigService;

    resolver = new ChatRecipientResolverService(
      resilientHttp,
      configService as any,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should match existing recipient by relationship when user mentions generic role ("Mẹ")', async () => {
    const requestSpy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        data: [
          {
            id: 1,
            userId: 1,
            name: 'Mẹ',
            relationship: 'MOTHER',
            gender: 'FEMALE',
            interestSlugs: ['tra-thao-moc'],
          },
        ],
        telemetry: mockTelemetry,
      });

    const result = await resolver.resolveFromCriteria({
      userId: 1,
      criteria: {
        relationship: 'mother',
        recipientName: 'Mẹ',
        interestSlugs: ['tra-thao-moc'],
      },
    });

    expect(result.status).toBe('MATCHED_EXISTING');
    expect(result.autoCreated).toBe(false);
    expect(result.recipientId).toBe(1);
    expect(result.matchReason).toBe('RELATIONSHIP_MATCH');
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(requestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: 'http://user-service:3001/api/v1/recipients?userId=1',
      }),
    );
  });

  it('should distinguish a new person by proper name ("Bạn Minh") even when another FRIEND ("Bạn An") exists', async () => {
    const requestSpy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        data: [
          {
            id: 2,
            userId: 1,
            name: 'Bạn An',
            relationship: 'FRIEND',
            gender: 'MALE',
          },
        ],
        telemetry: mockTelemetry,
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            id: 9,
            userId: 1,
            name: 'Bạn Minh',
            relationship: 'FRIEND',
            gender: 'MALE',
            ageGroup: '18_25',
            interestSlugs: ['do-an-vat'],
            budgetMin: 200000,
            budgetMax: 500000,
          },
        },
        telemetry: mockTelemetry,
      });

    const result = await resolver.resolveFromCriteria({
      userId: 1,
      criteria: {
        relationship: 'friend',
        recipientName: 'Bạn Minh',
        gender: 'male',
        ageRange: '18-25',
        interestSlugs: ['do-an-vat'],
        budgetMin: 200000,
        budgetMax: 500000,
      },
    });

    expect(result.status).toBe('CREATED_NEW');
    expect(result.autoCreated).toBe(true);
    expect(result.recipientId).toBe(9);
    expect(result.recipient?.name).toBe('Bạn Minh');
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(requestSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: 'POST',
        url: 'http://user-service:3001/api/v1/recipients',
        maxRetries: 0,
        body: expect.objectContaining({
          userId: 1,
          name: 'Bạn Minh',
          relationship: 'FRIEND',
          gender: 'MALE',
          ageGroup: '18_25',
          interestSlugs: ['do-an-vat'],
          budgetMin: 200000,
          budgetMax: 500000,
        }),
      }),
    );
  });

  it('should match specific existing recipient by proper name among multiple friends', async () => {
    const requestSpy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: [
            {
              id: 2,
              userId: 1,
              name: 'Bạn An',
              relationship: 'FRIEND',
            },
            {
              id: 3,
              userId: 1,
              name: 'Bạn Bình',
              relationship: 'FRIEND',
            },
          ],
        },
        telemetry: mockTelemetry,
      });

    const result = await resolver.resolveFromCriteria({
      userId: 1,
      criteria: {
        relationship: 'friend',
        recipientName: 'Bạn An',
      },
    });

    expect(result.status).toBe('MATCHED_EXISTING');
    expect(result.autoCreated).toBe(false);
    expect(result.recipientId).toBe(2);
    expect(result.matchReason).toBe('NAME_MATCH');
    expect(requestSpy).toHaveBeenCalledTimes(1);
  });

  it('should return AMBIGUOUS when generic role matches multiple CRM profiles', async () => {
    const requestSpy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        data: [
          { id: 2, userId: 1, name: 'Bạn An', relationship: 'FRIEND' },
          { id: 3, userId: 1, name: 'Bạn Bình', relationship: 'FRIEND' },
        ],
        telemetry: mockTelemetry,
      });

    const result = await resolver.resolveFromCriteria({
      userId: 1,
      criteria: {
        relationship: 'friend',
        recipientName: 'Bạn bè',
      },
    });

    expect(result.status).toBe('AMBIGUOUS');
    expect(result.autoCreated).toBe(false);
    expect(result.candidates).toEqual([
      { id: 2, name: 'Bạn An', relationship: 'FRIEND' },
      { id: 3, name: 'Bạn Bình', relationship: 'FRIEND' },
    ]);
    expect(requestSpy).toHaveBeenCalledTimes(1);
  });

  it('should handle 403 quota exceeded from SVC-1 gracefully with suggestedProfile', async () => {
    jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        data: [],
        telemetry: mockTelemetry,
      })
      .mockRejectedValueOnce(
        new HttpException(
          {
            error: {
              errorCode: 'FORBIDDEN_FREE_PLAN_LIMIT',
              message:
                'Tài khoản gói FREE chỉ được tạo tối đa 3 hồ sơ người nhận.',
            },
          },
          HttpStatus.FORBIDDEN,
        ),
      );

    const result = await resolver.resolveFromCriteria({
      userId: 1,
      criteria: {
        relationship: 'boss',
        recipientName: 'Sếp Tuấn',
        gender: 'male',
        interestSlugs: ['do-cong-so'],
      },
    });

    expect(result.status).toBe('QUOTA_EXCEEDED');
    expect(result.autoCreated).toBe(false);
    expect(result.message).toContain('FREE');
    expect(result.suggestedProfile).toEqual(
      expect.objectContaining({
        userId: 1,
        name: 'Sếp Tuấn',
        relationship: 'BOSS',
        gender: 'MALE',
      }),
    );
  });

  it('should return NEEDS_CREATION when autoCreate is false and no profile exists', async () => {
    const requestSpy = jest
      .spyOn(resilientHttp, 'request')
      .mockResolvedValueOnce({
        data: [],
        telemetry: mockTelemetry,
      });

    const result = await resolver.resolveFromCriteria({
      userId: 1,
      autoCreate: false,
      criteria: {
        relationship: 'lover',
        recipientName: 'Người yêu Hoa',
        gender: 'female',
      },
    });

    expect(result.status).toBe('NEEDS_CREATION');
    expect(result.autoCreated).toBe(false);
    expect(result.suggestedProfile?.name).toBe('Người yêu Hoa');
    expect(result.suggestedProfile?.relationship).toBe('LOVER');
    expect(requestSpy).toHaveBeenCalledTimes(1);
  });

  it('should return UNAVAILABLE gracefully when SVC-1 is unreachable', async () => {
    jest
      .spyOn(resilientHttp, 'request')
      .mockRejectedValueOnce(new ServiceUnavailableException('SVC-1 down'));

    const result = await resolver.resolveFromCriteria({
      userId: 1,
      criteria: {
        relationship: 'mother',
        recipientName: 'Mẹ',
      },
    });

    expect(result.status).toBe('UNAVAILABLE');
    expect(result.autoCreated).toBe(false);
    expect(result.suggestedProfile?.relationship).toBe('MOTHER');
  });

  it('should return SKIPPED when userId or recipient criteria is missing', async () => {
    const noUser = await resolver.resolveFromCriteria({
      criteria: { relationship: 'mother', recipientName: 'Mẹ' },
    });
    expect(noUser).toEqual({ status: 'SKIPPED', autoCreated: false });

    const noTarget = await resolver.resolveFromCriteria({
      userId: 1,
      criteria: {},
    });
    expect(noTarget).toEqual({ status: 'SKIPPED', autoCreated: false });
  });
});
