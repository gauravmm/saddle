/* eslint-env browser */
import { Icon } from '@/src/components/ui/icon';
import Check from 'lucide-react-native/icons/check';
import Terminal from 'lucide-react-native/icons/terminal';
import Settings from 'lucide-react-native/icons/settings';
import Plus from 'lucide-react-native/icons/plus';
import { useState } from 'react';
import { expect } from 'storybook/test';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Switch } from '@/src/components/ui/switch';
import { Text } from '@/src/components/ui/text';

import { lab, check, choice, range } from './ComponentLab';
export default {
  title: 'Components/Basic',
  ...lab,
  async play({ canvas, canvasElement, args, userEvent }) {
    const toggle = canvas.queryByRole('switch');
    if (toggle && !args.disabled) {
      await userEvent.click(toggle);
      await expect(toggle).toHaveAttribute(
        'aria-checked',
        String(!args.checked),
      );
      await userEvent.click(toggle);
    }
    await check({ canvas, canvasElement });
  },
};

export const Action = {
  name: 'Button',
  args: {
    label: 'Save host',
    variant: 'default',
    size: 'lg',
    disabled: false,
    minWidth: 44,
    minHeight: 40,
  },
  argTypes: {
    variant: choice([
      'default',
      'outline',
      'secondary',
      'destructive',
      'ghost',
      'link',
    ]),
    size: choice(['default', 'sm', 'lg', 'content']),
  },
  render: ({ label, variant, size, disabled }) => (
    <Button variant={variant} size={size} disabled={disabled}>
      <Text>{label}</Text>
    </Button>
  ),
};
export const Name = {
  name: 'Input',
  args: {
    placeholder: 'Space name',
    editable: true,
    minWidth: 120,
    minHeight: 44,
  },
  render: ({ placeholder, editable }) => (
    <Input
      placeholder={placeholder}
      accessibilityLabel={placeholder}
      editable={editable}
    />
  ),
};
export const State = {
  name: 'Badge',
  args: { label: 'Working', variant: 'secondary', minHeight: 20 },
  argTypes: {
    variant: choice(['default', 'secondary', 'destructive', 'outline']),
  },
  render: ({ label, variant }) => (
    <Badge variant={variant}>
      <Text>{label}</Text>
    </Badge>
  ),
};
export const Typography = {
  name: 'Text',
  args: {
    label: 'Check keyboard & XR viewport',
    variant: 'default',
    minHeight: 16,
  },
  argTypes: {
    variant: choice([
      'default',
      'h1',
      'h2',
      'h3',
      'h4',
      'p',
      'blockquote',
      'code',
      'lead',
      'large',
      'small',
      'muted',
    ]),
  },
  render: ({ label, variant }) => <Text variant={variant}>{label}</Text>,
};
function Toggle({ checked, disabled }) {
  const [value, set] = useState(checked);
  return (
    <Switch
      accessibilityLabel="Agent notifications"
      checked={value}
      onCheckedChange={set}
      disabled={disabled}
    />
  );
}
export const Notifications = {
  name: 'Switch',
  args: { checked: true, disabled: false, minWidth: 48, minHeight: 48 },
  render: args => <Toggle key={String(args.checked)} {...args} />,
};

const icons = { Check, Terminal, Settings, Plus };
export const Symbol = {
  name: 'Icon',
  args: {
    glyph: 'Terminal',
    size: 24,
    strokeWidth: 2,
    minWidth: 20,
    minHeight: 20,
  },
  argTypes: {
    glyph: choice(Object.keys(icons)),
    size: range(12, 64),
    strokeWidth: range(1, 4, 0.25),
  },
  render: ({ glyph, size, strokeWidth }) => (
    <Icon
      as={icons[glyph]}
      size={size}
      strokeWidth={strokeWidth}
      color="hsl(var(--foreground))"
    />
  ),
};
