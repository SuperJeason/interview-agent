import { describe, expect, it } from 'vitest';
import { JsonIncrementalParser, estimateTokens } from '../src/streaming.js';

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

describe('estimateTokens', () => {
  it('空文本为 0', () => {
    expect(estimateTokens('')).toBe(0);
  });
  it('按 1.8 字符/token 估算', () => {
    expect(estimateTokens('abcdefghij')).toBe(6);
  });
});
