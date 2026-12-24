import { useState } from 'react';
import { View } from 'react-native';
import { expect } from 'storybook/test';
import Settings from 'lucide-react-native/icons/settings';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import { SectionCardHeader } from '@/src/components/CollapsibleSectionCard';
import { SettingsChoiceRow } from '@/src/components/SettingsChoiceRow';
import { DetailsTitle } from '@/src/components/SettingsDetails';
import { FloatingWarningBanner } from '@/src/components/FloatingWarningBanner';
import { LineNumberGutter } from '@/src/components/LineNumberGutter';
import { ComposerUploadRows } from '@/src/components/ComposerUploadRows';
import { Text } from '@/src/components/ui/text';
import { colors } from '@/src/theme';
import { initialHosts, demoFolders } from '@/src/stories/journeySeed';
import { en } from '@/src/locales/en';
import { lab, check, range } from './ComponentLab';

export default { title: 'Components/Intermediate', ...lab, play: check };

function Header({ title, description, expanded }) {
  const [open, toggle] = useState(expanded);
  return (
    <SectionCardHeader
      title={title}
      description={description}
      icon={Settings}
      expanded={open}
      onToggle={() => toggle(!open)}
    />
  );
}
export const SectionHeader = {
  args: {
    title: en['browser.searchEngine'],
    description: 'DuckDuckGo',
    expanded: false,
    minHeight: 72,
  },
  render: args => <Header key={String(args.expanded)} {...args} />,
  async play(ctx) {
    const button = ctx.canvas.getByRole('button');
    await ctx.userEvent.click(button);
    await expect(button).toHaveAttribute(
      'aria-expanded',
      String(!ctx.args.expanded),
    );
    await ctx.userEvent.click(button);
    await check(ctx);
  },
};

function Choice({ selected, ...props }) {
  const [active, set] = useState(selected);
  return (
    <SettingsChoiceRow
      selected={active}
      onSelect={() => set(!active)}
      {...props}
    />
  );
}
export const ChoiceRow = {
  args: { label: 'DuckDuckGo', selected: true, divided: true, minHeight: 48 },
  render: args => <Choice key={String(args.selected)} {...args} />,
};

function Help({ title, copy }) {
  const [visible, toggle] = useState(false);
  return (
    <View>
      <DetailsTitle
        title={title}
        copy={copy}
        onDetailsPress={() => toggle(!visible)}
      />
      {visible && <Text variant="muted">{copy}</Text>}
    </View>
  );
}
export const Details = {
  args: {
    title: en['browser.searchEngine'],
    copy: en['browser.searchEngineHelp'],
    minHeight: 44,
  },
  render: args => <Help {...args} />,
  async play(ctx) {
    const button = ctx.canvas.getByRole('button');
    await ctx.userEvent.click(button);
    await expect(ctx.canvas.getByText(ctx.args.copy)).toBeVisible();
    await ctx.userEvent.click(button);
    await check(ctx);
  },
};

export const WarningBanner = {
  args: { message: initialHosts[0] + ' disconnected', minHeight: 36 },
  render: ({ message }) => (
    <View style={{ width: '100%', height: 36 }}>
      <FloatingWarningBanner
        top={0}
        icon={<WifiOff size={16} color={colors.warning} />}
        message={message}
      />
    </View>
  ),
};

export const LineNumbers = {
  args: { lines: 12, fontSize: 14 },
  argTypes: { lines: range(1, 100), fontSize: range(9, 24) },
  render: ({ lines, fontSize }) => (
    <LineNumberGutter
      content={'\n'.repeat(lines - 1)}
      style={{
        fontSize,
        lineHeight: fontSize + 6,
        fontFamily: 'HerdrTerminalMono',
      }}
    />
  ),
};

function Transfer({ file, percent, indeterminate }) {
  const [cancelled, cancel] = useState(false);
  return (
    <View style={{ width: '100%', backgroundColor: colors.ink }}>
      {cancelled ? (
        <Text style={{ color: colors.text }} onPress={() => cancel(false)}>
          Restart upload
        </Text>
      ) : (
        <ComposerUploadRows
          glass={false}
          uploads={
            new Map([
              [1, { name: file, percent: indeterminate ? undefined : percent }],
            ])
          }
          onCancel={() => cancel(true)}
        />
      )}
    </View>
  );
}
export const Upload = {
  args: {
    file: demoFolders['/home/dev/projects'][0] + '.zip',
    percent: 45,
    indeterminate: false,
    minHeight: 40,
  },
  argTypes: { percent: range(0, 100) },
  render: args => <Transfer {...args} />,
  async play(ctx) {
    const { canvas, userEvent } = ctx;
    await userEvent.click(canvas.getByRole('button'));
    await expect(canvas.queryByRole('progressbar')).toBeNull();
    await userEvent.click(canvas.getByText('Restart upload'));
    await expect(canvas.getByRole('progressbar')).toBeVisible();
    await check(ctx);
  },
};
