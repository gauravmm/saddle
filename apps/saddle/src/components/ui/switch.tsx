import { cn } from '@/src/lib/utils';
import * as SwitchPrimitives from '@rn-primitives/switch';
import { Platform, Switch as NativeSwitch, View } from 'react-native';

type SwitchProps = Omit<
  React.ComponentProps<typeof SwitchPrimitives.Root>,
  'children'
> & {
  children?: React.ReactNode;
};

function Switch({ children, className, ...props }: SwitchProps) {
  return (
    <SwitchPrimitives.Root
      className={cn(
        'min-h-12 min-w-12 flex-row items-center justify-center',
        Platform.select({
          web: 'focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed',
        }),
        className,
      )}
      {...props}
    >
      {children}
      {Platform.OS === 'ios' ? (
        <NativeSwitch
          accessible={false}
          pointerEvents="none"
          value={props.checked}
          disabled={props.disabled}
        />
      ) : (
        <View
          className={cn(
            'h-7 w-12 shrink-0 flex-row items-center rounded-full border-2',
            props.checked
              ? 'border-primary bg-primary'
              : 'border-muted-foreground bg-muted',
            props.disabled && 'opacity-40',
          )}
        >
          <SwitchPrimitives.Thumb
            className={cn(
              'rounded-full transition-transform',
              props.checked
                ? 'size-5 translate-x-[22px] bg-primary-foreground'
                : 'size-4 translate-x-1 bg-muted-foreground',
            )}
          />
        </View>
      )}
    </SwitchPrimitives.Root>
  );
}

export { Switch };
