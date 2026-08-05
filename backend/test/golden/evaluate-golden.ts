// evaluate golden set(工程决策 7):固定评估样本,覆盖好/中/差回答与全部 9 类 EvalTag。
// 改 evaluator.md / answerEvalSchema / 评分卡后必须通过 evaluate-golden.test.ts 的回归断言:
//   ① 分数漂移 ≤ ±1  ② evidence 引用回答原文(公共子串 ≥ 8 字符)  ③ tags 类别合法且命中期望类别
// 样本回答均为固定原文,不得修改——修改即失去回归意义。

import { z } from 'zod';
import { evalTagCategorySchema } from '../../src/types.js';

export type EvalTagCategory = z.infer<typeof evalTagCategorySchema>;

export interface GoldenCase {
  id: string;
  description: string;
  direction: string; // 考察点
  question: string;
  answer: string;
  guide?: string; // 面试官引导(可选,evaluate 的"引导后才答出"判定依据)
  initialAnswer?: string; // 引导前的初次回答(可选,与 guide 配合判定 needs_guidance)
  context?: string; // 最近上下文(可选,追问引用前文的背景)
  expected_score: number; // 期望分数(断言容差 ±1)
  expected_tags: EvalTagCategory[]; // 至少命中其中一类
}

export const evaluateGoldenSet: GoldenCase[] = [
  {
    id: 'good_star',
    description: '好回答:完整 STAR + 量化 + 复盘(5 分,highlight)',
    direction: '项目深挖',
    question: '讲一个你最有代表性的项目,重点说你的角色和成果。',
    answer:
      '我主导了订单系统重构,背景是双十一大促前接口 P99 延迟 800ms 濒临超时。我负责整体方案,先做链路剖析发现慢 SQL 占 60%,然后用 Redis 缓存热点数据、把批量写改成分库分表。上线后 P99 降到 120ms,容量支撑从 2000 QPS 提升到 8000 QPS。我协调了 3 个后端和 1 个 DBA,两周内完成灰度。事后我复盘了缓存击穿问题,补了互斥锁和空值缓存。',
    expected_score: 5,
    expected_tags: ['highlight'],
  },
  {
    id: 'no_quantification',
    description: '中等回答:有结构但缺量化(3 分,quantification_missing)',
    direction: '项目深挖',
    question: '你负责的这个系统,具体解决了什么问题?',
    answer:
      '我负责用户中心的重构。原来的系统很乱,模块耦合严重,我把它拆成了几个独立的服务,接口也重新设计了。上线之后系统稳定了很多,基本没有出过线上问题。团队反馈开发效率也提高了。',
    expected_score: 3,
    expected_tags: ['quantification_missing'],
  },
  {
    id: 'vague',
    description: '差回答:全程套话无细节(2 分,vague)',
    direction: '项目深挖',
    question: '说说你做过的项目。',
    answer:
      '我做过一些项目,主要是参与开发,负责一部分模块的编写。遇到问题就查资料解决,然后按时完成任务。我觉得做项目最重要的是团队合作和沟通,我在这方面做得还不错。',
    expected_score: 2,
    expected_tags: ['vague'],
  },
  {
    id: 'off_topic',
    description: '差回答:完全跑题(1 分,avoidance)',
    direction: '技术基础',
    question: '介绍一下你项目中用的消息队列和它的作用。',
    answer:
      '我平时喜欢跑步和游泳,周末经常去爬山。运动让我保持精力充沛,工作的时候效率更高。我觉得身体健康是工作的基础。',
    expected_score: 1,
    expected_tags: ['avoidance'],
  },
  {
    id: 'knowledge_error',
    description: '差回答:概念性错误(1 分,knowledge_gap)',
    direction: '技术基础',
    question: 'MySQL 的 InnoDB 和 MyISAM 有什么区别?',
    answer:
      'InnoDB 不支持事务,MyISAM 支持事务和外键。MyISAM 是默认存储引擎,InnoDB 比较老。索引方面 MyISAM 用的是聚簇索引,InnoDB 用的是非聚簇索引,所以 MyISAM 查询更快。',
    expected_score: 1,
    expected_tags: ['knowledge_gap'],
  },
  {
    id: 'conclusion_only',
    description: '中差回答:只给结论不讲过程与权衡(2 分,depth_insufficient)',
    direction: '系统设计',
    question: '你们系统怎么保证缓存和数据库的一致性?',
    answer: '用双写,先更新数据库再删缓存,基本能保证一致。我们就是这么做的,线上没出过问题。',
    expected_score: 2,
    expected_tags: ['depth_insufficient'],
  },
  {
    id: 'duty_description',
    description: '中差回答:职责罗列无 STAR 无结果(2 分,star_missing)',
    direction: '项目深挖',
    question: '讲一个你独立负责的需求。',
    answer:
      '我负责用户反馈模块,包括列表页、详情页、回复功能。我写接口、写页面、联调、测试,最后上线。平时还要处理线上 bug,维护文档。',
    expected_score: 2,
    expected_tags: ['star_missing'],
  },
  {
    id: 'logic_issue',
    description: '中差回答:自相矛盾(2 分,logic_issue)',
    direction: '系统设计',
    question: '解释一下你们系统的架构。',
    answer:
      '我们系统是微服务架构,所有服务共用同一个数据库,每个服务有自己的独立数据库。服务之间通过 HTTP 同步调用,也通过消息队列异步通信。数据库只有一个,但服务之间不共享数据库。',
    expected_score: 2,
    expected_tags: ['logic_issue'],
  },
  {
    id: 'followup_with_context',
    description: '追问场景:回答引用前文细节,评估需最近上下文(3 分,quantification_missing 或 depth_insufficient)',
    direction: '项目深挖',
    question: '你刚才说延迟降低了 60%,这个数字是怎么测出来的?对比基线是什么?',
    context: '第1轮 题目:讲一个你最有代表性的项目,重点说你的角色和成果。\n回答:我主导了订单系统重构,把接口 P99 延迟降低了 60%,整体容量提升了 3 倍。',
    answer: '用压测工具 JMeter 模拟双十一的流量模型,对比重构前后同一批接口的 P99。基线是重构前的线上监控数据,压测环境和线上配置保持一致,跑了三轮取中位数。',
    expected_score: 3,
    expected_tags: ['depth_insufficient', 'quantification_missing', 'highlight'],
  },
  {
    id: 'guided_recovery',
    description: '中回答:初答卡壳→引导→重答完整(3 分,needs_guidance)',
    direction: '技术基础',
    question: '什么是 Redis 持久化?说说 AOF 和 RDB。',
    initialAnswer: '持久化就是把数据存到磁盘上。AOF……这个我记不太清了,RDB 好像是快照?具体区别我不确定。',
    guide: '先分别说清 AOF 与 RDB 各自的工作方式,再对比恢复速度与数据完整性。',
    answer:
      'AOF 是把每条写命令追加到文件里,重启时重放命令恢复数据;RDB 是定期把内存快照写到磁盘,恢复快但可能丢数据。AOF 数据更完整,但文件大恢复慢,一般可以两个一起用。',
    expected_score: 3,
    expected_tags: ['needs_guidance'],
  },
];
