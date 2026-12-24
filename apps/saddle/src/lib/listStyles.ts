import { Platform } from 'react-native';

// Shared NativeWind roles keep list typography in the app's font-scaling path.
export const listStyles = {
  group: 'text-[12.5px] ios:text-[15px] font-semibold',
  heading: 'text-[14px] ios:text-[17px] font-semibold',
  title: 'text-[14px] leading-[19px] font-semibold ios:text-[17px] ios:leading-[22px] ios:font-medium',
  subtitle: 'text-[11.5px] leading-[15px] ios:text-[13px] ios:leading-[18px]',
  status: 'text-[11px] font-semibold ios:text-[13px] ios:font-medium',
  action: 'text-[12px] font-medium ios:text-[14px]',
  actionColor: Platform.OS === 'ios' ? 'link' : 'textSecondary',
  addSize: Platform.OS === 'ios' ? 21 : 15,
} as const;

export function feedTargetHeight(platform: string): number {
  return platform === 'ios' ? 44 : 48;
}
