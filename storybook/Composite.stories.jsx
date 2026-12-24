import { AgentActionsContent } from '@/src/components/AgentActionsPopup';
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

const previewSession = 'd8de9e16-3723-44ae-b10f-02528dcec597';
function Actions({ shell, editable, busy }) {
  const [pinned, pin] = useState(false);
  const [action, select] = useState('');
  const [space, label] = tasksByHost.cherusci[2];
  if (action === 'confirm')
    return (
      <View className="w-full gap-3 rounded-t-[28px] bg-card px-5 py-4">
        <Text accessibilityRole="header">{en['herd.closeWorkspaceTitle']}</Text>
        <Text>{en['herd.closeSpaceCopy'].replace('{{space}}', space)}</Text>
        <Button variant="outline" onPress={() => select('')}>
          <Text>{en['common.cancel']}</Text>
        </Button>
        <Button variant="destructive" onPress={() => select('Space closed')}>
          <Text>{en['herd.closeSpace']}</Text>
        </Button>
      </View>
    );
  if (action)
    return (
      <Button onPress={() => select('')}>
        <Text>{action} · Reopen sheet</Text>
      </Button>
    );
  return (
    <View className="w-full rounded-t-[28px] bg-card px-5 py-4">
      <AgentActionsContent
        visible
        busy={busy}
        label={shell ? 'Terminal' : label}
        kind={shell ? undefined : 'codex'}
        agentName={shell ? 'Shell' : 'Codex'}
        context={[shell ? 'Shell' : 'Codex', space, initialHosts[0]].join(
          ' · ',
        )}
        preference={shell ? undefined : { sessionId: previewSession }}
        corePinned={pinned}
        onPinChange={pin}
        onMarkUnread={() => select('Mark unread')}
        onEditSpace={editable ? () => select('Edit space') : undefined}
        onCloseSpace={editable ? () => select('confirm') : undefined}
        onCopy={() => select('New Codex')}
        onRestart={() => select('Restart agent')}
        onClose={() => select('Closed')}
      />
    </View>
  );
}
export const AgentActions = {
  args: { shell: false, editable: true, busy: false, width: 384 },
  render: args => <Actions key={String(args.shell)} {...args} />,
  async play(ctx) {
    const ui = within(ctx.canvas.getByTestId('specimen'));
    if (ctx.args.shell) {
      await expect(ui.getByText('Pin pane')).toBeVisible();
      await expect(ui.queryByText('Mark unread')).toBeNull();
      await expect(ui.queryByText('Session details')).toBeNull();
      await expect(ui.queryByText('Restart agent')).toBeNull();
    } else if (!ctx.args.busy) {
      await expect(ui.queryByText(previewSession)).toBeNull();
      await expect(ui.getByText('New Codex in this folder…')).toBeVisible();
      const details = ui.getByText('Session details');
      await ctx.userEvent.click(details);
      await expect(ui.getByText(previewSession)).toBeVisible();
      await ctx.userEvent.click(details);
      await expect(ui.queryByText(previewSession)).toBeNull();
      const toggle = ui.getByRole('switch');
      await ctx.userEvent.click(toggle);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await ctx.userEvent.click(toggle);
      await ctx.userEvent.click(ui.getByRole('heading'));
    }
    if (ctx.args.editable) {
      await expect(ui.getByText('Edit space')).toBeVisible();
      const close = ui.getByRole('button', { name: 'Close space' });
      await expect(close).toBeVisible();
      if (!ctx.args.busy) {
        await ctx.userEvent.click(close);
        await expect(ui.getByText('Close space?')).toBeVisible();
        await ctx.userEvent.click(ui.getByText('Cancel'));
        await expect(ui.getByText('Edit space')).toBeVisible();
      }
    } else await expect(ui.queryByText('Close space')).toBeNull();
    await check(ctx);
  },
};
