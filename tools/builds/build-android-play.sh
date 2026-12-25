#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
source tools/builds/play-config.sh
test -s store/google-play/upload-cert.sha256
inputs=$(node tools/governance/check-e2e.cjs --inputs)
ui=$(node tools/governance/check-ui-journeys.cjs --hash | node -p 'JSON.parse(fs.readFileSync(0)).app')
mkdir -p "$release"
source tools/builds/android-arm64-env.sh
(
  cd apps/saddle/android
  ./gradlew --no-daemon --max-workers=4 -Psaddle.playBundle=true -PreactNativeArchitectures=arm64-v8a \
    :app:checkAppVersion :app:bundleRelease
)
[[ "$inputs" == "$(node tools/governance/check-e2e.cjs --inputs)" ]] || { echo "App changed during build" >&2; exit 1; }
outputs=apps/saddle/android/app/build/outputs
bash tools/builds/play-signing.sh sign "$outputs/bundle/release/app-release.aab" "$bundle"
cp "$outputs/mapping/release/mapping.txt" "$release/mapping.txt"
# The AAB contains the symbol tables, including those of dependencies that ship them.
python3 - "$bundle" "$release/native-debug-symbols.zip" <<'PY'
import sys
from zipfile import ZipFile, ZIP_DEFLATED
prefix = "BUNDLE-METADATA/com.android.tools.build.debugsymbols/"
with ZipFile(sys.argv[1]) as source, ZipFile(sys.argv[2], "w", ZIP_DEFLATED) as symbols:
    for path in source.namelist():
        if path.startswith(prefix) and not path.endswith("/"):
            symbols.writestr(path[len(prefix):], source.read(path))
    if not symbols.namelist():
        raise SystemExit("No native debug symbols")
PY
(cd "$release" && sha256sum saddle.aab mapping.txt native-debug-symbols.zip > checksums.txt)
bash tools/builds/verify-android-play.sh
printf '%s\n' "$ui" > "$release/universal.apk.inputs"
git rev-parse HEAD > "$release/revision.txt"
echo "Upload $bundle"
