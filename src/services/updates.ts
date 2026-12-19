import { nativeFiles, UpdateDownloadProgress } from './nativeFiles';

export const UPDATE_SOURCE = { owner: 'PradeepPattu', repo: 'PattuVault' } as const;

export type UpdateCheck =
  | { kind: 'unconfigured' }
  | { kind: 'current'; installedVersion: string; latestVersion: string; releaseUrl: string }
  | { kind: 'available'; installedVersion: string; latestVersion: string; releaseUrl: string; apkUrl: string };

function versionParts(value: string): number[] | null {
  const parts = value.trim().replace(/^v/i, '').split('.').map((part) => Number(part));
  return parts.length >= 2 && parts.every((part) => Number.isInteger(part) && part >= 0) ? parts : null;
}

function compareVersions(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  if (!a || !b) throw new Error('The installed app or release has an invalid version.');
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

type GithubAsset = { name?: unknown; browser_download_url?: unknown };
type GithubRelease = { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };

async function fetchReleaseCandidate(owner: string, repo: string): Promise<GithubRelease> {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'PattuVault-App' };
  const latestRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`,
    { headers }
  );
  if (latestRes.ok) {
    const body: unknown = await latestRes.json();
    if (!body || typeof body !== 'object') throw new Error('GitHub returned an invalid release response.');
    return body as GithubRelease;
  }
  if (latestRes.status !== 404) {
    throw new Error('Could not check GitHub Releases. Try again later.');
  }

  // Fallback when the newest GitHub release is marked as a pre-release (/releases/latest returns 404)
  const listRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=10`,
    { headers }
  );
  if (!listRes.ok) throw new Error('Could not check GitHub Releases. Try again later.');
  const listBody: unknown = await listRes.json();
  if (!Array.isArray(listBody)) throw new Error('GitHub returned an invalid release list.');

  const published = listBody.filter(
    (item): item is GithubRelease =>
      !!item &&
      typeof item === 'object' &&
      (item as GithubRelease).draft !== true &&
      typeof (item as GithubRelease).tag_name === 'string' &&
      typeof (item as GithubRelease).html_url === 'string' &&
      Array.isArray((item as GithubRelease).assets)
  );
  const withApk = published.find((rel) =>
    (rel.assets as GithubAsset[]).some(
      (a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk')
    )
  );
  const picked = withApk ?? published[0];
  if (!picked) throw new Error('No published GitHub release was found.');
  return picked;
}

export async function checkForUpdates(installedVersion: string): Promise<UpdateCheck> {
  const { owner, repo } = UPDATE_SOURCE;
  if (!owner || !repo) return { kind: 'unconfigured' };

  const data = await fetchReleaseCandidate(owner, repo);
  if (typeof data.tag_name !== 'string' || typeof data.html_url !== 'string' || !Array.isArray(data.assets)) {
    throw new Error('GitHub returned incomplete release information.');
  }
  if (compareVersions(data.tag_name, installedVersion) <= 0) {
    return { kind: 'current', installedVersion, latestVersion: data.tag_name, releaseUrl: data.html_url };
  }

  const apk = data.assets.find((asset): asset is { name: string; browser_download_url: string } =>
    !!asset && typeof asset === 'object' &&
    typeof (asset as { name?: unknown }).name === 'string' &&
    (asset as { name: string }).name.toLowerCase().endsWith('.apk') &&
    typeof (asset as { browser_download_url?: unknown }).browser_download_url === 'string');
  if (!apk) throw new Error('A newer release exists, but it does not include an Android APK.');
  return { kind: 'available', installedVersion, latestVersion: data.tag_name, releaseUrl: data.html_url, apkUrl: apk.browser_download_url };
}

export async function downloadAndInstallApk(
  apkUrl: string,
  onProgress: (p: UpdateDownloadProgress) => void
): Promise<{ apkPath: string; status: 'installer_launched' | 'permission_required' }> {
  const sub = nativeFiles.onUpdateProgress(onProgress);
  try {
    const validated = await nativeFiles.downloadAndValidateApk(apkUrl);
    const status = await nativeFiles.launchApkInstaller(validated.apkPath);
    return { apkPath: validated.apkPath, status };
  } finally {
    sub.remove();
  }
}

export async function getInstalledVersion(fallback: string): Promise<string> {
  const info = await nativeFiles.getAppVersion();
  return info?.versionName?.trim() || fallback;
}

export async function canRequestPackageInstalls(): Promise<boolean> {
  return nativeFiles.canRequestPackageInstalls();
}

export async function retryLaunchApkInstaller(apkPath: string): Promise<'installer_launched' | 'permission_required'> {
  return nativeFiles.launchApkInstaller(apkPath);
}
