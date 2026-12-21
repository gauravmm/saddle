// Keep native compiler output out of JS tooling.
module.exports = [
  'android/app/.cxx',
  'android/app/build',
  'android/build',
  'build',
  'crates/agent-transcript-core/target',
  'crates/agent-transcript-view/target',
  'crates/herdr-protocol/target',
  'packages/react-native-whip-ssh/rust/target',
];
