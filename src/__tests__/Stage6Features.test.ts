import { beforeEach, describe, expect, it, vi } from 'vitest';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const { composeHeuristicSpintax, generateSpintaxTemplate } = await import(
  '../core/ai/SpintaxCopilot.ts'
);
const { AdapterRegistry, LiveAdapterRegistry } = await import(
  '../core/adapters/PlatformAdapters.ts'
);
const { rewriteGatewayUrl, validateGatewayUrl, validateProxyUrl } = await import(
  '../core/network/ProxyGateway.ts'
);
const { compileDripSequence } = await import('../core/scheduler/DripSequenceEngine.ts');
const { STOP_ON_REPLY_DETAIL, scheduler } = await import('../core/scheduler/SchedulerEngine.ts');
const { VaultStorage, defaultProxySettings, emptyVault } = await import(
  '../core/security/VaultStorage.ts'
);
const { countSpintaxPermutations } = await import('../core/templates/SpintaxEngine.ts');
interface TestHttpServer {
  listen(port: number, host: string, cb: () => void): void;
  address(): { port: number };
  close(cb: () => void): void;
}

const serverModPath = '../../scripts/local-api-server.mjs';
const { createLocalApiHttpServer } = (await import(/* @vite-ignore */ serverModPath)) as {
  createLocalApiHttpServer: (token?: string) => TestHttpServer;
};

describe('Stage 6: AI Spintax Co-Pilot, Multi-Step Drip Engine & Local REST API', () => {
  beforeEach(async () => {
    backingStore.clear();
    await VaultStorage.setPassphrase(null);
    await VaultStorage.save(emptyVault());
    await VaultStorage.saveProxyConfigs(defaultProxySettings());
    await VaultStorage.updateAssistantSettings({
      provider: 'LOCAL_HEURISTIC',
      geminiApiKey: '',
      openaiApiKey: '',
      localApiToken: 'test_local_bearer_99',
      localApiPort: 3088,
    });
    scheduler.replaceAll([]);
    vi.restoreAllMocks();
  });

  it('generates multi-permutation spintax across all 4 tones and supports Gemini/OpenAI providers', async () => {
    for (const tone of ['casual', 'professional', 'direct', 'persuasive'] as const) {
      const tpl = composeHeuristicSpintax('Friendly follow-up on project quote', tone);
      expect(tpl).toContain('{recipient}');
      expect(countSpintaxPermutations(tpl)).toBeGreaterThanOrEqual(6);
    }

    await VaultStorage.updateAssistantSettings({
      provider: 'GEMINI',
      geminiApiKey: 'AIza_test_key',
    });

    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '{Hi|Hello} {recipient}, {quick check|following up} on Q4.' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      const geminiRes = await generateSpintaxTemplate('Q4 check-in', 'direct', 'x');
      expect(geminiRes.source).toBe('gemini');
      expect(geminiRes.template).toContain('{Hi|Hello}');
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('compiles a 3-step drip sequence and halts Steps 2 & 3 when recipient replies after Step 1', async () => {
    const sentBodies: string[] = [];
    vi.spyOn(AdapterRegistry.whatsapp, 'sendMessage').mockImplementation(async (_to, body) => {
      sentBodies.push(body);
      return { success: true, messageId: `wamid.${sentBodies.length}`, timestamp: Date.now() };
    });

    const t0 = Date.now();
    const drafts = compileDripSequence({
      platform: 'whatsapp',
      recipients: ['+14155550177'],
      initialMessage: 'Step 1 initial proposal',
      initialTimestamp: t0 - 50,
      stopOnReply: true,
      jitterPercent: 0,
      followUpSteps: [
        {
          id: 'step-2',
          delayValue: 3,
          delayUnit: 'days',
          message: 'Step 2 follow-up (+3d)',
          onlyIfNoReply: true,
        },
        {
          id: 'step-3',
          delayValue: 4,
          delayUnit: 'days',
          message: 'Step 3 final reminder (+7d)',
          onlyIfNoReply: true,
        },
      ],
    });

    expect(drafts).toHaveLength(3);
    expect(drafts[0]?.sequenceId).toBeDefined();
    expect(drafts[0]?.sequenceId).toBe(drafts[1]?.sequenceId);
    expect(drafts[1]?.stepIndex).toBe(2);
    expect(drafts[2]?.stepIndex).toBe(3);

    const jobs = scheduler.addBatch(drafts);
    await vi.waitFor(() => expect(sentBodies).toHaveLength(1));

    // Recipient replies after Step 1
    const stopped = scheduler.ingestInboundReply({
      platform: 'whatsapp',
      sender: '+1 (415) 555-0177',
      text: 'Approved!',
      timestamp: t0 + 1000,
    });
    expect(stopped).toBe(2); // Both Step 2 and Step 3 halted

    // Even if clock jumps +10 days into the future, Steps 2 & 3 never send
    scheduler.tick(t0 + 10 * 86_400_000);
    await new Promise((r) => setTimeout(r, 40));
    expect(sentBodies).toHaveLength(1);

    const step2 = scheduler.getJobs().find((j) => j.id === jobs[1]!.id)!;
    const step3 = scheduler.getJobs().find((j) => j.id === jobs[2]!.id)!;
    expect(step2.status).toBe('COMPLETED');
    expect(step3.status).toBe('COMPLETED');
    expect(step2.logs.at(-1)?.detail).toBe(STOP_ON_REPLY_DETAIL);
  });

  it('serves authenticated POST /api/v1/jobs/schedule and GET /api/v1/jobs/status over HTTP', async () => {
    const server = createLocalApiHttpServer('test_local_bearer_99');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Rejects unauthorized caller
      const unauth = await fetch(`${baseUrl}/api/v1/jobs/status`);
      expect(unauth.status).toBe(401);

      // 2. Schedules a job via POST /api/v1/jobs/schedule
      const createRes = await fetch(`${baseUrl}/api/v1/jobs/schedule`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test_local_bearer_99',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          platform: 'x',
          recipient: '@automation_hook',
          message: 'Queued from n8n webhook',
          runAt: Date.now() + 600_000,
        }),
      });
      expect(createRes.status).toBe(201);
      const createdJson = (await createRes.json()) as { ok: boolean; jobId: string };
      expect(createdJson.ok).toBe(true);
      expect(createdJson.jobId).toBeTruthy();

      // 3. Returns live queue telemetry on GET /api/v1/jobs/status
      const statusRes = await fetch(`${baseUrl}/api/v1/jobs/status`, {
        headers: { Authorization: 'Bearer test_local_bearer_99' },
      });
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as { total: number; scheduled: number };
      expect(statusJson.total).toBe(1);
      expect(statusJson.scheduled).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('routes TikTok dispatches through Custom API Gateway and auto-falls back to direct when host VPN is active', async () => {
    expect(validateProxyUrl('socks5://user:pass@127.0.0.1:1080')).toEqual({
      valid: true,
      protocol: 'socks5',
    });
    expect(validateProxyUrl('ftp://bad-scheme:21').valid).toBe(false);
    expect(validateGatewayUrl('https://tiktok-relay.example.workers.dev').valid).toBe(true);

    const rewritten = rewriteGatewayUrl(
      'https://open.tiktokapis.com/v2/business/message/send/?region=in',
      'https://tiktok-relay.example.workers.dev',
    );
    expect(rewritten.url).toBe(
      'https://tiktok-relay.example.workers.dev/v2/business/message/send/?region=in',
    );
    expect(rewritten.extraHeaders['X-Upstream-Origin']).toBe('https://open.tiktokapis.com');

    await VaultStorage.updatePlatform('tiktok', {
      clientKey: 'tt_ck',
      clientSecret: 'tt_cs',
      accessToken: 'act_live_tiktok_token',
      webhookUrl: '',
    });
    await VaultStorage.updateProxyConfig('tiktok', {
      enabled: true,
      proxyUrl: '',
      customGatewayUrl: 'https://tiktok-relay.example.workers.dev',
      fallbackToDirect: true,
    });

    const calledUrls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      calledUrls.push(urlStr);
      // Simulate relay returning 502 Bad Gateway while host VPN can reach open.tiktokapis.com directly
      if (urlStr.includes('tiktok-relay.example.workers.dev')) {
        return new Response(JSON.stringify({ error: 'Bad Gateway' }), { status: 502 });
      }
      return new Response(JSON.stringify({ data: { message_id: 'tt_direct_vpn_ok_1' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      const res = await LiveAdapterRegistry.tiktok.sendMessage('@creator_in', 'Namaste from relay');
      expect(res.success).toBe(true);
      expect(res.messageId).toBe('tt_direct_vpn_ok_1');
      expect(calledUrls).toEqual([
        'https://tiktok-relay.example.workers.dev/v2/business/message/send/',
        'https://open.tiktokapis.com/v2/business/message/send/',
      ]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
