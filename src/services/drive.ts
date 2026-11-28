import * as FileSystem from 'expo-file-system/legacy';
import { DriveAccount } from '../types';
import { getAccessToken, invalidateToken } from './google';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,mimeType,size,modifiedTime,thumbnailLink,webViewLink,parents';

export const isQuotaError = (e: unknown) => e instanceof DriveError && e.status === 403 && /out of storage/i.test(e.message);

export class DriveError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface DriveItem {
  id: string; name: string; mimeType: string; size?: number; modifiedTime?: string;
  thumbnailLink?: string; webViewLink?: string; parents?: string[];
  accountId: string; accountEmail: string; isFolder: boolean;
}

async function call(accountId: string, url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const token = await getAccessToken(accountId);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { ...(init.headers as any), Authorization: `Bearer ${token}` } });
  } catch { throw new DriveError(0, 'No internet connection.'); }
  if (res.status === 401 && retry) { invalidateToken(accountId); return call(accountId, url, init, false); }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = body?.error?.message || `Google Drive error ${res.status}`;
    throw new DriveError(res.status, res.status === 403 && /storage quota/i.test(msg) ? 'This Google account is out of storage.' : msg);
  }
  return res;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const toItem = (a: DriveAccount, f: any): DriveItem => ({
  id: f.id, name: f.name, mimeType: f.mimeType, size: f.size ? Number(f.size) : undefined,
  modifiedTime: f.modifiedTime, thumbnailLink: f.thumbnailLink, webViewLink: f.webViewLink, parents: f.parents,
  accountId: a.id, accountEmail: a.email, isFolder: f.mimeType === FOLDER,
});

export async function listFolder(a: DriveAccount, opts: { parentId?: string; pageToken?: string; query?: string; pageSize?: number } = {}) {
  const q = opts.query?.trim()
    ? `name contains '${esc(opts.query.trim())}' and trashed = false`
    : `'${esc(opts.parentId ?? 'root')}' in parents and trashed = false`;
  const params = new URLSearchParams({
    q, pageSize: String(opts.pageSize ?? 40), fields: `nextPageToken,files(${FIELDS})`,
    orderBy: opts.query ? 'modifiedTime desc' : 'folder,name_natural',
  });
  if (opts.pageToken) params.set('pageToken', opts.pageToken);
  const data = await (await call(a.id, `${API}/files?${params}`)).json();
  return { items: (data.files ?? []).map((f: any) => toItem(a, f)) as DriveItem[], nextPageToken: data.nextPageToken as string | undefined };
}

export async function recentFiles(a: DriveAccount, n = 6) {
  const params = new URLSearchParams({ q: `mimeType != '${FOLDER}' and trashed = false`, pageSize: String(n), orderBy: 'modifiedTime desc', fields: `files(${FIELDS})` });
  const data = await (await call(a.id, `${API}/files?${params}`)).json();
  return (data.files ?? []).map((f: any) => toItem(a, f)) as DriveItem[];
}

export interface Quota { limit?: number; usage: number; usageInDrive: number; trash: number }
export async function getQuota(a: DriveAccount): Promise<Quota> {
  const data = await (await call(a.id, `${API}/about?fields=storageQuota`)).json();
  const q = data.storageQuota ?? {};
  return { limit: q.limit ? Number(q.limit) : undefined, usage: Number(q.usage ?? 0), usageInDrive: Number(q.usageInDrive ?? 0), trash: Number(q.usageInDriveTrash ?? 0) };
}

export async function createFolder(a: DriveAccount, name: string, parentId = 'root') {
  const res = await call(a.id, `${API}/files?fields=${FIELDS}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }),
  });
  return toItem(a, await res.json());
}

export async function renameItem(item: DriveItem, name: string) {
  await call(item.accountId, `${API}/files/${item.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
}

/** Moves to Drive trash (recoverable for 30 days) instead of deleting permanently. */
export async function trashItem(item: DriveItem) {
  await call(item.accountId, `${API}/files/${item.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
}

export interface PickedFile { uri: string; name: string; mimeType?: string; size?: number }

export async function uploadFile(a: DriveAccount, file: PickedFile, parentId: string, onProgress?: (p: number) => void): Promise<DriveItem> {
  const mime = file.mimeType || 'application/octet-stream';
  const init = await call(a.id, `${UPLOAD}/files?uploadType=resumable&fields=${FIELDS}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, ...(file.size ? { 'X-Upload-Content-Length': String(file.size) } : {}) },
    body: JSON.stringify({ name: file.name, parents: [parentId] }),
  });
  const session = init.headers.get('Location');
  if (!session) throw new DriveError(0, 'Google did not start the upload session.');
  const task = FileSystem.createUploadTask(session, file.uri, { httpMethod: 'PUT', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT, headers: { 'Content-Type': mime } },
    (p) => onProgress?.(p.totalBytesExpectedToSend ? p.totalBytesSent / p.totalBytesExpectedToSend : 0));
  const result = await task.uploadAsync();
  if (result && result.status === 403 && /quota|storage/i.test(result.body ?? '')) throw new DriveError(403, 'This Google account is out of storage.');
  if (!result || result.status < 200 || result.status >= 300) throw new DriveError(result?.status ?? 0, 'Upload failed. Check your connection and try again.');
  return toItem(a, JSON.parse(result.body));
}

const EXPORTS: Record<string, { mime: string; ext: string }> = {
  'application/vnd.google-apps.spreadsheet': { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: '.xlsx' },
  'application/vnd.google-apps.document': { mime: 'application/pdf', ext: '.pdf' },
  'application/vnd.google-apps.presentation': { mime: 'application/pdf', ext: '.pdf' },
  'application/vnd.google-apps.drawing': { mime: 'application/pdf', ext: '.pdf' },
};

export async function downloadToCache(item: DriveItem, onProgress?: (p: number) => void): Promise<{ uri: string; mimeType: string; name: string }> {
  const token = await getAccessToken(item.accountId);
  const exp = EXPORTS[item.mimeType];
  const isNative = item.mimeType.startsWith('application/vnd.google-apps.');
  if (isNative && !exp) throw new DriveError(0, 'This Google file type cannot be downloaded. Open it in Drive instead.');
  const url = exp ? `${API}/files/${item.id}/export?mimeType=${encodeURIComponent(exp.mime)}` : `${API}/files/${item.id}?alt=media`;
  const name = (item.name + (exp && !item.name.toLowerCase().endsWith(exp.ext) ? exp.ext : '')).replace(/[\\/:*?"<>|]/g, '_');
  const uri = `${FileSystem.cacheDirectory}${Date.now()}-${name}`;
  const dl = FileSystem.createDownloadResumable(url, uri, { headers: { Authorization: `Bearer ${token}` } },
    (p) => onProgress?.(p.totalBytesExpectedToWrite ? p.totalBytesWritten / p.totalBytesExpectedToWrite : 0));
  const r = await dl.downloadAsync();
  if (!r || r.status < 200 || r.status >= 300) throw new DriveError(r?.status ?? 0, 'Download failed. Check your connection and try again.');
  return { uri: r.uri, mimeType: exp?.mime ?? item.mimeType, name };
}

// ---- app-private backup storage (hidden "appDataFolder", survives app uninstall) ----
export interface AppDataFile { id: string; name: string; modifiedTime: string; size: number }

export async function appDataList(accountId: string): Promise<AppDataFile[]> {
  const params = new URLSearchParams({ spaces: 'appDataFolder', fields: 'files(id,name,modifiedTime,size)', orderBy: 'modifiedTime desc', pageSize: '10' });
  const data = await (await call(accountId, `${API}/files?${params}`)).json();
  return (data.files ?? []).map((f: any) => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime, size: Number(f.size ?? 0) }));
}

export async function appDataWrite(accountId: string, name: string, content: string, existingId?: string): Promise<AppDataFile> {
  const fields = 'id,name,modifiedTime,size';
  if (existingId) {
    const res = await call(accountId, `${UPLOAD}/files/${existingId}?uploadType=media&fields=${fields}`, { method: 'PATCH', headers: { 'Content-Type': 'text/plain; charset=UTF-8' }, body: content });
    const f = await res.json();
    return { id: f.id, name: f.name, modifiedTime: f.modifiedTime, size: Number(f.size ?? 0) };
  }
  const boundary = 'pvboundary' + Date.now();
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: ['appDataFolder'] })}\r\n--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
  const res = await call(accountId, `${UPLOAD}/files?uploadType=multipart&fields=${fields}`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  const f = await res.json();
  return { id: f.id, name: f.name, modifiedTime: f.modifiedTime, size: Number(f.size ?? 0) };
}

export async function appDataRead(accountId: string, fileId: string): Promise<string> {
  return (await call(accountId, `${API}/files/${fileId}?alt=media`)).text();
}
