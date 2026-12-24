import { expect } from 'storybook/test';
import { useState } from 'react';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import { Text } from '@/src/components/ui/text';
import { AppFontScaleContext } from '@/src/hooks/useAppFontScale';

export default { title: 'Components/Controls' };

function Controls({ scale }) {
  const [name, edit] = useState('');
  const [saved, save] = useState('');
  return (
    <AppFontScaleContext.Provider value={scale}>
      <div style={{ display: 'grid', gap: 16, maxWidth: 340 }}>
        <Input
          accessibilityLabel="Name"
          placeholder="Name"
          value={name}
          onChangeText={edit}
          style={{ padding: 10, borderWidth: 1, borderRadius: 8, fontSize: 16 }}
        />
        <Button
          disabled={!name}
          onPress={() => save(name)}
          style={{
            backgroundColor: name ? '#25457c' : '#546277',
            padding: 12,
            borderRadius: 8,
          }}
        >
          <Text style={{ color: 'white', fontSize: 16 }}>Save</Text>
        </Button>
        <output>{saved}</output>
      </div>
    </AppFontScaleContext.Provider>
  );
}

export const Default = {
  render: Controls,
  args: { scale: 1 },
  async play({ canvas, canvasElement, userEvent, args }) {
    const field = canvas.getByRole('textbox', { name: 'Name' });
    const save = canvas.getByRole('button', { name: 'Save' });
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(field).toHaveStyle({ fontSize: args.scale * 16 + 'px' });
    await userEvent.type(field, 'Work');
    await userEvent.click(save);
    await expect(canvas.getByRole('status')).toHaveTextContent('Work');
    canvasElement.dataset.checked = 'true';
  },
};
export const LargeText = {
  render: Controls,
  play: Default.play,
  args: { scale: 1.5 },
};
