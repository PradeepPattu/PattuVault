$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$source = Join-Path $root 'tools\tdlib-src\example\android'
$sdk = $env:ANDROID_SDK_ROOT
if (-not $sdk) { $sdk = $env:ANDROID_HOME }
$ndk = '27.1.12297006'
$bash = 'C:\tools\msys64\usr\bin\bash.exe'
if (-not (Test-Path $source)) { throw 'TDLib source not found at tools\tdlib-src. Run from F:\Android Apps\PattuVault.' }
if (-not $sdk -or -not (Test-Path $sdk)) { throw 'ANDROID_SDK_ROOT / ANDROID_HOME is not set to a valid Android SDK folder.' }
if (-not (Test-Path (Join-Path $sdk "ndk\$ndk"))) { throw "Android NDK $ndk not found in $sdk\ndk." }
if (-not (Test-Path $bash)) { throw 'MSYS2 bash not found at C:\tools\msys64\usr\bin\bash.exe. Install MSYS2 first.' }
$unixSource = (& $bash -lc "cygpath -u '$source'").Trim()
$unixSdk = (& $bash -lc "cygpath -u '$sdk'").Trim()
$env:PV_TDLIB_ANDROID_DIR = $unixSource
$env:PV_ANDROID_SDK = $unixSdk
$env:PV_NDK = $ndk
$build = @'
set -e
cd "$PV_TDLIB_ANDROID_DIR"
if ! command -v perl >/dev/null 2>&1 || ! command -v gperf >/dev/null 2>&1 || ! command -v make >/dev/null 2>&1 || ! command -v php >/dev/null 2>&1; then
  echo 'Missing MSYS2 build tools. In MSYS2 run: pacman -Syu && pacman -S --needed base-devel perl gperf make php unzip zip wget tar git'
  exit 20
fi
if [ ! -d third-party/openssl ]; then
  ./build-openssl.sh "$PV_ANDROID_SDK" "$PV_NDK" third-party/openssl
fi
./build-tdlib.sh "$PV_ANDROID_SDK" "$PV_NDK" third-party/openssl c++_static JSONJava 24 'arm64-v8a'
'@
$tempBuild = Join-Path $env:TEMP 'pv-build-tdlib.sh'
Set-Content -Path $tempBuild -Value $build -Encoding ASCII
$unixBuild = (& $bash -lc "cygpath -u '$tempBuild'").Trim()
& $bash -lc "bash '$unixBuild'"
if ($LASTEXITCODE -ne 0) { throw "TDLib build failed with exit code $LASTEXITCODE. Read the MSYS2 output above." }
$out = Join-Path $source 'tdlib'
$javaTarget = Join-Path $root 'android\app\src\main\java\org\drinkless\tdlib'
$jniTarget = Join-Path $root 'android\app\src\main\jniLibs\arm64-v8a'
New-Item -ItemType Directory -Force -Path $javaTarget,$jniTarget | Out-Null
Copy-Item (Join-Path $out 'java\org\drinkless\tdlib\JsonClient.java') $javaTarget -Force
Copy-Item (Join-Path $out 'libs\arm64-v8a\libtdjsonjava.so') $jniTarget -Force
Write-Host 'TDLib JSON-Java ARM64 artifacts installed. Rebuild the Android app.' -ForegroundColor Green
