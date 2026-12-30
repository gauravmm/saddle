# Shared by the Play build and its independent verifier. Run from the repository root.
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export PATH="$ANDROID_HOME/build-tools/37.0.0:$PATH"
name=$(node tools/builds/app-version.cjs)
code=$(awk '$1 == "versionCode" && $2 == "=" {print $3}' apps/saddle/android/app/build.gradle)
[[ "$code" =~ ^[1-9][0-9]*$ ]] || exit 1
release="$PWD/dist/google-play/$name-$code"
bundle="$release/saddle.aab"
jar="${BUNDLETOOL_JAR:-$PWD/artifacts/play-tools/bundletool.jar}"
if [[ ! -f "$jar" ]]; then
  mkdir -p "$(dirname "$jar")"
  # Download under another name, so that a failed download is not reused.
  curl -fsSL --retry 2 --connect-timeout 15 --speed-limit 10000 --speed-time 30 \
    https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar -o "$jar.part"
  mv "$jar.part" "$jar"
fi
echo "a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29  $jar" | sha256sum -c -
tool() { java -jar "$jar" "$@"; }
