import { HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request, Response } from 'express';
import {
  ResilientHttpService,
  markPassthroughHttpException,
} from '@app/common';
import { GatewayController } from './gateway.controller';

describe('GatewayController — Google OAuth Route Policy', () => {
  it('should forward POST /api/v1/auth/google/login to user-service with maxRetries=0 and external timeout', async () => {
    const requestSpy = jest.fn().mockResolvedValue({
      data: {
        success: true,
        statusCode: 200,
        data: { token: 'jwt-token' },
      },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 120,
        circuitState: 'CLOSED',
      },
    });

    const resilientHttp = {
      request: requestSpy,
    } as unknown as ResilientHttpService;
    const jwtService = new JwtService({});
    const controller = new GatewayController(resilientHttp, jwtService);

    const req = {
      ip: '127.0.0.1',
      method: 'POST',
      originalUrl: '/api/v1/auth/google/login',
      headers: { 'content-type': 'application/json' },
      body: { code: '4/0AcvDMr-auth-code' },
    } as unknown as Request;

    const statusSpy = jest.fn().mockReturnThis();
    const jsonSpy = jest.fn();
    const setHeaderSpy = jest.fn();
    const res = {
      status: statusSpy,
      json: jsonSpy,
      setHeader: setHeaderSpy,
    } as unknown as Response;

    await controller.proxyRequest(req, res);

    expect(requestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'user-service',
        method: 'POST',
        maxRetries: 0,
        timeoutMs: 15000,
      }),
    );
    expect(statusSpy).toHaveBeenCalledWith(HttpStatus.OK);
    expect(jsonSpy).toHaveBeenCalledWith({
      success: true,
      statusCode: 200,
      data: { token: 'jwt-token' },
    });
  });

  it('should forward passthrough 503 error from user-service Google Auth without masking status', async () => {
    const passthroughError = markPassthroughHttpException(
      new ServiceUnavailableException({
        errorCode: 'GOOGLE_AUTH_NOT_CONFIGURED',
        message: 'Thiếu GOOGLE_CLIENT_ID',
      }),
    );

    const resilientHttp = {
      request: jest.fn().mockRejectedValue(passthroughError),
    } as unknown as ResilientHttpService;
    const controller = new GatewayController(resilientHttp, new JwtService({}));

    const req = {
      ip: '127.0.0.1',
      method: 'POST',
      originalUrl: '/api/v1/auth/google/login',
      headers: { 'content-type': 'application/json' },
      body: { code: '4/0AcvDMr-auth-code' },
    } as unknown as Request;

    const statusSpy = jest.fn().mockReturnThis();
    const jsonSpy = jest.fn();
    const res = {
      status: statusSpy,
      json: jsonSpy,
    } as unknown as Response;

    await controller.proxyRequest(req, res);

    expect(statusSpy).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(jsonSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'GOOGLE_AUTH_NOT_CONFIGURED',
      }),
    );
  });
});
