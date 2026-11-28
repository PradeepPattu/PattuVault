$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$storage = Join-Path $root 'src\screens\Storage.tsx'
$tsconfig = Join-Path $root 'tsconfig.json'
if (-not (Test-Path $storage)) { throw 'Run this script from the PattuVault project root.' }
if (-not (Test-Path $tsconfig)) { throw 'tsconfig.json not found.' }

# Keep a one-time backup before changing the patched Storage screen.
$backup = "$storage.ui-fix-backup"
if (-not (Test-Path $backup)) { Copy-Item $storage $backup }

$content = Get-Content $storage -Raw

# Add compatibility exports still used by Home.tsx and Settings.tsx.
if ($content -notmatch 'export function VolumeCard') {
  $compat = @'

/**
 * Compatibility helpers retained for existing Home and Settings imports.
 * These no longer expose or manage Google Drive accounts.
 */
export const accountColor = (_accounts: unknown[], id: string): string => {
  const palette = ['#0A84FF', '#6D5EF6', '#12B76A', '#FF8A00', '#F43F75', '#00B8D9'];
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return palette[Math.abs(hash) % palette.length];
};

export function VolumeCard({ onAdd, onManage, compact }: { onAdd?: () => void; onManage?: () => void; compact?: boolean }) {
  const open = onManage ?? onAdd ?? (() => {});
  return (
    <Card pad={compact ? 13 : 16} r={22} style={{ marginTop: compact ? 0 : 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: '#E9F1FF', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="folder-open-outline" size={23} color={A} />
        </View>
        <View style={{ flex: 1 }}>
          <T v="h3">Unified Storage</T>
          <T v="small">Gallery · Videos · Files · Music</T>
        </View>
        <Button title="Open" small variant="soft" accent={A} onPress={open} />
      </View>
    </Card>
  );
}
'@
  $content = $content.TrimEnd() + "`r`n" + $compat
  Set-Content -Path $storage -Value $content -Encoding UTF8
  Write-Host 'Restored VolumeCard and accountColor compatibility exports.' -ForegroundColor Green
} else {
  Write-Host 'Compatibility exports already present; skipped.' -ForegroundColor Yellow
}

# Ensure the category count map supports the "all" category.
$content = Get-Content $storage -Raw
if ($content -match 'const counts = useMemo\(\(\) => \(\{') {
  $content = $content -replace 'const counts = useMemo\(\(\) => \(\{\s*gallery:', "const counts = useMemo(() => ({`r`n    all: entries.filter(e => e.kind === 'file').length,`r`n    gallery:"
  Set-Content -Path $storage -Value $content -Encoding UTF8
  Write-Host 'Added the all-files category count.' -ForegroundColor Green
}

# Exclude the extracted patch payload from TypeScript project compilation.
$cfg = Get-Content $tsconfig -Raw | ConvertFrom-Json
$exclude = @()
if ($cfg.exclude) { $exclude = @($cfg.exclude) }
if ($exclude -notcontains 'telegram-ui-patch/**') {
  $exclude += 'telegram-ui-patch/**'
  $cfg | ConvertTo-Json -Depth 20 | Set-Content -Path $tsconfig -Encoding UTF8
  Write-Host 'Excluded the patch payload folder from TypeScript compilation.' -ForegroundColor Green
} else {
  Write-Host 'Patch payload folder is already excluded.' -ForegroundColor Yellow
}

Write-Host ''
Write-Host 'UI compatibility correction applied. No files were permanently deleted.' -ForegroundColor Green
Write-Host "Backup: src\screens\Storage.tsx.ui-fix-backup"
