#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
source tools/builds/play-config.sh
(cd "$release" && sha256sum -c checksums.txt)
java tools/builds/VerifyUpload.java "$bundle" "$(cat store/google-play/upload-cert.sha256)"
tool validate --bundle="$bundle" > "$release/validation.txt"
tool dump manifest --module=base --bundle="$bundle" > "$release/manifest.xml"
tool dump config --bundle="$bundle" > "$release/config.json"
grep -q PAGE_ALIGNMENT_16K "$release/config.json" || { echo 'Missing 16 KB bundle alignment' >&2; exit 1; }
python3 - "$release" "$name" "$code" <<'PY'
from pathlib import Path
from zipfile import ZipFile
import json, sys, struct, xml.etree.ElementTree as ET
release, name, code = sys.argv[1:]
root = Path(release)
m = ET.parse(root/'manifest.xml').getroot()
android = '{http://schemas.android.com/apk/res/android}'
def check(ok, message):
    if not ok: raise SystemExit(message)
check(m.get('package') == 'com.gauravmanek.saddle', 'Wrong application id')
check(m.get(android+'versionName') == name and m.get(android+'versionCode') == code, 'Wrong version')
check(int(m.find('uses-sdk').get(android+'targetSdkVersion')) >= 36, 'Old targetSdk')
app = m.find('application')
for key in ('debuggable','testOnly'):
    check(app.get(android+key, 'false') == 'false', key+' enabled')
check(all(p.get(android+'shell','false') == 'false' for p in app.iter('profileable')), 'Profileable')
check(m.find('instrumentation') is None, 'Test instrumentation in release')
services = {s.get(android+'name').split('.')[-1]:s.get(android+'foregroundServiceType') for s in app.iter('service') if s.get(android+'foregroundServiceType')}
# bundletool writes Android's flag values as hex in binary manifests.
flags = {'0x00000001': 'dataSync', '0x40000000': 'specialUse'}
services = {name:flags.get(flag,flag) for name,flag in services.items()}
check(services == {'SftpDownloadService':'dataSync','HerdrBackgroundService':'specialUse'}, f'Review service declarations: {services}')
for p in m:
    if p.tag.startswith('uses-permission'):
        permission = p.get(android+'name')
        check(not permission.endswith(('_LOCATION','.AD_ID','.RECORD_AUDIO','.MANAGE_EXTERNAL_STORAGE','.REQUEST_INSTALL_PACKAGES')), 'Unexpected permission '+permission)
with ZipFile(root/'saddle.aab') as z:
    metadata = json.loads(z.read('base/assets/app.config'))
    check(metadata['extra']['gitCommit'] == (root/'revision.txt').read_text().strip(), 'Unexpected embedded git revision')
    mapping = z.read('BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map')
    check(mapping == (root/'mapping.txt').read_bytes() and b'# compiler: R8' in mapping, 'Missing or stale R8 map')
    libs = [p for p in z.namelist() if p.endswith('.so') and '/lib/' in p]
    check(libs and all(p.startswith('base/lib/arm64-v8a/') for p in libs), 'Wrong ABI')
    for path in libs:
        elf = z.read(path)
        check(elf[:6] == b'\x7fELF\x02\x01' and struct.unpack_from('<H',elf,18)[0]==183, 'Not ARM64: '+path)
        offset = struct.unpack_from('<Q',elf,32)[0]
        size, count = struct.unpack_from('<HH',elf,54)
        segments = [struct.unpack_from('<IIQQQQQQ',elf,offset+i*size) for i in range(count)]
        load = [s for s in segments if s[0] == 1]
        check(load and all(s[-1] >= 16384 and (s[2]-s[3]) % 16384 == 0 for s in load), 'Bad 16 KB alignment in '+path)
    print(f'{name} ({code}) • {len(libs)} ARM64 libraries • R8 • {services}')
PY
# A temporary local test signature only. Play generates its own APK signatures.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
keytool -genkeypair -alias smoke -keystore "$work/smoke.p12" -keyalg RSA -keysize 2048 \
  -validity 2 -storepass android -dname "CN=Disposable emulator smoke test" 2>/dev/null
tool build-apks --bundle="$bundle" --output="$work/test.apks" --mode=universal \
  --ks="$work/smoke.p12" --ks-pass=pass:android --ks-key-alias=smoke
unzip -p "$work/test.apks" universal.apk > "$release/universal.apk"
zipalign -c -P 16 4 "$release/universal.apk"
apksigner verify --verbose "$release/universal.apk"
if [[ -f "$release/ui.sha256" ]]; then
  printf '{"app":"%s","sha256":"%s"}\n' "$(cat "$release/ui.sha256")" "$(sha256sum "$release/universal.apk" | cut -d' ' -f1)" > "$release/universal.apk.inputs"
fi
echo "Verified bundle $(sha256sum "$bundle")"
