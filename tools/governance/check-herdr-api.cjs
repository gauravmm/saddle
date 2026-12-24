// Compare both upstream snapshots against independent policy, never generated bindings alone.
const {readFileSync, readdirSync} = require('node:fs');
const {join} = require('node:path');

const crates = join(__dirname, '../../rust/crates');
const hc = join(crates, 'herdr-protocol');
const read = path => readFileSync(path, 'utf8');

function typedRequests() {
  const dir = join(hc, 'src/hc');
  const files = readdirSync(dir).filter(name => name.endsWith('.rs') && name !== 'generated.rs')
    .map(name => join(dir, name));
  files.push(join(crates, 'saddle-ssh/src/hc_transport.rs'));
  return dispatchedRequests(files.map(read).join('\n'));
}

// A request constructed for bookkeeping (e.g. session channel tracking) is
// not evidence that the app sends it. Require an explicit transport call.
function dispatchedRequests(rust) {
  const source = rust.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  const calls = new Set();
  // The framed protocol starts with a raw JSON handshake before typed RPCs work.
  if (/\.write\s*\(\s*Session::hello_request\(\)\s*\)/.test(source)) calls.add('hello');
  for (const [, name] of source.matchAll(/\.rpc\s*\(\s*Request::([a-z]\w*)\s*\(/g)) {
    if (name !== 'from_method_params') calls.add(name.replaceAll('_', '.'));
  }
  return calls;
}

function validate(policy, methods, calls, flows) {
  const {supported, exempt, operations} = policy;
  const classified = [...supported, ...Object.keys(exempt)];
  if (!methods.length || new Set(methods).size !== methods.length ||
      new Set(classified).size !== classified.length) throw Error('Empty or duplicate Herdr method inventory');
  for (const method of methods) {
    if (!classified.includes(method)) throw Error('Unclassified Herdr method ' + method);
  }
  for (const method of classified) {
    if (!methods.includes(method)) throw Error('Stale Herdr method ' + method);
    if (supported.includes(method) !== calls.has(method)) throw Error('Typed request disagrees with policy for ' + method);
    if (Object.hasOwn(exempt, method) && !exempt[method]?.trim()) throw Error('Missing exemption reason for ' + method);
  }
  if (!Object.keys(operations).length) throw Error('Missing Herdr operation inventory');
  for (const [operation, [flow, effect]] of Object.entries(operations)) {
    const steps = flows[flow];
    const index = steps?.lastIndexOf(effect);
    if (!/^(verified|see):.+/.test(effect) || !Array.isArray(steps) ||
        index < 1 || !steps.slice(0, index).some(step => /^(tap:|type:|back$)/.test(step))) {
      throw Error('Missing action and effect for Herdr operation ' + operation);
    }
  }
}

function check() {
  const policy = require('./herdr-api.json');
  const flows = require('./e2e-flows.json');
  const calls = typedRequests();
  for (const name of ['hc', 'released']) {
    const schema = JSON.parse(read(join(hc, 'schema', name + '.openrpc.json')));
    validate(policy, schema.methods.map(m => m.name), calls, flows);
  }
  return flows;
}

module.exports = {check, validate, typedRequests, dispatchedRequests};
if (require.main === module) {
  check();
  const {supported, exempt, operations} = require('./herdr-api.json');
  console.log('Herdr methods: %d supported, %d exempt. %d operations require Android SSH evidence.',
    supported.length, Object.keys(exempt).length, Object.keys(operations).length);
}
