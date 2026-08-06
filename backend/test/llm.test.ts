import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LLMService, LLMError } from '../src/services/llm.js';

const schema = z.object({
  action: z.enum(['followup', 'guide', 'new_question', 'finish']),
  next_question: z.string().nullable().optional(),
  directions: z.array(z.string()),
  difficulty_delta: z.union([z.literal(-1), z.literal(0), z.literal(1)]).default(0),
  used_context: z.boolean().default(false),
  reason: z.string(),
});

function okResponse(content: unknown, usage = {}): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 10, completion_tokens: 5, ...usage } }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function httpError(status: number, text = 'boom'): Response {
  return new Response(text, { status });
}

const baseOpts = {
  system: '你是测试面试官',
  user: '问题?',
  schema,
};

function makeService(fetchImpl: typeof fetch) {
  return new LLMService({
    providers: [
      { id: 'deepseek', api: 'openai', apiKey: 'k1', baseUrl: 'https://a.test', defaultModel: 'deepseek-chat' },
      { id: 'qwen', api: 'openai', apiKey: 'k2', baseUrl: 'https://b.test', defaultModel: 'qwen-plus' },
    ],
    fetchImpl,
    onCall: () => {},
  });
}

describe('LLMService.jsonCall', () => {
  it('成功路径:返回结构化数据', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        action: 'new_question',
        next_question: '讲讲 Redis 持久化',
        directions: ['缓存'],
        difficulty_delta: 0,
        used_context: false,
        reason: '覆盖缓存方向',
      }),
    );
    const llm = makeService(fetchMock);
    const res = await llm.jsonCall(baseOpts);
    expect(res.data.action).toBe('new_question');
    expect(res.data.next_question).toContain('Redis');
    expect(res.provider).toBe('deepseek');
    // 请求体带 json_object 与 schema 描述
    const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain('JSON Schema');
  });

  it('zod 校验失败:带错误信息重试后成功', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse({ bad: 'shape' })) // 校验失败
      .mockResolvedValueOnce(
        okResponse({
          action: 'finish',
          directions: [],
          difficulty_delta: 0,
          used_context: false,
          reason: 'ok',
        }),
      );
    const llm = makeService(fetchMock);
    const res = await llm.jsonCall(baseOpts);
    expect(res.data.action).toBe('finish');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // 第二次请求应携带上次校验错误
    const body = JSON.parse(fetchMock.mock.calls[1]![1]!.body as string);
    expect(body.messages[0].content).toContain('schema 校验失败');
  });

  it('provider 容灾:第一个 HTTP 500 重试耗尽,切到第二个成功', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(httpError(500)) // deepseek attempt 0
      .mockResolvedValueOnce(httpError(500)) // deepseek attempt 1
      .mockResolvedValueOnce(httpError(500)) // deepseek attempt 2 → 换 provider
      .mockResolvedValueOnce(
        okResponse({
          action: 'new_question',
          next_question: 'qwen 出的题',
          directions: [],
          difficulty_delta: 0,
          used_context: false,
          reason: '容灾成功',
        }),
      );
    const llm = makeService(fetchMock);
    const res = await llm.jsonCall(baseOpts);
    expect(res.provider).toBe('qwen');
    expect(res.data.next_question).toBe('qwen 出的题');
  });

  it('全部失败:抛出 LLMError', async () => {
    const fetchMock = vi.fn().mockResolvedValue(httpError(500));
    const llm = makeService(fetchMock);
    await expect(llm.jsonCall(baseOpts)).rejects.toThrow(LLMError);
    expect(fetchMock).toHaveBeenCalledTimes(6); // 2 provider × 3 attempt
  });

  it('无 provider 时构造即抛错', () => {
    expect(() => new LLMService({ providers: [] })).toThrow(/未配置任何 LLM provider/);
  });
});

describe('LLMService.streamJson', () => {
  it('流式:增量 delta + complete', async () => {
    // 构造 OpenAI 兼容 SSE 流:分 3 段返回 JSON
    const full = JSON.stringify({
      action: 'new_question',
      next_question: '流式出的题',
      directions: ['a'],
      difficulty_delta: 0,
      used_context: false,
      reason: 'r',
    });
    const sse = (s: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: s } }] })}\n\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(enc.encode(sse(full.slice(0, 15))));
        controller.enqueue(enc.encode(sse(full.slice(15, 40))));
        controller.enqueue(enc.encode(sse(full.slice(40))));
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(stream, { status: 200 }));
    const llm = makeService(fetchMock);
    const deltas: string[] = [];
    let complete: unknown = null;
    for await (const ev of llm.streamJson({ ...baseOpts, deltaPaths: ['next_question'] })) {
      if (ev.type === 'delta') deltas.push(ev.value);
      if (ev.type === 'complete') complete = ev.data;
    }
    expect(deltas).toEqual(['流式出的题']);
    expect((complete as any).next_question).toBe('流式出的题');
  });
});

// ============ 动作级模型策略(Pi Model 策略思路) ============

describe('LLMService 动作级模型策略', () => {
  function policyService(policy: Record<string, { model?: string; temperature?: number; maxTokens?: number }> | undefined, fetchMock: ReturnType<typeof vi.fn>) {
    return new LLMService({
      providers: [{ id: 'p1', api: 'openai', apiKey: 'k', baseUrl: 'https://a.test', defaultModel: 'default-model' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
      onCall: () => {},
      modelPolicy: policy,
    });
  }
  function lastBody(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    return JSON.parse(String(init?.body)) as Record<string, unknown>;
  }
  const ok = { action: 'new_question', next_question: null, directions: ['x'], reason: 'r' };

  it('策略表按 trace.action 覆盖 model(provider 默认被替换)', async () => {
    const fetchMock = vi.fn(async () => okResponse(ok));
    const svc = policyService({ decide: { model: 'fast-model', temperature: 0.1 } }, fetchMock);
    await svc.jsonCall({ ...baseOpts, trace: { action: 'decide' } });
    const body = lastBody(fetchMock);
    expect(body.model).toBe('fast-model');
    expect(body.temperature).toBe(0.1);
  });

  it('调用点显式 model/temperature 优先于策略表', async () => {
    const fetchMock = vi.fn(async () => okResponse(ok));
    const svc = policyService({ decide: { model: 'policy-model', temperature: 0.1 } }, fetchMock);
    await svc.jsonCall({ ...baseOpts, model: 'explicit-model', temperature: 0.9, trace: { action: 'decide' } });
    const body = lastBody(fetchMock);
    expect(body.model).toBe('explicit-model');
    expect(body.temperature).toBe(0.9);
  });

  it('未知 action 走 provider 默认模型 + 网关默认温度 0.2', async () => {
    const fetchMock = vi.fn(async () => okResponse(ok));
    const svc = policyService(undefined, fetchMock);
    await svc.jsonCall({ ...baseOpts, trace: { action: 'unknown_action' } });
    const body = lastBody(fetchMock);
    expect(body.model).toBe('default-model');
    expect(body.temperature).toBe(0.2);
  });
});

// ============ 协议适配器(Anthropic Messages) ============

const anthOk = { action: 'new_question', next_question: null, directions: ['x'], reason: 'r' };

function anthropicNonStreamResponse(content: string): Response {
  return new Response(
    JSON.stringify({ content: [{ type: 'text', text: content }], model: 'claude-x', usage: { input_tokens: 1, output_tokens: 1 } }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('LLMService Anthropic 协议适配器', () => {
  it('jsonCall:anthropic 请求形态正确(URL/headers/system 顶层/max_tokens 必填/无 response_format)', async () => {
    let url = '';
    let headers: Record<string, string> = {};
    let body: Record<string, unknown> = {};
    const fetchMock = vi.fn(async (u: string, init: RequestInit) => {
      url = u;
      headers = init.headers as Record<string, string>;
      body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return anthropicNonStreamResponse(JSON.stringify(anthOk));
    });
    const svc = new LLMService({
      providers: [{ id: 'claude', api: 'anthropic', apiKey: 'k-anthropic', baseUrl: 'https://api.anthropic.com', defaultModel: 'claude-sonnet' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
      onCall: () => {},
    });
    await svc.jsonCall({ ...baseOpts, trace: { action: 'evaluate' } });
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers['x-api-key']).toBe('k-anthropic');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(body.model).toBe('claude-sonnet');
    expect(body.max_tokens).toBe(4096); // 必填,缺省补默认
    expect(body.response_format).toBeUndefined(); // 无 JSON mode 字段
    expect(typeof body.system).toBe('string'); // system 顶层
    expect((body.messages as any[]).every((m) => m.role !== 'system')).toBe(true);
  });

  it('streamJson:解析 anthropic SSE(content_block_delta)得到完整 JSON + thinking 映射 reasoning', async () => {
    const sse = (o: unknown) => 'data: ' + JSON.stringify(o) + '\n\n';
    const sseChunks = [
      sse({ type: 'message_start', message: { id: 'm1' } }),
      sse({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '让我想想' } }),
      sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: '{"action":"new_' } }),
      sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'question","next_question":null,"directions":["x"],"reason":"r"}' } }),
      sse({ type: 'message_stop' }),
    ];
    const fetchMock = vi.fn(async () => new Response(sseChunks.join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    const svc = new LLMService({
      providers: [{ id: 'claude', api: 'anthropic', apiKey: 'k', baseUrl: 'https://api.anthropic.com', defaultModel: 'claude-sonnet' }],
      fetchImpl: fetchMock as unknown as typeof fetch,
      onCall: () => {},
    });
    const events: string[] = [];
    let finalData: unknown = null;
    for await (const ev of svc.streamJson({ ...baseOpts, trace: { action: 'decide' } })) {
      if (ev.type === 'reasoning') events.push(`thinking:${ev.text}`);
      if (ev.type === 'complete') finalData = ev.data;
    }
    expect(events).toContain('thinking:让我想想');
    expect(finalData).toEqual(anthOk);
  });

  it('容灾:anthropic 失败自动切 openai provider', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('api.anthropic.com')) return new Response('boom', { status: 500 });
      return okResponse(anthOk);
    });
    const svc = new LLMService({
      providers: [
        { id: 'claude', api: 'anthropic', apiKey: 'k1', baseUrl: 'https://api.anthropic.com', defaultModel: 'claude-sonnet' },
        { id: 'openai', api: 'openai', apiKey: 'k2', baseUrl: 'https://api.openai.com', defaultModel: 'gpt' },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
      onCall: () => {},
    });
    const res = await svc.jsonCall({ ...baseOpts, trace: { action: 'evaluate' } });
    expect(res.provider).toBe('openai');
  });
});
