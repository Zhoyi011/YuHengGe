import { Capacitor } from '@capacitor/core';
import { Post } from '../types';

// In-memory cache for Google Drive OAuth Access Token (per session)
let driveAccessToken: string | null = null;
let gisScriptPromise: Promise<void> | null = null;

export function getDriveAccessToken(): string | null {
  return driveAccessToken;
}

export function setDriveAccessToken(token: string | null) {
  driveAccessToken = token;
}

function getGoogleDriveClientId(): string {
  return (import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined)?.trim() || '';
}

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('当前环境不支持浏览器授权窗口。'));
  }
  const win = window as any;
  if (win.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisScriptPromise) {
    return gisScriptPromise;
  }
  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('无法加载 Google 身份授权脚本，请检查网络连接。')),
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('无法加载 Google Identity Services，请检查网络或代理设置。'));
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

/**
 * Initiates standalone Google OAuth via Google Identity Services (GIS)
 * requesting ONLY the narrow https://www.googleapis.com/auth/drive.file scope.
 * Keeps tokens in memory only and completely independent from Supabase Auth.
 */
export async function connectGoogleDrive(): Promise<string> {
  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  if (isNative) {
    throw new Error(
      'Android 客户端当前请使用「下载 Markdown / TXT」导出本地备份，或通过网页端 / 桌面端连接 Google Drive 云端备份。'
    );
  }

  const clientId = getGoogleDriveClientId();
  if (!clientId) {
    throw new Error(
      '尚未配置 Google Drive OAuth Client ID（环境变量 VITE_GOOGLE_DRIVE_CLIENT_ID），暂无法连接 Google Drive；您可先使用本地导出 Markdown / TXT 备份。'
    );
  }

  await loadGisScript();

  const googleOauth2 = (window as any).google?.accounts?.oauth2;
  if (!googleOauth2 || typeof googleOauth2.initTokenClient !== 'function') {
    throw new Error('Google 授权组件初始化失败，请刷新页面后重试。');
  }

  return await new Promise<string>((resolve, reject) => {
    try {
      const tokenClient = googleOauth2.initTokenClient({
        client_id: clientId,
        scope: 'https://www.googleapis.com/auth/drive.file',
        prompt: 'select_account',
        callback: (response: { access_token?: string; error?: string; error_description?: string }) => {
          if (response.error) {
            if (response.error === 'popup_closed_by_user' || response.error === 'access_denied') {
              reject(new Error('您已取消 Google Drive 授权。'));
            } else {
              reject(new Error(response.error_description || response.error));
            }
            return;
          }
          if (!response.access_token) {
            reject(new Error('未能从 Google Drive 授权中获取访问令牌。'));
            return;
          }
          setDriveAccessToken(response.access_token);
          resolve(response.access_token);
        },
        error_callback: (err: { type?: string; message?: string }) => {
          if (err?.type === 'popup_closed') {
            reject(new Error('您已取消 Google Drive 授权。'));
          } else if (err?.type === 'popup_failed_to_open') {
            reject(new Error('浏览器拦截了 Google 授权弹窗，请允许弹出窗口后重试。'));
          } else {
            reject(new Error(err?.message || 'Google Drive 授权异常，请重试。'));
          }
        },
      });
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Checks if the backup folder "欲衡阁专栏备份" exists in the user's Google Drive.
 * If not, creates it. Returns the folder ID.
 */
export async function searchOrCreateFolder(token: string): Promise<string> {
  const folderName = '欲衡阁专栏备份';
  const query = `name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id)`;

  const searchRes = await fetch(searchUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!searchRes.ok) {
    if (searchRes.status === 401) {
      setDriveAccessToken(null);
      throw new Error('Google Drive 授权失效，请重新连接账号。');
    }
    throw new Error(`无法查询 Google Drive 目录，状态码: ${searchRes.status}`);
  }

  const data = await searchRes.json();
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });

  if (!createRes.ok) {
    throw new Error(`无法创建 Google Drive 备份文件夹，状态码: ${createRes.status}`);
  }

  const folderData = await createRes.json();
  return folderData.id;
}

/**
 * Backs up a post as a Markdown file inside the backup folder on Google Drive.
 */
export async function backupPostToDrive(token: string, post: Post, folderId: string): Promise<any> {
  const fileName = `${post.title.replace(/[\/\\?%*:|"<>\s]/g, '_')}.md`;
  const fileContent = `# ${post.title}

> **本文已安全备份至您的 Google Drive**
> **作者**: ${post.authorName}
> **状态**: ${post.status === 'published' ? '已发布' : '草稿'}
> **分类标签**: ${post.tags && post.tags.length > 0 ? post.tags.join(', ') : '无'}
> **创建时间**: ${new Date(post.createdAt).toLocaleString()}
> **最后更新**: ${new Date(post.updatedAt).toLocaleString()}
${post.isR18 ? '> **注意**: 本文标注为 R-18 限制级内容\n' : ''}
---

${post.content}
`;

  const boundary = 'secret_reading_drive_backup_boundary';
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelim = `\r\n--${boundary}--`;

  const metadata = {
    name: fileName,
    mimeType: 'text/markdown',
    parents: [folderId],
  };

  const body =
    delimiter +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata) +
    delimiter +
    'Content-Type: text/markdown; charset=UTF-8\r\n\r\n' +
    fileContent +
    closeDelim;

  const uploadUrl =
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink';
  const response = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!response.ok) {
    if (response.status === 401) {
      setDriveAccessToken(null);
      throw new Error('Google Drive 授权失效，请重新连接账号。');
    }
    throw new Error(`备份上传失败，状态码: ${response.status}`);
  }

  return await response.json();
}
