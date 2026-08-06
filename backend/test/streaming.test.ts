import { describe, expect, it } from 'vitest';
import { JsonIncrementalParser, MultiToolStreamParser, estimateTokens } from '../src/streaming.js';

describe('JsonIncrementalParser', () => {
  it('逐块喂入流式 JSON,提取注册字段增量', () => {
    const parser = new JsonIncrementalParser(['next_question', 'reason']);
    const events: string[] = [];
    // 模拟 LLM 流:分多次返回
    for (const piece of [
      '{"action": "new_question", "next_question": "你',
      '刚才说性能提升50%,这个数字',
      '怎么测出来的?", "directions": ["a"], "reason": "追问量化细节",',
      '"difficulty_delta": 0, "used_context": false}',
    ]) {
      for (const ev of parser.feed(piece)) {
        if (ev.type === 'delta') events.push(`${ev.path}=${ev.value}`);
      }
    }
    // next_question 完整值只在字符串闭合后 emit 一次;reason 同理由现
    expect(events).toEqual([
      'next_question=你刚才说性能提升50%,这个数字怎么测出来的?',
      'reason=追问量化细节',
    ]);
  });

  it('complete 事件携带完整解析结果,且只触发一次', () => {
    const parser = new JsonIncrementalParser(['next_question']);
    let completeCount = 0;
    let data: unknown = null;
    const feed = '{"a": {"b": [1,2]}, "next_question": "hi"}';
    for (const piece of [feed.slice(0, 10), feed.slice(10, 20), feed.slice(20)]) {
      for (const ev of parser.feed(piece)) {
        if (ev.type === 'complete') {
          completeCount++;
          data = ev.data;
        }
      }
    }
    // 再喂多余数据(理论上不会发生)
    for (const ev of parser.feed('more')) {
      if (ev.type === 'complete') completeCount++;
    }
    expect(completeCount).toBe(1);
    expect(data).toEqual({ a: { b: [1, 2] }, next_question: 'hi' });
  });

  it('处理转义字符与嵌套结构', () => {
    const parser = new JsonIncrementalParser(['guidance']);
    const events: string[] = [];
    for (const ev of parser.feed('{"guidance": "他说\\"对\\"", "x": {"y": 1}}')) {
      if (ev.type === 'delta') events.push(ev.value);
    }
    expect(events).toEqual(['他说"对"']);
  });

  it('未注册字段不产生 delta', () => {
    const parser = new JsonIncrementalParser([]);
    const events = parser.feed('{"next_question": "hi", "action": "finish"}');
    expect(events.filter((e) => e.type === 'delta')).toHaveLength(0);
  });
});

describe('MultiToolStreamParser(多工具流式解析)', () => {
  it('按 index 独立解析:工具名到齐后增量提取注册字段,complete 携带工具名', () => {
    const parser = new MultiToolStreamParser({ ask_new_question: ['question'], finish_interview: [] });
    const events: string[] = [];
    // index 0:ask_new_question 参数分片(名称先到)
    for (const ev of parser.feed(0, 'ask_new_question', '{"question":"讲讲')) {
      if (ev.type === 'delta') events.push(`0:${ev.tool}:${ev.path}=${ev.value}`);
    }
    expect(events).toEqual([]); // 字符串未闭合,不产生 delta
    for (const ev of parser.feed(0, undefined, 'Redis 持久化"}')) {
      if (ev.type === 'delta') events.push(`0:${ev.tool}:${ev.path}=${ev.value}`);
      if (ev.type === 'complete') events.push(`0:complete:${ev.tool}`);
    }
    expect(events).toEqual(['0:ask_new_question:question=讲讲Redis 持久化', '0:complete:ask_new_question']);
  });

  it('名称未知前到达的参数分片先暂存,名称到齐后一并解析', () => {
    const parser = new MultiToolStreamParser({ emit_json: ['text'] });
    const out: string[] = [];
    for (const ev of parser.feed(0, undefined, '{"text":"hello"}')) out.push(ev.type); // 名称未知:暂存,无输出
    expect(out).toEqual([]);
    for (const ev of parser.feed(0, 'emit_json', '')) {
      if (ev.type === 'delta') out.push(`delta:${ev.value}`);
      if (ev.type === 'complete') out.push(`complete:${ev.tool}`);
    }
    expect(out).toEqual(['delta:hello', 'complete:emit_json']);
  });

  it('多个工具调用互不干扰,各自 complete 一次', () => {
    const parser = new MultiToolStreamParser({ ask_new_question: ['question'], finish_interview: ['closing_message'] });
    const comp: string[] = [];
    for (const ev of parser.feed(0, 'ask_new_question', '{"question":"Q1","reason":"r"}')) {
      if (ev.type === 'complete') comp.push(`0:${ev.tool}`);
    }
    for (const ev of parser.feed(1, 'finish_interview', '{"closing_message":"结束","reason":"r"}')) {
      if (ev.type === 'delta') comp.push(`1:${ev.tool}:${ev.path}`);
      if (ev.type === 'complete') comp.push(`1:${ev.tool}`);
    }
    expect(comp).toEqual(['0:ask_new_question', '1:finish_interview:closing_message', '1:finish_interview']);
  });

  it('done 后的多余分片被忽略', () => {
    const parser = new MultiToolStreamParser({});
    for (const ev of parser.feed(0, 't', '{}')) expect(ev.type).toBe('complete');
    expect(parser.feed(0, 't', 'more')).toEqual([]);
  });
});

describe('estimateTokens', () => {
  it('空文本为 0', () => {
    expect(estimateTokens('')).toBe(0);
  });
  it('按 1.8 字符/token 估算', () => {
    expect(estimateTokens('abcdefghij')).toBe(6);
  });
});
