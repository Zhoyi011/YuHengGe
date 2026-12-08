import { supabase } from '../lib/supabase';
import {
  fetchRemoteImageAsBase64,
  ImageUploadScene,
  isDataImageUri,
} from './imageUtils';

export type MigrationTableName =
  | 'users'
  | 'posts'
  | 'series'
  | 'comments'
  | 'short_reviews'
  | 'questions'
  | 'story_bounties'
  | 'booklists'
  | 'notifications'
  | 'bookmarks'
  | 'history'
  | 'messages'
  | 'follows'
  | 'reports';

export interface TableMigrationTarget {
  table: MigrationTableName;
  label: string;
  specHint: string;
  columns: string[];
}

export const MIGRATION_TABLE_TARGETS: TableMigrationTarget[] = [
  {
    table: 'users',
    label: '用户头像 (users.avatar)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['avatar'],
  },
  {
    table: 'posts',
    label: '文章封面 / 作者头像 / 配图与正文内嵌图 (posts)',
    specHint: '封面 ≤1200px · 正文配图 ≤1440px',
    columns: ['cover_image', 'author_avatar', 'images', 'content'],
  },
  {
    table: 'series',
    label: '连载专题封面 (series.cover_image)',
    specHint: '封面 · ≤1200px / 380KB',
    columns: ['cover_image'],
  },
  {
    table: 'comments',
    label: '评论区头像 (comments.avatar)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['avatar'],
  },
  {
    table: 'short_reviews',
    label: '短评头像 (short_reviews.avatar)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['avatar'],
  },
  {
    table: 'questions',
    label: '读者提问头像 (questions.avatar)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['avatar'],
  },
  {
    table: 'story_bounties',
    label: '求文悬赏头像 (story_bounties)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['avatar', 'claims'],
  },
  {
    table: 'booklists',
    label: '书单创建者头像 (booklists.user_avatar)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['user_avatar'],
  },
  {
    table: 'notifications',
    label: '通知发送者头像 (notifications.sender_avatar)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['sender_avatar'],
  },
  {
    table: 'bookmarks',
    label: '书签封面缓存 (bookmarks)',
    specHint: '封面 · ≤1200px / 380KB',
    columns: ['cover_image', 'post_cover'],
  },
  {
    table: 'history',
    label: '阅读历史封面缓存 (history.cover_image)',
    specHint: '封面 · ≤1200px / 380KB',
    columns: ['cover_image'],
  },
  {
    table: 'messages',
    label: '私信收发头像 (messages)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['sender_avatar', 'recipient_avatar'],
  },
  {
    table: 'follows',
    label: '关注关系头像快照 (follows)',
    specHint: '头像 · ≤512px / 180KB',
    columns: ['follower_avatar', 'following_avatar'],
  },
  {
    table: 'reports',
    label: '举报记录头像与截图证据 (reports)',
    specHint: '证据 · ≤1440px / 420KB',
    columns: ['target_user_avatar', 'evidence_urls'],
  },
];

export interface TableScanSummary {
  table: MigrationTableName;
  label: string;
  specHint: string;
  pendingRecords: number;
  pendingImages: number;
  scannedRows: number;
  warning?: string;
}

export interface MigrationScanResult {
  scannedAt: string;
  totalPendingRecords: number;
  totalPendingImages: number;
  tables: TableScanSummary[];
}

export type MigrationLogStatus = 'success' | 'skipped' | 'failed';

export interface MigrationLogEntry {
  id: string;
  timestamp: string;
  table: MigrationTableName;
  column: string;
  recordId: string;
  recordLabel: string;
  scene: ImageUploadScene;
  status: MigrationLogStatus;
  sourceUrl?: string;
  convertedPreview?: string;
  convertedBytes?: number;
  reason?: string;
  reusedFromCache?: boolean;
}

export interface MigrationRunProgress {
  phase: 'idle' | 'scanning' | 'running' | 'completed' | 'stopped';
  mode: 'single' | 'all';
  totalPendingImages: number;
  processedImages: number;
  succeededImages: number;
  skippedImages: number;
  failedImages: number;
  updatedRows: number;
  currentTable?: MigrationTableName;
  currentRecordLabel?: string;
}

interface PendingFieldItem {
  key: string;
  column: string;
  scene: ImageUploadScene;
  sourceUrl: string;
  arrayField?: 'images' | 'evidence_urls';
  arrayIndex?: number;
  claimIndex?: number;
  inlineStart?: number;
  inlineEnd?: number;
}

const CLOUDINARY_HOST_REGEX = /^https?:\/\/res\.cloudinary\.com\//i;
const INLINE_CLOUDINARY_URL_REGEX = /https?:\/\/res\.cloudinary\.com\/[^\s)"'\]<>`]+/gi;

function isCloudinaryUrl(value?: string | null): boolean {
  const trimmed = (value || '').trim();
  return CLOUDINARY_HOST_REGEX.test(trimmed);
}

function resolveFieldScene(table: MigrationTableName, column: string): ImageUploadScene {
  if (
    column === 'avatar' ||
    column === 'author_avatar' ||
    column === 'user_avatar' ||
    column === 'sender_avatar' ||
    column === 'recipient_avatar' ||
    column === 'follower_avatar' ||
    column === 'following_avatar' ||
    column === 'target_user_avatar' ||
    column === 'claims'
  ) {
    return 'avatar';
  }
  if (column === 'cover_image' || column === 'post_cover') {
    return 'cover';
  }
  if (column === 'evidence_urls') {
    return 'report';
  }
  if (table === 'posts' && (column === 'images' || column === 'content')) {
    return 'post';
  }
  return 'general';
}

function getRecordLabel(table: MigrationTableName, row: Record<string, any>): string {
  const id = String(row.id || '');
  switch (table) {
    case 'users':
      return String(row.username || row.email || id);
    case 'posts':
    case 'series':
    case 'booklists':
      return String(row.title || id);
    case 'story_bounties':
      return String(row.title || row.username || id);
    case 'bookmarks':
    case 'history':
      return String(row.post_title || id);
    case 'reports':
      return String(row.target_username || row.post_title || row.reason || id);
    default:
      return String(row.username || row.sender_name || row.follower_name || id);
  }
}

function getRowSelectColumns(table: MigrationTableName): string {
  switch (table) {
    case 'users':
      return 'id, username, email, avatar';
    case 'posts':
      return 'id, title, cover_image, author_avatar, images, content';
    case 'series':
      return 'id, title, cover_image';
    case 'comments':
      return 'id, username, avatar';
    case 'short_reviews':
      return 'id, username, avatar';
    case 'questions':
      return 'id, username, avatar';
    case 'story_bounties':
      return 'id, title, username, avatar, claims';
    case 'booklists':
      return 'id, title, user_avatar';
    case 'notifications':
      return 'id, sender_name, sender_avatar';
    case 'bookmarks':
      return 'id, post_title, cover_image, post_cover';
    case 'history':
      return 'id, post_title, cover_image';
    case 'messages':
      return 'id, sender_name, sender_avatar, recipient_avatar';
    case 'follows':
      return 'id, follower_name, follower_avatar, following_avatar';
    case 'reports':
      return 'id, target_username, post_title, reason, target_user_avatar, evidence_urls';
  }
}

function buildPostgrestCloudinaryOrFilter(table: MigrationTableName): string | null {
  switch (table) {
    case 'users':
      return 'avatar.ilike.%res.cloudinary.com%';
    case 'series':
    case 'history':
      return 'cover_image.ilike.%res.cloudinary.com%';
    case 'comments':
    case 'short_reviews':
    case 'questions':
      return 'avatar.ilike.%res.cloudinary.com%';
    case 'booklists':
      return 'user_avatar.ilike.%res.cloudinary.com%';
    case 'notifications':
      return 'sender_avatar.ilike.%res.cloudinary.com%';
    case 'bookmarks':
      return 'cover_image.ilike.%res.cloudinary.com%,post_cover.ilike.%res.cloudinary.com%';
    case 'messages':
      return 'sender_avatar.ilike.%res.cloudinary.com%,recipient_avatar.ilike.%res.cloudinary.com%';
    case 'follows':
      return 'follower_avatar.ilike.%res.cloudinary.com%,following_avatar.ilike.%res.cloudinary.com%';
    // posts (text[] images + content), story_bounties (jsonb claims), reports (text[] evidence_urls) scan via keyset pagination directly
    default:
      return null;
  }
}

function extractPendingItemsFromRow(
  table: MigrationTableName,
  row: Record<string, any>
): PendingFieldItem[] {
  const items: PendingFieldItem[] = [];
  const target = MIGRATION_TABLE_TARGETS.find((t) => t.table === table);
  if (!target) return items;

  for (const col of target.columns) {
    const val = row[col];

    if ((col === 'images' || col === 'evidence_urls') && Array.isArray(val)) {
      val.forEach((entry, idx) => {
        if (typeof entry === 'string' && isCloudinaryUrl(entry)) {
          items.push({
            key: `${col}[${idx}]`,
            column: col,
            scene: resolveFieldScene(table, col),
            sourceUrl: entry.trim(),
            arrayField: col,
            arrayIndex: idx,
          });
        }
      });
      continue;
    }

    if (col === 'claims' && Array.isArray(val)) {
      val.forEach((claim, idx) => {
        const claimAvatar =
          claim && typeof claim === 'object' ? (claim as Record<string, any>).avatar : undefined;
        if (typeof claimAvatar === 'string' && isCloudinaryUrl(claimAvatar)) {
          items.push({
            key: `claims[${idx}].avatar`,
            column: 'claims',
            scene: resolveFieldScene(table, 'claims'),
            sourceUrl: claimAvatar.trim(),
            claimIndex: idx,
          });
        }
      });
      continue;
    }

    if (col === 'content' && typeof val === 'string' && val.includes('res.cloudinary.com')) {
      const regex = new RegExp(INLINE_CLOUDINARY_URL_REGEX.source, 'gi');
      let match: RegExpExecArray | null;
      let matchIndex = 0;
      while ((match = regex.exec(val)) !== null) {
        items.push({
          key: `content#${matchIndex}`,
          column: 'content',
          scene: resolveFieldScene(table, 'content'),
          sourceUrl: match[0],
          inlineStart: match.index,
          inlineEnd: match.index + match[0].length,
        });
        matchIndex += 1;
      }
      continue;
    }

    if (typeof val === 'string' && isCloudinaryUrl(val)) {
      items.push({
        key: col,
        column: col,
        scene: resolveFieldScene(table, col),
        sourceUrl: val.trim(),
      });
    }
  }

  return items;
}

function classifyErrorStatus(message: string): 'skipped' | 'failed' {
  const lower = message.toLowerCase();
  if (
    lower.includes('http 404') ||
    lower.includes('http 410') ||
    lower.includes('格式无效') ||
    lower.includes('内容为空') ||
    lower.includes('不支持') ||
    lower.includes('已跳过') ||
    lower.includes('empty_image') ||
    lower.includes('decode')
  ) {
    return 'skipped';
  }
  return 'failed';
}

function formatSupabaseErrorMessage(err: unknown): string {
  const anyErr = err as { code?: string; message?: string; details?: string; hint?: string };
  const raw = String(anyErr?.message || err || '未知错误');
  if (anyErr?.code === '42501' || /row-level security|permission denied/i.test(raw)) {
    return `RLS 权限受限（${raw}）`;
  }
  return raw;
}

async function fetchTableKeysetPage(
  table: MigrationTableName,
  cursorId: string,
  pageSize: number
): Promise<Record<string, any>[]> {
  const selectCols = getRowSelectColumns(table);
  const orFilter = buildPostgrestCloudinaryOrFilter(table);

  let currentLimit = pageSize;
  while (currentLimit >= 1) {
    let query = supabase
      .from(table)
      .select(selectCols)
      .order('id', { ascending: true })
      .limit(currentLimit);

    if (cursorId) {
      query = query.gt('id', cursorId);
    }
    if (orFilter) {
      query = query.or(orFilter);
    }

    const { data, error } = await query;
    if (!error) {
      return (data || []) as Record<string, any>[];
    }

    const msg = String(error.message || '').toLowerCase();
    const isPayloadOrTimeout =
      msg.includes('timeout') ||
      msg.includes('statement timeout') ||
      msg.includes('payload') ||
      msg.includes('too large');

    if (isPayloadOrTimeout && currentLimit > 1) {
      currentLimit = Math.max(1, Math.floor(currentLimit / 2));
      continue;
    }

    throw error;
  }

  return [];
}

function getDefaultPageSize(table: MigrationTableName): number {
  return table === 'posts' ? 5 : 20;
}

export async function scanPendingBase64Records(options?: {
  tables?: MigrationTableName[];
  signal?: AbortSignal;
  onTableScanned?: (summary: TableScanSummary) => void;
}): Promise<MigrationScanResult> {
  const selectedTables =
    options?.tables && options.tables.length > 0
      ? MIGRATION_TABLE_TARGETS.filter((t) => options.tables!.includes(t.table))
      : MIGRATION_TABLE_TARGETS;

  const summaries: TableScanSummary[] = [];

  for (const target of selectedTables) {
    if (options?.signal?.aborted) break;

    let cursorId = '';
    let pendingRecords = 0;
    let pendingImages = 0;
    let scannedRows = 0;
    let warning: string | undefined;

    try {
      const pageSize = getDefaultPageSize(target.table);
      while (!options?.signal?.aborted) {
        const rows = await fetchTableKeysetPage(target.table, cursorId, pageSize);
        if (rows.length === 0) break;

        scannedRows += rows.length;
        for (const row of rows) {
          const items = extractPendingItemsFromRow(target.table, row);
          if (items.length > 0) {
            pendingRecords += 1;
            pendingImages += items.length;
          }
        }

        const lastId = String(rows[rows.length - 1].id || '');
        if (!lastId || lastId === cursorId) break;
        cursorId = lastId;

        if (rows.length < pageSize) break;
      }
    } catch (err) {
      warning = formatSupabaseErrorMessage(err);
    }

    const summary: TableScanSummary = {
      table: target.table,
      label: target.label,
      specHint: target.specHint,
      pendingRecords,
      pendingImages,
      scannedRows,
      warning,
    };
    summaries.push(summary);
    options?.onTableScanned?.(summary);
  }

  return {
    scannedAt: new Date().toISOString(),
    totalPendingRecords: summaries.reduce((acc, s) => acc + s.pendingRecords, 0),
    totalPendingImages: summaries.reduce((acc, s) => acc + s.pendingImages, 0),
    tables: summaries,
  };
}

export interface RunBase64MigrationOptions {
  mode: 'single' | 'all';
  tables?: MigrationTableName[];
  initialTotalPendingImages?: number;
  signal?: AbortSignal;
  onProgress?: (progress: MigrationRunProgress) => void;
  onLog?: (entry: MigrationLogEntry) => void;
}

export async function runBase64Migration(
  options: RunBase64MigrationOptions
): Promise<{
  progress: MigrationRunProgress;
  logs: MigrationLogEntry[];
}> {
  const selectedTables =
    options.tables && options.tables.length > 0
      ? MIGRATION_TABLE_TARGETS.filter((t) => options.tables!.includes(t.table))
      : MIGRATION_TABLE_TARGETS;

  const progress: MigrationRunProgress = {
    phase: 'running',
    mode: options.mode,
    totalPendingImages: options.initialTotalPendingImages ?? 0,
    processedImages: 0,
    succeededImages: 0,
    skippedImages: 0,
    failedImages: 0,
    updatedRows: 0,
  };

  const logs: MigrationLogEntry[] = [];
  // Reuse identical converted Base64 payloads within the same scene budget during this run
  const convertedCache = new Map<string, { dataUrl: string; bytes: number }>();
  let singleRunCompletedRecord = false;

  const emitProgress = () => {
    options.onProgress?.({ ...progress });
  };

  const pushLog = (entry: MigrationLogEntry) => {
    logs.push(entry);
    options.onLog?.(entry);
  };

  emitProgress();

  for (const target of selectedTables) {
    if (options.signal?.aborted) break;
    if (options.mode === 'single' && singleRunCompletedRecord) break;

    progress.currentTable = target.table;
    emitProgress();

    let cursorId = '';
    const pageSize = getDefaultPageSize(target.table);

    try {
      while (!options.signal?.aborted) {
        if (options.mode === 'single' && singleRunCompletedRecord) break;

        const rows = await fetchTableKeysetPage(target.table, cursorId, pageSize);
        if (rows.length === 0) break;

        for (const row of rows) {
          if (options.signal?.aborted) break;
          if (options.mode === 'single' && singleRunCompletedRecord) break;

          const rowId = String(row.id || '');
          const items = extractPendingItemsFromRow(target.table, row);
          if (items.length === 0) continue;

          const recordLabel = getRecordLabel(target.table, row);
          progress.currentRecordLabel = recordLabel;
          if (progress.totalPendingImages < progress.processedImages + items.length) {
            progress.totalPendingImages = progress.processedImages + items.length;
          }
          emitProgress();

          const rowPatch: Record<string, any> = {};
          const nextImages = Array.isArray(row.images) ? [...row.images] : null;
          const nextEvidenceUrls = Array.isArray(row.evidence_urls) ? [...row.evidence_urls] : null;
          const nextClaims = Array.isArray(row.claims)
            ? row.claims.map((c: any) => (c && typeof c === 'object' ? { ...c } : c))
            : null;
          const inlineReplacements: { start: number; end: number; dataUrl: string }[] = [];
          const pendingRowLogs: MigrationLogEntry[] = [];
          let rowHasSuccess = false;

          for (const item of items) {
            if (options.signal?.aborted) break;

            const cacheKey = `${item.scene}::${item.sourceUrl}`;

            try {
              let converted = convertedCache.get(cacheKey);
              let reusedFromCache = false;

              if (converted) {
                reusedFromCache = true;
              } else {
                const safeSlug = rowId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 28) || 'item';
                const safeCol = item.key.replace(/[^A-Za-z0-9_-]/g, '_');
                const res = await fetchRemoteImageAsBase64(item.sourceUrl, {
                  scene: item.scene,
                  filename: `b64_${target.table}_${safeSlug}_${safeCol}`,
                });
                converted = { dataUrl: res.dataUrl, bytes: res.bytes };
                convertedCache.set(cacheKey, converted);
              }

              // Double guard: only write valid Base64 Data URIs without res.cloudinary.com
              if (
                !converted.dataUrl ||
                !isDataImageUri(converted.dataUrl) ||
                converted.dataUrl.includes('res.cloudinary.com')
              ) {
                throw new Error('转换结果非有效 Base64 Data URI，已阻止回写');
              }

              if (item.arrayField === 'images' && item.arrayIndex !== undefined && nextImages) {
                nextImages[item.arrayIndex] = converted.dataUrl;
                rowPatch.images = nextImages;
              } else if (
                item.arrayField === 'evidence_urls' &&
                item.arrayIndex !== undefined &&
                nextEvidenceUrls
              ) {
                nextEvidenceUrls[item.arrayIndex] = converted.dataUrl;
                rowPatch.evidence_urls = nextEvidenceUrls;
              } else if (item.claimIndex !== undefined && nextClaims) {
                if (nextClaims[item.claimIndex] && typeof nextClaims[item.claimIndex] === 'object') {
                  nextClaims[item.claimIndex].avatar = converted.dataUrl;
                  rowPatch.claims = nextClaims;
                }
              } else if (item.inlineStart !== undefined && item.inlineEnd !== undefined) {
                inlineReplacements.push({
                  start: item.inlineStart,
                  end: item.inlineEnd,
                  dataUrl: converted.dataUrl,
                });
              } else {
                rowPatch[item.column] = converted.dataUrl;
              }

              const kb = Math.max(1, Math.round(converted.bytes / 1024));
              const mimePrefix = converted.dataUrl.slice(0, 38);

              rowHasSuccess = true;
              pendingRowLogs.push({
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                timestamp: new Date().toISOString(),
                table: target.table,
                column: item.key,
                recordId: rowId,
                recordLabel,
                scene: item.scene,
                status: 'success',
                sourceUrl: item.sourceUrl,
                convertedPreview: `${mimePrefix}... (${kb} KB)`,
                convertedBytes: converted.bytes,
                reusedFromCache,
              });
            } catch (err) {
              const reason = err instanceof Error ? err.message : String(err);
              const errStatus = classifyErrorStatus(reason);

              progress.processedImages += 1;
              if (errStatus === 'skipped') {
                progress.skippedImages += 1;
              } else {
                progress.failedImages += 1;
              }

              pushLog({
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                timestamp: new Date().toISOString(),
                table: target.table,
                column: item.key,
                recordId: rowId,
                recordLabel,
                scene: item.scene,
                status: errStatus,
                sourceUrl: item.sourceUrl,
                reason,
              });
              emitProgress();
            }
          }

          if (inlineReplacements.length > 0 && typeof row.content === 'string') {
            // Apply from back to front so string indices remain exact
            const sorted = [...inlineReplacements].sort((a, b) => b.start - a.start);
            let nextContent = row.content;
            for (const rep of sorted) {
              nextContent =
                nextContent.slice(0, rep.start) + rep.dataUrl + nextContent.slice(rep.end);
            }
            rowPatch.content = nextContent;
          }

          if (rowHasSuccess && Object.keys(rowPatch).length > 0) {
            try {
              const { data: updatedRow, error: updateError } = await supabase
                .from(target.table)
                .update(rowPatch)
                .eq('id', rowId)
                .select('id')
                .maybeSingle();

              if (updateError) {
                throw updateError;
              }
              if (!updatedRow) {
                throw new Error('数据库未确认回写（受 RLS 策略限制或记录不存在）');
              }

              progress.updatedRows += 1;
              for (const logEntry of pendingRowLogs) {
                progress.processedImages += 1;
                progress.succeededImages += 1;
                pushLog(logEntry);
              }
              emitProgress();

              if (options.mode === 'single') {
                singleRunCompletedRecord = true;
              }
            } catch (dbErr) {
              const dbReason = formatSupabaseErrorMessage(dbErr);
              for (const logEntry of pendingRowLogs) {
                progress.processedImages += 1;
                progress.failedImages += 1;
                pushLog({
                  ...logEntry,
                  status: 'failed',
                  reason: `Base64 转换成功，但数据库回写失败：${dbReason}`,
                });
              }
              emitProgress();

              if (options.mode === 'single') {
                singleRunCompletedRecord = true;
              }
            }
          } else if (options.mode === 'single' && items.length > 0) {
            singleRunCompletedRecord = true;
          }
        }

        const lastId = String(rows[rows.length - 1].id || '');
        if (!lastId || lastId === cursorId) break;
        cursorId = lastId;

        if (rows.length < pageSize) break;
      }
    } catch (tableErr) {
      const reason = formatSupabaseErrorMessage(tableErr);
      pushLog({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        table: target.table,
        column: '*',
        recordId: '-',
        recordLabel: target.label,
        scene: 'general',
        status: 'failed',
        reason: `扫描或分页读取表 ${target.table} 失败：${reason}`,
      });
      emitProgress();
    }
  }

  progress.phase = options.signal?.aborted ? 'stopped' : 'completed';
  progress.currentTable = undefined;
  progress.currentRecordLabel = undefined;
  emitProgress();

  return { progress, logs };
}
