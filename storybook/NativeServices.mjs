export const hapticPress = handler => handler;
function nativeOnly() {
  throw Error('Native blur, safe areas and portal rendering require device captures.');
}
export {
  nativeOnly as BlurView,
  nativeOnly as BlurTargetView,
  nativeOnly as Portal,
  nativeOnly as useSafeAreaInsets,
};

export async function copyTextWithHaptic(text) {
  await navigator.clipboard.writeText(text);
}
