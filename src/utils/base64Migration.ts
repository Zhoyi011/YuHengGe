import { supabase } from '../lib/supabase';
import {
  dataUrlToFile,
  getCloudinaryConfig,
  isDataImageUri,
  uploadImageToCloudinary,
} from './cloudinary';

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
  | 'follows';

export interface TableMigrationTarget {
  table: MigrationTableName;
  label: string;
  folderHint: string;
  columns: string[];
}

export const MIGRATION_TABLE_TARGETS: TableMigrationTarget[] = [
  {
    table: 'users',
    label: '用户头像 (users.avatar)',
    folderHint: 'yuhengge/avatars',
    columns: ['avatar'],
  },
  {
    table: 'posts',
    label: '文章封面 / 作者头像 / 配图与正文内嵌图 (posts)',
    folderHint: 'yuhengge/covers · yuhengge/avatars · yuhengge/posts',
    columns: ['cover_image', 'author_avatar', 'images', 'content'],
  },
  {
    table: 'series',
    label: '连载专题封面 (series.cover_image)',
    folderHint: 'yuhengge/covers',
    columns: ['cover_image'],
  },
  {
    table: 'comments',
    label: '评论区头像 (comments.avatar)',
    folderHint: 'yuhengge/avatars',
    columns: ['avatar'],
  },
  {
    table: 'short_reviews',
    label: '短评头像 (short_reviews.avatar)',
    folderHint: 'yuhengge/avatars',
    columns: ['avatar'],
  },
  {
    table: 'questions',
    label: '读者提问头像 (questions.avatar)',
    folderHint: 'yuhengge/avatars',
    columns: ['avatar'],
  },
  {
    table: 'story_bounties',
    label: '求文悬赏头像 (story_bounties)',
    folderHint: 'yuhengge/avatars',
    columns: ['avatar', 'claims'],
  },
  {
    table: 'booklists',
    label: '书单创建者头像 (booklists.user_avatar)',
    folderHint: 'yuhengge/avatars',
    columns: ['user_avatar'],
  },
  {
    table: 'notifications',
    label: '通知发送者头像 (notifications.sender_avatar)',
    folderHint: 'yuhengge/avatars',
    columns: ['sender_avatar'],
  },
  {
    table: 'bookmarks',
    label: '书签封面缓存 (bookmarks)',
    folderHint: 'yuhengge/covers',
    columns: ['cover_image', 'post_cover'],
  },
  {
    table: 'history',
    label: '阅读历史封面缓存 (history.cover_image)',
    folderHint: 'yuhengge/covers',
    columns: ['cover_image'],
  },
  {
    table: 'messages',
    label: '私信收发头像 (messages)',
    folderHint: 'yuhengge/avatars',
    columns: ['sender_avatar', 'recipient_avatar'],
  },
  {
    table: 'follows',
    label: '关注关系头像快照 (follows)',
    folderHint: 'yuhengge/avatars',
    columns: ['follower_avatar', 'following_avatar'],
  },
];

export interface TableScanSummary {
  table: MigrationTableName;
  label: string;
  folderHint: string;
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
  folder: string;
  status: MigrationLogStatus;
  secureUrl?: string;
  originalPreview?: string;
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
  folder: string;
  dataUrl: string;
  arrayIndex?: number;
  claimIndex?: number;
  inlineStart?: number;
  inlineEnd?: number;
}

const INLINE_DATA_IMAGE_REGEX = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;

function buildFieldFolder(table: MigrationTableName, column: string): string {
  if (
    column === 'avatar' ||
    column === 'author_avatar' ||
    column === 'user_avatar' ||
    column === 'sender_avatar' ||
    column === 'recipient_avatar' ||
    column === 'follower_avatar' ||
    column === 'following_avatar' ||
    column === 'claims'
  ) {
    return 'yuhengge/avatars';
  }
  if (column === 'cover_image' || column === 'post_cover') {
    return 'yuhengge/covers';
  }
  if (table === 'posts' && (column === 'images' || column === 'content')) {
    return 'yuhengge/posts';
  }
  return 'yuhengge/general';
}

function getRecordLabel(table: MigrationTableName, row: Record<string, any>): string {
  const id = String(row.id || '');
  switch (table) {
    case 'users':
      return String(row.username || row.email || id);
    case 'posts':
      return String(row.title || id);
    case 'series':
      return String(row.title || id);
    case 'booklists':
      return String(row.title || id);
    case 'story_bounties':
      return String(row.title || row.username || id);
    case 'bookmarks':
    case 'history':
      return String(row.post_title || id);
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
  }
}

function buildPostgrestDataImageOrFilter(table: MigrationTableName): string | null {
  switch (table) {
    case 'users':
      return 'avatar.ilike.%data:image/%';
    case 'series':
    case 'history':
      return 'cover_image.ilike.%data:image/%';
    case 'comments':
    case 'short_reviews':
    case 'questions':
      return 'avatar.ilike.%data:image/%';
    case 'booklists':
      return 'user_avatar.ilike.%data:image/%';
    case 'notifications':
      return 'sender_avatar.ilike.%data:image/%';
    case 'bookmarks':
      return 'cover_image.ilike.%data:image/%,post_cover.ilike.%data:image/%';
    case 'messages':
      return 'sender_avatar.ilike.%data:image/%,recipient_avatar.ilike.%data:image/%';
    case 'follows':
      return 'follower_avatar.ilike.%data:image/%,following_avatar.ilike.%data:image/%';
    // posts (text[] images) & story_bounties (jsonb claims) are scanned via keyset pagination directly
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

    if (col === 'images' && Array.isArray(val)) {
      val.forEach((entry, idx) => {
        if (typeof entry === 'string' && isDataImageUri(entry)) {
          items.push({
            key: `${col}[${idx}]`,
            column: col,
            folder: buildFieldFolder(table, col),
            dataUrl: entry.trim(),
            arrayIndex: idx,
          });
        }
      });
      continue;
    }

    if (col === 'claims' && Array.isArray(val)) {
      val.forEach((claim, idx) => {
        const claimAvatar = claim && typeof claim === 'object' ? (claim as Record<string, any>).avatar : undefined;
        if (typeof claimAvatar === 'string' && isDataImageUri(claimAvatar)) {
          items.push({
            key: `claims[${idx}].avatar`,
            column: 'claims',
            folder: buildFieldFolder(table, 'claims'),
            dataUrl: claimAvatar.trim(),
            claimIndex: idx,
          });
        }
      });
      continue;
    }

    if (col === 'content' && typeof val === 'string' && val.includes('data:image/')) {
      const regex = new RegExp(INLINE_DATA_IMAGE_REGEX.source, 'gi');
      let match: RegExpExecArray | null;
      let matchIndex = 0;
      while ((match = regex.exec(val)) !== null) {
        items.push({
          key: `content#${matchIndex}`,
          column: 'content',
          folder: buildFieldFolder(table, 'content'),
          dataUrl: match[0],
          inlineStart: match.index,
          inlineEnd: match.index + match[0].length,
        });
        matchIndex += 1;
      }
      continue;
    }

    if (typeof val === 'string' && isDataImageUri(val)) {
      items.push({
        key: col,
        column: col,
        folder: buildFieldFolder(table, col),
        dataUrl: val.trim(),
      });
    }
  }

  return items;
}

function classifyErrorStatus(message: string): 'skipped' | 'failed' {
  const lower = message.toLowerCase();
  if (
    lower.includes('base64') ||
    lower.includes('atob') ||
    lower.includes('格式无效') ||
    lower.includes('内容为空') ||
    lower.includes('字节长度为 0') ||
    lower.includes('已跳过') ||
    lower.includes('invalid image') ||
    lower.includes('unsupported image') ||
    lower.includes('corrupt') ||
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
  const orFilter = buildPostgrestDataImageOrFilter(table);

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
      folderHint: target.folderHint,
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
  const { cloudName, uploadPreset } = getCloudinaryConfig();
  if (!cloudName || !uploadPreset) {
    throw new Error('Cloudinary 配置缺失（需 Cloud Name 与 Unsigned Upload Preset）');
  }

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
  // Reuse identical Base64 uploads within the same folder during this run
  const uploadedCache = new Map<string, string>();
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
          const nextClaims = Array.isArray(row.claims)
            ? row.claims.map((c: any) => (c && typeof c === 'object' ? { ...c } : c))
            : null;
          const inlineReplacements: { start: number; end: number; url: string }[] = [];
          const pendingRowLogs: MigrationLogEntry[] = [];
          let rowHasSuccess = false;

          for (const item of items) {
            if (options.signal?.aborted) break;

            const cacheKey = `${item.folder}::${item.dataUrl}`;
            const previewSlice = `${item.dataUrl.slice(0, 48)}... (${Math.round(item.dataUrl.length / 1024)} KB)`;

            try {
              let secureUrl = uploadedCache.get(cacheKey);
              let reusedFromCache = false;

              if (secureUrl) {
                reusedFromCache = true;
              } else {
                const safeSlug = rowId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32) || 'item';
                const safeCol = item.key.replace(/[^A-Za-z0-9_-]/g, '_');
                const file = dataUrlToFile(item.dataUrl, `mig_${target.table}_${safeSlug}_${safeCol}`);

                const uploadRes = await uploadImageToCloudinary(file, {
                  folder: item.folder,
                  filename: `mig_${safeSlug}_${safeCol}`,
                });
                secureUrl = uploadRes.secureUrl;
                uploadedCache.set(cacheKey, secureUrl);
              }

              // Double guard: only write valid https:// URLs
              if (!secureUrl || !/^https:\/\//i.test(secureUrl) || isDataImageUri(secureUrl)) {
                throw new Error('上传结果非有效 HTTPS secure_url，已阻止回写');
              }

              if (item.arrayIndex !== undefined && nextImages) {
                nextImages[item.arrayIndex] = secureUrl;
                rowPatch.images = nextImages;
              } else if (item.claimIndex !== undefined && nextClaims) {
                if (nextClaims[item.claimIndex] && typeof nextClaims[item.claimIndex] === 'object') {
                  nextClaims[item.claimIndex].avatar = secureUrl;
                  rowPatch.claims = nextClaims;
                }
              } else if (item.inlineStart !== undefined && item.inlineEnd !== undefined) {
                inlineReplacements.push({
                  start: item.inlineStart,
                  end: item.inlineEnd,
                  url: secureUrl,
                });
              } else {
                rowPatch[item.column] = secureUrl;
              }

              rowHasSuccess = true;
              pendingRowLogs.push({
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                timestamp: new Date().toISOString(),
                table: target.table,
                column: item.key,
                recordId: rowId,
                recordLabel,
                folder: item.folder,
                status: 'success',
                secureUrl,
                originalPreview: previewSlice,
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
                folder: item.folder,
                status: errStatus,
                originalPreview: previewSlice,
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
                nextContent.slice(0, rep.start) + rep.url + nextContent.slice(rep.end);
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
                  reason: `图床上传成功，但数据库回写失败：${dbReason}`,
                });
              }
              emitProgress();

              if (options.mode === 'single') {
                singleRunCompletedRecord = true;
              }
            }
          } else if (options.mode === 'single' && items.length > 0) {
            // Single test run encountered a record where all fields were corrupted/skipped;
            // keep going only if user wants? Actually stopping or continuing to find 1 valid item is helpful,
            // wait: stopping after 1 attempted record avoids runaway retries if first record was broken.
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
        folder: target.folderHint,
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
