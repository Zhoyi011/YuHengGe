import { DEFAULT_GITHUB_REPO } from './appUpdater';
import { isCloudBackendConfigured, postApiJson } from './apiClient';
import { safeLocalStorage } from './safeStorage';

const AI_CACHE_STORAGE_KEY = 'yuhengge_changelog_ai_cache_v1';
const RAW_SNAPSHOT_STORAGE_KEY = 'yuhengge_changelog_raw_snapshot_v1';
const MAX_AI_CACHE_ENTRIES = 24;
const GITHUB_FETCH_TIMEOUT_MS = 7500;

export type ChangelogSourceMode = 'ai' | 'cache' | 'fallback';

export interface RawCommitRecord {
  sha: string;
  message: string;
  date: string;
  author?: string;
  htmlUrl?: string;
}

export interface ChangelogBatchEntry {
  batchId: string;
  hash: string;
  version: string;
  date: string;
  releaseUrl?: string;
  rawReleaseNotes: string;
  commits: RawCommitRecord[];
  summary: string;
  features: string[];
  improvements: string[];
  fixes: string[];
  mode: ChangelogSourceMode;
  modelUsed?: string;
}

export interface ChangelogLoadResult {
  entries: ChangelogBatchEntry[];
  overallMode: ChangelogSourceMode;
  modelUsed?: string;
  notice?: string;
  usedRawSnapshot?: boolean;
}

interface CachedAiItem {
  hash: string;
  summary: string;
  features: string[];
  improvements: string[];
  fixes: string[];
  modelUsed: string;
  cachedAt: number;
}

interface GitHubReleaseApiItem {
  id: number;
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  created_at?: string;
  draft?: boolean;
}

interface GitHubCommitApiItem {
  sha: string;
  html_url?: string;
  commit?: {
    message?: string;
    author?: {
      name?: string;
      date?: string;
    };
  };
}

function computeFnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function readAiCacheMap(): Record<string, CachedAiItem> {
  try {
    const raw = safeLocalStorage.getItem(AI_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAiCacheMap(map: Record<string, CachedAiItem>): void {
  try {
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.cachedAt || 0) - (a[1]?.cachedAt || 0))
      .slice(0, MAX_AI_CACHE_ENTRIES);
    safeLocalStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore quota errors
  }
}

function saveRawSnapshot(releases: GitHubReleaseApiItem[], commits: GitHubCommitApiItem[]): void {
  try {
    safeLocalStorage.setItem(
      RAW_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({ savedAt: Date.now(), releases, commits })
    );
  } catch {
    // Ignore quota errors
  }
}

function readRawSnapshot(): { releases: GitHubReleaseApiItem[]; commits: GitHubCommitApiItem[] } | null {
  try {
    const raw = safeLocalStorage.getItem(RAW_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.releases) || Array.isArray(parsed?.commits)) {
      return {
        releases: Array.isArray(parsed.releases) ? parsed.releases : [],
        commits: Array.isArray(parsed.commits) ? parsed.commits : [],
      };
    }
    return null;
  } catch {
    return null;
  }
}

function cleanCommitHeadline(rawMessage: string): string {
  const firstLine = rawMessage.split('\n')[0]?.trim() || '';
  return firstLine
    .replace(/^(feat|fix|perf|style|refactor|docs|chore|build|ci)(\([^)]+\))?:\s*/i, '')
    .trim();
}

function isGenericCiReleaseBody(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed) return true;
  // Detect unmodified workflow template body so commit messages can supplement it
  return (
    trimmed.includes('跨平台安装说明') &&
    trimmed.includes('全平台自动构建发布') &&
    trimmed.length < 480
  );
}

function buildRuleBasedFallback(
  version: string,
  rawReleaseNotes: string,
  commits: RawCommitRecord[]
): { summary: string; features: string[]; improvements: string[]; fixes: string[] } {
  const features: string[] = [];
  const improvements: string[] = [];
  const fixes: string[] = [];

  const pushUnique = (target: string[], text: string) => {
    const clean = text.trim();
    if (clean && !target.includes(clean) && target.length < 10) {
      target.push(clean);
    }
  };

  for (const commit of commits) {
    const firstLine = commit.message.split('\n')[0]?.trim() || '';
    if (!firstLine || /^merge\s+(pull\s+request|branch)/i.test(firstLine)) continue;

    const cleaned = cleanCommitHeadline(firstLine);
    if (!cleaned) continue;

    if (/^(fix|bugfix|hotfix)\b/i.test(firstLine) || /(修复|解决|兜底|防止|崩溃|报错|拦截)/.test(firstLine)) {
      pushUnique(fixes, cleaned);
    } else if (/^(feat|feature)\b/i.test(firstLine) || /(新增|支持|接入|增加|上线|实现)/.test(firstLine)) {
      pushUnique(features, cleaned);
    } else {
      pushUnique(improvements, cleaned);
    }
  }

  if (rawReleaseNotes && !isGenericCiReleaseBody(rawReleaseNotes)) {
    const lines = rawReleaseNotes
      .split('\n')
      .map((l) => l.replace(/^[#*\->\s]+/, '').trim())
      .filter((l) => l.length > 3 && !l.startsWith('---') && !l.startsWith('http'));

    for (const line of lines.slice(0, 8)) {
      if (/(修复|解决|bug|fix)/i.test(line)) {
        pushUnique(fixes, line);
      } else if (/(新增|支持|功能|feat)/i.test(line)) {
        pushUnique(features, line);
      } else {
        pushUnique(improvements, line);
      }
    }
  }

  const totalCount = features.length + improvements.length + fixes.length;
  const summary =
    totalCount > 0
      ? `${version} 原始变更汇总（共 ${totalCount} 项记录）`
      : `${version} 已发布构建版本`;

  return { summary, features, improvements, fixes };
}

async function fetchGitHubJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), GITHUB_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
      },
    });
    if (!res.ok) {
      throw new Error(`GitHub API HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

function buildBatchesFromGitHubData(
  releases: GitHubReleaseApiItem[],
  commits: GitHubCommitApiItem[],
  repo: string
): Array<{
  batchId: string;
  hash: string;
  version: string;
  date: string;
  releaseUrl?: string;
  rawReleaseNotes: string;
  commits: RawCommitRecord[];
}> {
  const normalizedCommits: RawCommitRecord[] = commits
    .filter((c) => c?.sha && c?.commit?.message)
    .map((c) => ({
      sha: c.sha.slice(0, 7),
      message: c.commit?.message?.trim() || '',
      date: c.commit?.author?.date || '',
      author: c.commit?.author?.name || '',
      htmlUrl: c.html_url,
    }))
    .filter((c) => Boolean(c.message));

  const validReleases = releases
    .filter((r) => !r.draft && (r.tag_name || r.name))
    .slice(0, 8);

  if (validReleases.length > 0) {
    const batches = validReleases.map((rel, idx) => {
      const releaseDate = rel.published_at || rel.created_at || '';
      const releaseTs = releaseDate ? new Date(releaseDate).getTime() : 0;
      const olderRel = validReleases[idx + 1];
      const olderReleaseDate = olderRel ? olderRel.published_at || olderRel.created_at || '' : '';
      const olderTs = olderReleaseDate ? new Date(olderReleaseDate).getTime() : 0;

      const matchedCommits = normalizedCommits.filter((c) => {
        if (!c.date || !releaseTs) return idx === 0;
        const cTs = new Date(c.date).getTime();
        if (idx === 0 && cTs > releaseTs) return false;
        if (olderTs > 0) {
          return cTs <= releaseTs && cTs > olderTs;
        }
        return cTs <= releaseTs;
      }).slice(0, 20);

      const version = (rel.tag_name || rel.name || 'Release').trim();
      const rawReleaseNotes = (rel.body || '').trim();
      const batchId = `release-${rel.id || version}`;
      const hashSource = `${batchId}|${version}|${rawReleaseNotes}|${matchedCommits.map((c) => `${c.sha}:${c.message}`).join('|')}`;

      return {
        batchId,
        hash: computeFnv1aHash(hashSource),
        version,
        date: releaseDate,
        releaseUrl: rel.html_url,
        rawReleaseNotes,
        commits: matchedCommits,
      };
    });

    // Include newer unreleased commits on top if any exist after latest release
    const latestRelDate = validReleases[0].published_at || validReleases[0].created_at || '';
    const latestRelTs = latestRelDate ? new Date(latestRelDate).getTime() : 0;
    const unreleasedCommits = latestRelTs
      ? normalizedCommits.filter((c) => c.date && new Date(c.date).getTime() > latestRelTs)
      : [];

    if (unreleasedCommits.length > 0) {
      const batchId = `commits-unreleased-${unreleasedCommits[0].sha}`;
      const hashSource = `${batchId}|${unreleasedCommits.map((c) => `${c.sha}:${c.message}`).join('|')}`;
      batches.unshift({
        batchId,
        hash: computeFnv1aHash(hashSource),
        version: '最新开发提交（待发版）',
        date: unreleasedCommits[0].date,
        releaseUrl: `https://github.com/${repo}/commits`,
        rawReleaseNotes: '',
        commits: unreleasedCommits.slice(0, 20),
      });
    }

    return batches;
  }

  // Fallback when repository has commits but no GitHub Releases yet: group by calendar day
  const byDay = new Map<string, RawCommitRecord[]>();
  for (const c of normalizedCommits) {
    const dayKey = c.date ? c.date.slice(0, 10) : '近期提交';
    const existing = byDay.get(dayKey) || [];
    existing.push(c);
    byDay.set(dayKey, existing);
  }

  return Array.from(byDay.entries())
    .slice(0, 6)
    .map(([dayKey, dayCommits]) => {
      const batchId = `day-${dayKey}`;
      const version = `开发迭代 · ${dayKey}`;
      const hashSource = `${batchId}|${dayCommits.map((c) => `${c.sha}:${c.message}`).join('|')}`;
      return {
        batchId,
        hash: computeFnv1aHash(hashSource),
        version,
        date: dayCommits[0]?.date || dayKey,
        releaseUrl: `https://github.com/${repo}/commits`,
        rawReleaseNotes: '',
        commits: dayCommits,
      };
    });
}

export async function loadChangelogHistory(options?: {
  forceRefreshAi?: boolean;
  repo?: string;
}): Promise<ChangelogLoadResult> {
  const repo = options?.repo || DEFAULT_GITHUB_REPO;
  const forceRefreshAi = Boolean(options?.forceRefreshAi);
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

  let releases: GitHubReleaseApiItem[] = [];
  let commits: GitHubCommitApiItem[] = [];
  let usedRawSnapshot = false;
  let fetchNotice: string | undefined;

  if (isOnline) {
    const [relRes, commitRes] = await Promise.allSettled([
      fetchGitHubJson<GitHubReleaseApiItem[]>(`https://api.github.com/repos/${repo}/releases?per_page=10`),
      fetchGitHubJson<GitHubCommitApiItem[]>(`https://api.github.com/repos/${repo}/commits?per_page=30`),
    ]);

    if (relRes.status === 'fulfilled' && Array.isArray(relRes.value)) {
      releases = relRes.value;
    }
    if (commitRes.status === 'fulfilled' && Array.isArray(commitRes.value)) {
      commits = commitRes.value;
    }

    if (releases.length > 0 || commits.length > 0) {
      saveRawSnapshot(releases, commits);
    } else {
      const snapshot = readRawSnapshot();
      if (snapshot && (snapshot.releases.length > 0 || snapshot.commits.length > 0)) {
        releases = snapshot.releases;
        commits = snapshot.commits;
        usedRawSnapshot = true;
        fetchNotice = '暂无法连接 GitHub 接口，当前展示上次缓存的真实更新记录。';
      } else {
        throw new Error('暂无法从 GitHub 获取历史版本与提交记录，请检查网络或稍后重试。');
      }
    }
  } else {
    const snapshot = readRawSnapshot();
    if (snapshot && (snapshot.releases.length > 0 || snapshot.commits.length > 0)) {
      releases = snapshot.releases;
      commits = snapshot.commits;
      usedRawSnapshot = true;
      fetchNotice = '当前设备处于离线状态，已展示本地保存的历史更新记录。';
    } else {
      throw new Error('当前处于离线状态且暂无本地历史更新缓存，请联网后重试。');
    }
  }

  const rawBatches = buildBatchesFromGitHubData(releases, commits, repo);
  if (rawBatches.length === 0) {
    return {
      entries: [],
      overallMode: 'fallback',
      notice: '当前仓库暂无已发布的历史版本或提交记录。',
      usedRawSnapshot,
    };
  }

  const aiCache = readAiCacheMap();
  const resolvedMap = new Map<string, ChangelogBatchEntry>();
  const pendingForAi: typeof rawBatches = [];

  for (const batch of rawBatches) {
    const cached = !forceRefreshAi ? aiCache[batch.hash] : undefined;
    if (cached) {
      resolvedMap.set(batch.batchId, {
        ...batch,
        summary: cached.summary,
        features: cached.features,
        improvements: cached.improvements,
        fixes: cached.fixes,
        mode: 'cache',
        modelUsed: cached.modelUsed,
      });
    } else {
      pendingForAi.push(batch);
    }
  }

  let latestAiModel: string | undefined;
  let aiFallbackReason: string | undefined;

  if (pendingForAi.length > 0) {
    if (!isOnline) {
      aiFallbackReason = '当前处于离线状态，未缓存版本已展示原始更新记录。';
    } else if (!isCloudBackendConfigured()) {
      aiFallbackReason = '当前客户端未配置云端 AI 接口地址（VITE_API_BASE_URL），已自动展示原始更新记录。';
    } else {
      try {
        const aiResult = await postApiJson<{
          modelUsed?: string;
          items?: Array<{
            batchId: string;
            summary: string;
            features: string[];
            improvements: string[];
            fixes: string[];
          }>;
        }>(
          '/api/changelog/summarize',
          {
            batches: pendingForAi.slice(0, 6).map((b) => ({
              batchId: b.batchId,
              version: b.version,
              date: b.date,
              releaseNotes: isGenericCiReleaseBody(b.rawReleaseNotes) ? '' : b.rawReleaseNotes,
              commits: b.commits.map((c) => ({
                sha: c.sha,
                message: c.message,
                date: c.date,
              })),
            })),
          },
          { fallbackError: 'AI 智能转换更新日志暂不可用，已切换为原始更新记录。' }
        );

        latestAiModel = aiResult?.modelUsed;
        const aiItems = Array.isArray(aiResult?.items) ? aiResult.items : [];
        const updatedCache = { ...aiCache };

        for (const item of aiItems) {
          const sourceBatch = pendingForAi.find((b) => b.batchId === item.batchId);
          if (!sourceBatch) continue;
          const entry: ChangelogBatchEntry = {
            ...sourceBatch,
            summary: item.summary,
            features: Array.isArray(item.features) ? item.features : [],
            improvements: Array.isArray(item.improvements) ? item.improvements : [],
            fixes: Array.isArray(item.fixes) ? item.fixes : [],
            mode: 'ai',
            modelUsed: latestAiModel,
          };
          resolvedMap.set(sourceBatch.batchId, entry);
          updatedCache[sourceBatch.hash] = {
            hash: sourceBatch.hash,
            summary: entry.summary,
            features: entry.features,
            improvements: entry.improvements,
            fixes: entry.fixes,
            modelUsed: latestAiModel || 'ai',
            cachedAt: Date.now(),
          };
        }

        writeAiCacheMap(updatedCache);
      } catch (err: any) {
        aiFallbackReason = err?.message || 'AI 服务暂不可用或请求超时，已自动展示原始更新记录。';
      }
    }
  }

  const finalEntries: ChangelogBatchEntry[] = rawBatches.map((batch) => {
    const resolved = resolvedMap.get(batch.batchId);
    if (resolved) return resolved;

    const ruleFallback = buildRuleBasedFallback(
      batch.version,
      batch.rawReleaseNotes,
      batch.commits
    );
    return {
      ...batch,
      ...ruleFallback,
      mode: 'fallback',
    };
  });

  const hasAi = finalEntries.some((e) => e.mode === 'ai');
  const hasCache = finalEntries.some((e) => e.mode === 'cache');
  const overallMode: ChangelogSourceMode = hasAi
    ? 'ai'
    : hasCache
      ? 'cache'
      : 'fallback';

  return {
    entries: finalEntries,
    overallMode,
    modelUsed: latestAiModel || finalEntries.find((e) => e.modelUsed)?.modelUsed,
    notice: aiFallbackReason || fetchNotice,
    usedRawSnapshot,
  };
}
