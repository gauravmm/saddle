import { useState } from 'react';
import { View } from 'react-native';
import { expect, within } from 'storybook/test';
import Globe from 'lucide-react-native/icons/globe';
import { CollapsibleSectionCard } from '@/src/components/CollapsibleSectionCard';
import { SettingsChoiceRow } from '@/src/components/SettingsChoiceRow';
import { TerminalSearchBar } from '@/src/components/TerminalSearchBar';
import { TerminalSlashCommands } from '@/src/components/TerminalSlashCommands';
import { AnsiOutput } from '@/src/components/AnsiOutput';
import { FloatingWarningBanner } from '@/src/components/FloatingWarningBanner';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import { Text } from '@/src/components/ui/text';
import { colors } from '@/src/theme';
import { agents, tasksByHost, initialHosts } from '@/src/stories/journeySeed';
import { BROWSER_SEARCH_ENGINES } from '@/src/browser/search';
import { en } from '@/src/locales/en';
import { lab, check, choice, range } from './ComponentLab';

export default { title: 'Components/Composite', ...lab, play: check };

const engines = BROWSER_SEARCH_ENGINES.map(engine => engine.label);
function Preferences({ engine, expanded }) {
  const [current, set] = useState(engine);
  const [open, toggle] = useState(expanded);
  return (
    <CollapsibleSectionCard
      className="w-full"
      title={en['browser.searchEngine']}
      icon={Globe}
      description={current}
      expanded={open}
      onToggle={() => toggle(!open)}
    >
      {engines.map((label, index) => (
        <SettingsChoiceRow
          key={label}
          label={label}
          divided={index > 0}
          selected={current === label}
          onSelect={() => set(label)}
        />
      ))}
    </CollapsibleSectionCard>
  );
}
export const SettingsCard = {
  args: { engine: engines[0], expanded: true, minHeight: 72 },
  argTypes: { engine: choice(engines) },
  render: args => <Preferences key={args.engine + args.expanded} {...args} />,
  async play(ctx) {
    const { userEvent } = ctx;
    const canvas = within(ctx.canvas.getByTestId('specimen'));
    await userEvent.click(canvas.getByText(engines[1]));
    const header = canvas.getByRole('button', {
      name: en['browser.searchEngine'],
    });
    await userEvent.click(header);
    await expect(canvas.queryByText(engines[0])).toBeNull();
    await expect(canvas.getByText(engines[1])).toBeVisible();
    await userEvent.click(header);
    await userEvent.click(canvas.getByText(engines[0]));
    await check(ctx);
  },
};

function Composer({ draft, agent }) {
  const [value, set] = useState(draft);
  return (
    <View style={{ width: '100%', backgroundColor: colors.ink, padding: 8 }}>
      <TerminalSlashCommands agent={agent} draft={value} onSelect={set} />
      <Input
        value={value}
        accessibilityLabel="Draft"
        style={{ fontSize: 16, lineHeight: 20 }}
        onChangeText={set}
      />
    </View>
  );
}
export const SlashCommands = {
  args: { agent: agents[0], draft: '/m', minHeight: 44 },
  argTypes: { agent: choice(agents) },
  render: args => <Composer key={args.draft} {...args} />,
  async play(ctx) {
    const { canvas, userEvent } = ctx;
    const input = canvas.getByRole('textbox');
    await expect(input).toHaveStyle({ fontSize: ctx.args.scale * 16 + 'px' });
    await userEvent.click(canvas.getByRole('button', { name: '/model' }));
    await expect(input).toHaveValue('/model');
    await userEvent.clear(input);
    await userEvent.type(input, ctx.args.draft);
    await check(ctx);
  },
};

function Search({ initialQuery, error }) {
  const [query, edit] = useState(initialQuery);
  const [selected, select] = useState(0);
  const [open, toggle] = useState(true);
  const matches = Object.values(tasksByHost)
    .flat()
    .flatMap(([space, label]) => {
      const line = space + ' · ' + label;
      const at = line.toLowerCase().indexOf(query.toLowerCase());
      if (at < 0 || error) return [];
      return [
        {
          before: line.slice(0, at),
          matched: line.slice(at, at + query.length),
          after: line.slice(at + query.length),
          leading: false,
          trailing: false,
        },
      ];
    });
  return (
    <View style={{ width: '100%' }}>
      {open ? (
        <TerminalSearchBar
          onClose={() => toggle(false)}
          search={{
            query,
            setQuery: value => {
              edit(value);
              select(0);
            },
            ready: true,
            error,
            results: { matches, selected, truncated: false },
            select,
            navigate: back => {
              if (matches.length)
                select(
                  (selected + matches.length + (back ? -1 : 1)) %
                    matches.length,
                );
            },
          }}
        />
      ) : (
        <Button onPress={() => toggle(true)}>
          <Text>Search terminal</Text>
        </Button>
      )}
    </View>
  );
}
export const TerminalSearch = {
  args: { initialQuery: 'e', error: false, width: 384, minHeight: 40 },
  render: args => <Search key={args.initialQuery + args.error} {...args} />,
  async play(ctx) {
    const { canvas, userEvent } = ctx;
    await userEvent.click(canvas.getByRole('button', { name: 'Next match' }));
    await expect(canvas.getByText(/^2 \/ /)).toBeVisible();
    await userEvent.click(
      canvas.getByRole('button', { name: 'Previous match' }),
    );
    await check(ctx);
  },
};

export const TerminalOutput = {
  args: {
    host: initialHosts[0],
    height: 160,
    disconnected: true,
    message: tasksByHost.cherusci[0][1],
  },
  argTypes: { host: choice(initialHosts), height: range(64, 400, 8) },
  render: ({ host, height, disconnected, message }) => (
    <View style={{ height, width: '100%' }}>
      <AnsiOutput
        value={`\x1b[32m${host}\x1b[0m $ echo "${message}"\n${message}\n$ `}
      />
      {disconnected && (
        <FloatingWarningBanner top={0} message={host + ' disconnected'} />
      )}
    </View>
  ),
};
