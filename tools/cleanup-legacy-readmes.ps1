# PattuVault legacy README cleanup
# Run from the PattuVault project root in PowerShell.
# This script moves obsolete root-level patch instructions into an archive folder.
# It does not permanently delete files and does not touch tools/tdlib-src documentation.

$root = (Get-Location).Path
$legacy = @(
    "README-GLASS-UI-MAIN-PROJECT.txt",
    "README-INSTALL.txt",
    "README-PATCH.txt",
    "README.txt",
    "PATCH-NOTES.txt"
)

$archive = Join-Path $root "docs\archive\legacy-readmes"
New-Item -ItemType Directory -Force -Path $archive | Out-Null

foreach ($name in $legacy) {
    $source = Join-Path $root $name
    if (Test-Path -LiteralPath $source -PathType Leaf) {
        $destination = Join-Path $archive $name
        if (Test-Path -LiteralPath $destination) {
            $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
            $destination = Join-Path $archive "$([IO.Path]::GetFileNameWithoutExtension($name))-$stamp$([IO.Path]::GetExtension($name))"
        }
        Move-Item -LiteralPath $source -Destination $destination
        Write-Host "Archived: $name" -ForegroundColor Yellow
    }
}

Write-Host "Legacy root README cleanup complete. No file was permanently deleted." -ForegroundColor Green
