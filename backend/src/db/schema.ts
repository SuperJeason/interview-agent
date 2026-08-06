import {
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

// pgvector 列(512 维,bge-small-zh-v1.5)
export const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector(512)';
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    return JSON.parse(value);
  },
});

// ---- 用户(4.6) ----
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 64 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex('idx_users_username').on(t.username)]);

// ---- 长期记忆(4.7) ----
export const userProfiles = pgTable('user_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  profileJson: jsonb('profile_json').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex('idx_profiles_user').on(t.userId)]);

// 画像重置快照(4.7 软重置,每用户保留最近 3 份)
export const profileArchives = pgTable('profile_archives', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  snapshot: jsonb('snapshot').notNull(),
  resetAt: timestamp('reset_at', { withTimezone: true }).defaultNow().notNull(),
});

// 命名存档点(4.7)
export const memorySnapshots = pgTable('memory_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 64 }).notNull(),
  snapshotJson: jsonb('snapshot_json').notNull(),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ---- 简历(4.2 版本化:v1.4 加 userId/version/prevId) ----
export const resumes = pgTable('resumes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  filename: varchar('filename', { length: 255 }).notNull(),
  rawText: text('raw_text').notNull(),
  structuredJson: jsonb('structured_json'),
  jd: text('jd'),
  reviewJson: jsonb('review_json'),
  version: integer('version').notNull().default(1),
  prevId: uuid('prev_id').references((): any => resumes.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('idx_resumes_user').on(t.userId),
  index('idx_resumes_prev').on(t.prevId),
]);

// ---- 面试会话(4.3 树形:parentId/rootId/branchPointRound/name) ----
export const interviews = pgTable('interviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  resumeId: uuid('resume_id').references((): any => resumes.id, { onDelete: 'set null' }),
  configJson: jsonb('config_json').notNull(),
  stateJson: jsonb('state_json').notNull(),
  status: varchar('status', { length: 32 }).notNull().default('in_progress'),
  version: integer('version').notNull().default(1), // 乐观锁(防重复提交 answer)
  parentId: uuid('parent_id').references((): any => interviews.id, { onDelete: 'cascade' }),
  rootId: uuid('root_id'),
  branchPointRound: integer('branch_point_round'),
  name: varchar('name', { length: 128 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  // 异步复盘(4.5 队列化):none → queued → running → done / failed(重试耗尽)
  debriefStatus: varchar('debrief_status', { length: 16 }).notNull().default('none'),
  debriefError: text('debrief_error'),
  debriefStartedAt: timestamp('debrief_started_at', { withTimezone: true }),
  debriefFinishedAt: timestamp('debrief_finished_at', { withTimezone: true }),
}, (t) => [index('idx_interviews_status').on(t.status)]);

// ---- 回溯点(4.3) ----
export const checkpoints = pgTable('checkpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  interviewId: uuid('interview_id').notNull().references(() => interviews.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 64 }).notNull(),
  roundIndex: integer('round_index').notNull(),
  stateSnapshotJson: jsonb('state_snapshot_json').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ---- 复盘报告(4.5) ----
export const reports = pgTable('reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  interviewId: uuid('interview_id').notNull().references(() => interviews.id, { onDelete: 'cascade' }),
  reportJson: jsonb('report_json').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ---- 知识库(4.4,v1.4 加 userId) ----
export const knowledgeDocs = pgTable('knowledge_docs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 255 }).notNull(),
  sourceType: varchar('source_type', { length: 32 }).notNull(), // company/jd/tech/notes
  rawText: text('raw_text').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index('idx_docs_user').on(t.userId)]);

export const knowledgeChunks = pgTable('knowledge_chunks', {
  id: uuid('id').primaryKey().defaultRandom(),
  docId: uuid('doc_id').notNull().references(() => knowledgeDocs.id, { onDelete: 'cascade' }),
  chunkIndex: integer('chunk_index').notNull(),
  text: text('text').notNull(),
  metadataJson: jsonb('metadata_json').notNull(), // { docName, chunkIndex }
  embedding: vector('embedding'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index('idx_chunks_doc').on(t.docId)]);

export type UserRow = typeof users.$inferSelect;
export type ResumeRow = typeof resumes.$inferSelect;
export type InterviewRow = typeof interviews.$inferSelect;
export type KnowledgeDocRow = typeof knowledgeDocs.$inferSelect;
export type KnowledgeChunkRow = typeof knowledgeChunks.$inferSelect;
