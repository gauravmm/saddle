export const hapticPress = handler => handler;
function nativeOnly() {
  throw Error('Native blur and portal rendering require device captures.');
}
export {
  nativeOnly as BlurView,
  nativeOnly as BlurTargetView,
  nativeOnly as Portal,
};
