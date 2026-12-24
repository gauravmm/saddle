/* eslint-env browser */
import { Icon } from '@/src/components/ui/icon';
import Check from 'lucide-react-native/icons/check';
import Terminal from 'lucide-react-native/icons/terminal';
import Settings from 'lucide-react-native/icons/settings';
import Plus from 'lucide-react-native/icons/plus';
import { useLayoutEffect, useRef, useState } from 'react';
import { expect, waitFor } from 'storybook/test';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Switch } from '@/src/components/ui/switch';
import { Text } from '@/src/components/ui/text';
import '@/global.css';
import './fonts.css';
import interLicense from '@/assets/gui-fonts/OFL.txt?url';
import monoLicense from '@/assets/terminal-fonts/OFL.txt?url';

function measure(node) {
  const rect = node.getBoundingClientRect();
  const css = getComputedStyle(node);
  return {
    width: Math.round(rect.width * 10) / 10,
    height: Math.round(rect.height * 10) / 10,
    padding: css.padding,
    radius: css.borderRadius,
    font: getComputedStyle(node.querySelector('[dir]') ?? node).fontSize,
    clipped:
      rect.width > node.parentElement.clientWidth ||
      node.scrollWidth > node.clientWidth ||
      node.scrollHeight > node.clientHeight,
  };
}

function MeasurementFrame({ children, width, minWidth, minHeight, dark }) {
  const frame = useRef();
  const [box, show] = useState();
  useLayoutEffect(() => {
    const element = frame.current.firstElementChild;
    const update = () => show(measure(element));
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, [children, width, dark]);
  const pass =
    box && box.width >= minWidth && box.height >= minHeight && !box.clipped;
  return (
    <article
      id="component-lab"
      className={dark ? 'dark' : ''}
      style={{ font: '14px/1.5 system-ui', maxWidth: 700 }}
    >
      <div
        style={{
          background: 'hsl(var(--background))',
          padding: 24,
          borderRadius: 16,
          overflow: 'auto',
        }}
      >
        <div
          style={{
            width,
            display: 'flex',
            outline: '1px dashed #7d899a',
            outlineOffset: 5,
          }}
          ref={frame}
        >
          {children}
        </div>
      </div>
      {box && (
        <>
          <h3>
            {box.width} × {box.height} CSS px
          </h3>
          <div>
            Padding {box.padding}　·　Radius {box.radius}　·　Font {box.font}
          </div>
          <output style={{ color: pass ? '#146841' : '#b3251b' }}>
            {pass ? 'Pass' : 'Check size'} · minimum {minWidth} × {minHeight}
            {box.clipped && ' · content overflows'}
          </output>
          <p>
            Use Controls to adjust the available width, theme, component props
            and size limits. The dashed line marks the available space.
          </p>
          <details>
            <summary>Fonts and native rendering</summary>
            <p>
              Android and the measurement examples use bundled{' '}
              <a href={interLicense}>Inter</a>. Native iOS uses the UIKit system
              font. The iOS preview requests the Apple system font and falls
              back to the browser’s system font on other platforms. Terminal and
              pane subtitles use <a href={monoLicense}>JetBrains Mono</a>. Font
              metrics and rasterization can differ. Use native captures to
              verify device output.
            </p>
          </details>
        </>
      )}
    </article>
  );
}

const range = (min, max, step = 1) => ({
  control: { type: 'range', min, max, step },
});
const choice = options => ({ control: 'select', options });

export default {
  title: 'Components/Measurements',
  args: { dark: false, width: 320, minWidth: 0, minHeight: 0 },
  argTypes: {
    width: range(80, 640, 4),
    minWidth: range(0, 320),
    minHeight: range(0, 120),
  },
  decorators: [
    (Story, { args }) => (
      <MeasurementFrame {...args}>
        <Story />
      </MeasurementFrame>
    ),
  ],
  async play({ canvas, canvasElement, args, userEvent }) {
    const size = canvas.getByRole('status');
    await waitFor(() => expect(size).toHaveTextContent('Pass'));
    const toggle = canvas.queryByRole('switch');
    if (toggle && !args.disabled) {
      await userEvent.click(toggle);
      await expect(toggle).toHaveAttribute(
        'aria-checked',
        String(!args.checked),
      );
      await userEvent.click(toggle);
    }
    canvasElement.dataset.checked = 'true';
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
