#!/usr/bin/env node
/**
 * GiftMatch Microservices — Fault Injection & Metrics Runner
 *
 * Usage:
 *   Live Docker Compose stack:
 *     GATEWAY_URL=http://localhost:8080 JWT_TOKEN=<token> node scripts/run-fault-experiments.mjs
 *
 *   Self-test loopback verification (no Docker required):
 *     node scripts/run-fault-experiments.mjs --self-test
 */

import http from 'node:http';

const SELF_TEST = process.argv.includes('--self-test');
const GATEWAY_URL = (process.env.GATEWAY_URL || 'http://localhost:8080').replace(
  /\/$/,
  '',
);
const JWT_TOKEN = process.env.JWT_TOKEN || '';

async function timedRequest(url, options = {}) {
  const startedAt = performance.now();
  const res = await fetch(url, options);
  const latencyMs = Number((performance.now() - startedAt).toFixed(2));
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return {
    status: res.status,
    latencyMs,
    requestId: res.headers.get('x-request-id'),
    body,
  };
}

function summarizeLatencies(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const avg =
    sorted.reduce((sum, val) => sum + val, 0) / Math.max(1, sorted.length);
  const p95Idx = Math.min(
    sorted.length - 1,
    Math.floor(sorted.length * 0.95),
  );
  return {
    count: sorted.length,
    avgMs: Number(avg.toFixed(2)),
    p95Ms: sorted[p95Idx] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
  };
}

async function startSelfTestServer() {
  let walletBalance = 100;
  let catalogDown = false;
  const processedEvents = new Set();

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const payload = raw ? JSON.parse(raw) : {};
      res.setHeader('content-type', 'application/json');
      res.setHeader('x-request-id', 'selftest-corr-id');

      if (req.url === '/health') {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            status: catalogDown ? 'degraded' : 'ok',
            service: 'api-gateway',
            rabbitMqBrokerConsumerActive: true,
          }),
        );
        return;
      }

      if (req.url === '/api/v1/matching/sessions') {
        if (payload.simulateCatalogFailure || catalogDown) {
          walletBalance -= 10;
          walletBalance += 10; // Saga compensation refund
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              errorCode: 'MATCHING_SAGA_FAILED_AND_COMPENSATED',
              sessionStatus: 'FAILED_COMPENSATED',
              walletBalanceAfter: walletBalance,
            }),
          );
          return;
        }
        if (payload.simulateCatalogDelayMs && payload.simulateCatalogDelayMs > 2000) {
          setTimeout(() => {
            res.statusCode = 504;
            res.end(
              JSON.stringify({
                errorCode: 'DOWNSTREAM_TIMEOUT',
                sessionStatus: 'FAILED_COMPENSATED',
                walletBalanceAfter: walletBalance,
              }),
            );
          }, 120);
          return;
        }
        res.statusCode = 201;
        res.end(
          JSON.stringify({
            status: 'COMPLETED',
            walletBalanceAfter: walletBalance,
          }),
        );
        return;
      }

      if (req.url === '/api/v1/events/1/trigger-reminder') {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            sendStatus: catalogDown ? 'SENT_WITH_FALLBACK' : 'SENT',
            suggestedProductsCount: catalogDown ? 0 : 3,
          }),
        );
        return;
      }

      if (req.url === '/_chaos/toggle-catalog') {
        catalogDown = Boolean(payload.down);
        res.statusCode = 200;
        res.end(JSON.stringify({ catalogDown }));
        return;
      }

      if (req.url === '/_rabbitmq/simulate-idempotency') {
        const key = String(payload.dedupeKey || '');
        if (processedEvents.has(key)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ outcome: 'DUPLICATE_SKIPPED' }));
          return;
        }
        processedEvents.add(key);
        res.statusCode = 200;
        res.end(JSON.stringify({ outcome: 'PROCESSED' }));
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ errorCode: 'NOT_FOUND' }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function main() {
  let targetUrl = GATEWAY_URL;
  let selfTestHandle = null;

  if (SELF_TEST) {
    selfTestHandle = await startSelfTestServer();
    targetUrl = selfTestHandle.baseUrl;
  }

  try {
    const authHeaders = {
      'content-type': 'application/json',
      ...(JWT_TOKEN ? { authorization: `Bearer ${JWT_TOKEN}` } : {}),
    };

    const baselineLatencies = [];
    for (let i = 0; i < 5; i++) {
      const r = await timedRequest(`${targetUrl}/health`, {
        headers: authHeaders,
      });
      baselineLatencies.push(r.latencyMs);
    }

    const matchingBaseline = await timedRequest(
      `${targetUrl}/api/v1/matching/sessions`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          userId: 1,
          relationship: 'LOVER',
          occasionSlug: 'sinh-nhat',
          budgetMin: 200000,
          budgetMax: 600000,
          useCoinBoost: false,
        }),
      },
    );

    if (SELF_TEST) {
      await timedRequest(`${targetUrl}/_chaos/toggle-catalog`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ down: true }),
      });
    }

    const sagaFault = await timedRequest(
      `${targetUrl}/api/v1/matching/sessions`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          userId: 1,
          relationship: 'LOVER',
          occasionSlug: 'sinh-nhat',
          budgetMin: 200000,
          budgetMax: 600000,
          useCoinBoost: true,
          simulateCatalogFailure: true,
        }),
      },
    );

    const slowTimeoutFault = await timedRequest(
      `${targetUrl}/api/v1/matching/sessions`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          userId: 1,
          relationship: 'LOVER',
          occasionSlug: 'sinh-nhat',
          budgetMin: 200000,
          budgetMax: 600000,
          useCoinBoost: true,
          simulateCatalogDelayMs: 5000,
        }),
      },
    );

    const reminderFallback = await timedRequest(
      `${targetUrl}/api/v1/events/1/trigger-reminder`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({}),
      },
    );

    const report = {
      mode: SELF_TEST ? 'SELF_TEST_LOOPBACK' : 'LIVE_GATEWAY',
      targetUrl,
      executedAt: new Date().toISOString(),
      healthBaseline: summarizeLatencies(baselineLatencies),
      experiment1_matchingBaseline: {
        status: matchingBaseline.status,
        latencyMs: matchingBaseline.latencyMs,
      },
      experiment2_sagaCompensation: {
        status: sagaFault.status,
        latencyMs: sagaFault.latencyMs,
        body: sagaFault.body,
      },
      experiment3_slowServiceTimeout: {
        status: slowTimeoutFault.status,
        latencyMs: slowTimeoutFault.latencyMs,
        body: slowTimeoutFault.body,
      },
      experiment4_reminderGracefulDegradation: {
        status: reminderFallback.status,
        latencyMs: reminderFallback.latencyMs,
        body: reminderFallback.body,
      },
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (selfTestHandle) {
      selfTestHandle.server.close();
    }
  }
}

main().catch((err) => {
  console.error('Fault experiment runner failed:', err);
  process.exit(1);
});
