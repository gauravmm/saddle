const {createHash} = require('node:crypto');
const {existsSync, readFileSync, readdirSync} = require('node:fs');
const {extname, join, relative, resolve, sep} = require('node:path');
const {verifyNativeMarkdownPatch} = require('./check-native-markdown-patch.cjs');

// Generated bindings and assets are expected to change during compilation.
// Their source inputs must stay fixed until the APK has been packaged.
const SOURCE_ROOTS = ['apps/saddle/src', 'packages', 'rust/crates', 'tools', 'patches', 'apps/saddle/android/app/src/main'];
const OUTPUT_DIRECTORIES = new Set(['node_modules', 'build', 'target', '.git', '.cxx', 'generated', 'assets', 'jniLibs']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs', '.rs', '.toml', '.lock', '.go', '.mod', '.sum', '.cpp', '.c', '.h', '.hpp', '.kt', '.java', '.gradle', '.properties', '.cmake', '.txt', '.json', '.xml', '.yaml', '.yml', '.sh', '.html', '.css', '.sql', '.patch']);
const ROOT_FILES = ['apps/saddle/index.js', 'package.json', 'package-lock.json', 'apps/saddle/package.json', 'apps/saddle/app.json', 'apps/saddle/app.config.js', 'apps/saddle/babel.config.js', 'apps/saddle/metro.config.js', 'apps/saddle/tailwind.config.js', 'apps/saddle/global.css', 'rust/Cargo.toml', 'rust/Cargo.lock', 'rust/build-android.sh', 'rust-toolchain.toml', 'apps/saddle/android/build.gradle', 'apps/saddle/android/settings.gradle', 'apps/saddle/android/gradle.properties', 'apps/saddle/android/app/build.gradle'];

function captureNativeAppSources(root) {
  const files = new Map();
  const capture = file => {
    const path = relative(root, file).split(sep).join('/');
    files.set(path, createHash('sha256').update(readFileSync(file)).digest('hex'));
  };
  const walk = directory => {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && !OUTPUT_DIRECTORIES.has(entry.name)) walk(path);
      else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) capture(path);
    }
  };
  for (const directory of SOURCE_ROOTS) walk(join(root, directory));
  for (const path of ROOT_FILES) {
    const file = join(root, path);
    if (existsSync(file)) capture(file);
  }
  return Object.fromEntries([...files].sort(([left], [right]) => left.localeCompare(right)));
}

module.exports = {captureNativeAppSources};

if (require.main === module) {
  const root = resolve(process.argv[2] || join(__dirname, '..'));
  verifyNativeMarkdownPatch(root);
  process.stdout.write(JSON.stringify(captureNativeAppSources(root)));
}
