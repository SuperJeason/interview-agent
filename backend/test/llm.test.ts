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
      { id: 'deepseek', apiKey: 'k1', baseUrl: 'https://a.test', defaultModel: 'deepseek-chat' },
      { id: 'qwen', apiKey: 'k2', baseUrl: 'https://b.test', defaultModel: 'qwen-plus' },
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
