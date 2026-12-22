// Compile and execute the actual generated native callback entry points. This
// exercises native ownership on success, conversion/callback failures, and
// after the callback has been cleared. Only the JSI runtime is substituted.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const source = readFileSync('packages/react-native-saddle-ssh/cpp/generated/whip_ssh.cpp', 'utf8');
const bufferHeader = readFileSync('node_modules/uniffi-bindgen-react-native/cpp/includes/RustBuffer.h', 'utf8');
const bufferStart = bufferHeader.indexOf('struct RustBuffer {');
if (bufferStart < 0) throw new Error('Missing generated RustBuffer ABI');
const buffer = bufferHeader.slice(bufferStart, bufferHeader.indexOf('};', bufferStart) + 2);
const callbacks = ['terminaldeliveryeventsinkmethod0', 'herdrterminaleventsinkmethod0', 'whipssheventsinkmethod1', 'whipssheventsinkmethod2'];
// Every callback must report every scenario; one that does not run fails.
const scenarios = ['unregistered', 'live-calls', 'callback-error-status', 'js-exception', 'conversion-failure', 'cleared-callback'];
const expected = callbacks.flatMap(callback => scenarios.map(name => `${callback}/${name}`));
const tests: string[] = [];
function extractFunction(name: string, namespace: number) {
  const signature = `static void ${name}(`;
  const start = source.indexOf(signature, namespace);
  const open = source.indexOf('{', start);
  if (start < 0 || open < 0) throw new Error(`Missing native callback entry ${name}`);
  let depth = 1;
  let end = open + 1;
  for (; end < source.length && depth; end += 1) {
    if (source[end] === '{') depth += 1;
    else if (source[end] === '}') depth -= 1;
  }
  if (depth) throw new Error(`Unclosed callback ${name}`);
  const parameters = source.slice(start + signature.length, open).trim().replace(/\)$/, '');
  return { parameters, code: source.slice(start, end) };
}
const bodies = callbacks.map((name, index) => {
  const namespace = source.indexOf(`callbackinterface${name}::`);
  if (namespace < 0) throw new Error(`Missing callback ${name}`);
  const { parameters, code } = extractFunction('callback', namespace);
  const body = extractFunction('body', namespace);
  const declarations = parameters.split(',').map(value => value.trim());
  const inputs = declarations.map(declaration => {
    const variable = /([a-zA-Z_]\w*)$/.exec(declaration)?.[1];
    if (!variable) throw new Error(`Unknown parameter ${declaration}`);
    return { variable, owned: declaration.startsWith('RustBuffer '), pointer: declaration.includes('*') };
  });
  const arguments_ = inputs.map(input => input.owned ? 'own()' : input.variable === 'uniffi_call_status' ? '&status' : input.pointer ? 'nullptr' : '1').join(', ');
  const forwarded = inputs.map(input => input.variable).join(', ');
  const checks = inputs.filter(input => !input.owned).map(input =>
    `CHECK(${input.variable} == ${input.variable === 'uniffi_call_status' ? '&status' : input.pointer ? 'nullptr' : '1'});`).join('\n');
  const bufferCount = inputs.filter(input => input.owned).length;
  tests.push(`test${index}::run();`);
  // Scenario names are spelled out here, not derived from `scenarios`, so a
  // scenario dropped from this template is reported as not executed.
  return `namespace test${index} {
static std::function<void(${parameters})> rsLambda = nullptr;
${body.code}
${code}
void run() {
  RustCallStatus status{};
  jsi::Runtime rt;
  auto invoker = std::make_shared<uniffi_runtime::UniffiCallInvoker>();
  auto value = std::make_shared<jsi::Value>();
  int calls = 0;
  scenario("${name}", "unregistered", [&] {
    for (int i = 0; i < 1000; ++i) { callback(${arguments_}); CHECK(allocations.empty()); }
  });
  rsLambda = [&](${parameters}) {
    ++calls;
    ${checks}
    CHECK(allocations.size() == ${bufferCount});
    body(rt, invoker, value, ${forwarded});
  };
  scenario("${name}", "live-calls", [&] {
    for (int i = 0; i < 1000; ++i) { callback(${arguments_}); CHECK(allocations.empty()); }
    CHECK(calls == 1000);
  });
  scenario("${name}", "callback-error-status", [&] {
    status = {};
    callbackError = true;
    callback(${arguments_});
    CHECK(status.code != UNIFFI_CALL_STATUS_OK);
    CHECK(allocations.empty());
  });
  scenario("${name}", "js-exception", [&] {
    throwCallback = true;
    bool thrown = false;
    try { callback(${arguments_}); } catch (const jsi::JSError &) { thrown = true; }
    CHECK(thrown);
    CHECK(allocations.empty());
  });
  scenario("${name}", "conversion-failure", [&] {
    CHECK(${bufferCount} >= 1);
    for (int i = 1; i <= ${bufferCount}; ++i) {
      throwConversion = i;
      bool thrown = false;
      try { callback(${arguments_}); } catch (const std::runtime_error &) { thrown = true; }
      CHECK(thrown);
      CHECK(allocations.empty());
    }
  });
  scenario("${name}", "cleared-callback", [&] {
    rsLambda = nullptr;
    const int before = calls;
    callback(${arguments_});
    CHECK(calls == before);
    CHECK(allocations.empty());
  });
}
}`;
});
const cpp = `#include <cassert>
#include <cstdint>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <unordered_set>
#include <vector>
${buffer}
struct RustCallStatus { int code = 0; };
constexpr int UNIFFI_CALL_STATUS_OK = 0;
static bool callbackError = false;
static bool throwCallback = false;
static int throwConversion = 0;
static std::unordered_set<uint8_t *> allocations;
static RustBuffer own() { auto data = new uint8_t[64]; allocations.insert(data); return {64,64,data}; }
// A failed check is recorded against the running scenario rather than
// aborting, so every scenario reports and a failure names its scenario.
static std::vector<std::string> *failures = nullptr;
static int failedScenarios = 0;
static void fail(const char *expression, int line) {
  if (!failures) { std::cerr << "check outside a scenario failed: " << expression << " (line " << line << ")" << std::endl; std::abort(); }
  failures->push_back(std::string(expression) + " (line " + std::to_string(line) + ")");
}
#define CHECK(expression) do { if (!(expression)) fail(#expression, __LINE__); } while (0)
template<typename Body> static void scenario(const char *callback, const char *name, Body body) {
  std::vector<std::string> recorded;
  failures = &recorded;
  try { body(); }
  catch (const std::exception &error) { recorded.push_back(std::string("unexpected exception: ") + error.what()); }
  catch (...) { recorded.push_back("unexpected non-standard exception"); }
  failures = nullptr;
  if (!allocations.empty()) {
    recorded.push_back(std::to_string(allocations.size()) + " outstanding RustBuffer allocation(s)");
    for (auto data : allocations) delete[] data;
    allocations.clear();
  }
  callbackError = false;
  throwCallback = false;
  throwConversion = 0;
  std::cout << "scenario " << callback << "/" << name << (recorded.empty() ? " passed" : " failed") << "\\n";
  for (const auto &failure : recorded) std::cout << "  " << failure << "\\n";
  std::cout.flush();
  if (!recorded.empty()) ++failedScenarios;
}
namespace jsi {
struct Runtime {};
struct JSError : std::runtime_error { using std::runtime_error::runtime_error; };
struct Value {
  Value asObject(Runtime &) { return {}; }
  Value asFunction(Runtime &) { return {}; }
  template<typename... Args> Value call(Runtime &, Args...) {
    CHECK(!allocations.empty());
    if (throwCallback) throw JSError("callback failed");
    return {};
  }
};
}
namespace facebook { namespace jsi = ::jsi; }
namespace uniffi_runtime { struct UniffiCallInvoker {}; }
template<typename T> struct Bridging {
  static jsi::Value toJs(jsi::Runtime &, std::shared_ptr<uniffi_runtime::UniffiCallInvoker>, T value) {
    if constexpr (std::is_same_v<T, RustBuffer>) {
      CHECK(allocations.contains(value.data));
      if (throwConversion > 0 && --throwConversion == 0) throw std::runtime_error("conversion failed");
    }
    return {};
  }
  static void copyFromJs(jsi::Runtime &, std::shared_ptr<uniffi_runtime::UniffiCallInvoker>, jsi::Value, RustCallStatus *status) {
    status->code = callbackError ? 2 : UNIFFI_CALL_STATUS_OK;
  }
  static void rustbuffer_free(RustBuffer value) { CHECK(allocations.erase(value.data) == 1); delete[] value.data; }
};
namespace uniffi_jsi { using ::Bridging; }
namespace uniffi::whip_ssh { using ::Bridging; }
${bodies.join('\n')}
int main() { ${tests.join('\n')} return failedScenarios ? 1 : 0; }
`;
const directory = mkdtempSync(join(tmpdir(), 'whip-native-callbacks-'));
try {
  const file = join(directory, 'callbacks.cpp');
  const binary = join(directory, 'callbacks');
  writeFileSync(file, cpp);
  execFileSync(process.argv[2] || process.env.CXX || 'c++', ['-std=c++20', '-O2', '-Wall', '-Wextra', '-Werror', '-Wno-unused-parameter', file, '-o', binary], { stdio: 'inherit' });
  let output: string;
  let exitStatus = 0;
  try {
    output = execFileSync(binary, [], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  } catch (error) {
    const failure = error as { stdout?: string; status?: number | null; signal?: string | null };
    output = failure.stdout ?? '';
    exitStatus = failure.status ?? 1;
    if (failure.signal) console.error(`Native callback harness terminated by ${failure.signal}`);
  }
  process.stdout.write(output);
  const results = new Map<string, string>();
  const problems: string[] = [];
  for (const line of output.split('\n')) {
    const match = /^scenario (\S+) (passed|failed)$/.exec(line);
    if (!match) continue;
    if (results.has(match[1])) problems.push(`${match[1]}: reported more than once`);
    results.set(match[1], match[2]);
  }
  for (const name of expected) {
    const result = results.get(name);
    if (!result) problems.push(`${name}: did not run`);
    else if (result !== 'passed') problems.push(`${name}: failed`);
  }
  for (const name of results.keys()) if (!expected.includes(name)) problems.push(`${name}: not in the expected scenario list`);
  if (exitStatus !== 0 && !problems.length) problems.push(`harness exited with status ${exitStatus}`);
  if (problems.length) {
    console.error(`Native callback ownership: ${problems.length} problem(s) across ${expected.length} expected scenarios:`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`Native callback ownership: ${expected.length}/${expected.length} scenarios passed (${scenarios.length} for each of ${callbacks.length} generated entry points); zero outstanding buffers.`);
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
