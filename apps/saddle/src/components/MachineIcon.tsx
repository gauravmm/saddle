import Cloud from 'lucide-react-native/icons/cloud';
import Cpu from 'lucide-react-native/icons/cpu';
import Database from 'lucide-react-native/icons/database';
import Globe from 'lucide-react-native/icons/globe';
import HardDrive from 'lucide-react-native/icons/hard-drive';
import House from 'lucide-react-native/icons/house';
import Laptop from 'lucide-react-native/icons/laptop';
import Monitor from 'lucide-react-native/icons/monitor';
import Rocket from 'lucide-react-native/icons/rocket';
import Server from 'lucide-react-native/icons/server';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { hapticPress } from './app-ui';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

const choices = [
  ['monitor', Monitor], ['laptop', Laptop], ['server', Server], ['cloud', Cloud],
  ['database', Database], ['drive', HardDrive], ['cpu', Cpu], ['globe', Globe],
  ['home', House], ['rocket', Rocket],
] as const;

function choice(value?: string) {
  return choices.find(([name]) => name === value) ?? choices[0];
}

export function MachineIcon({ value }: { value?: string }) {
  return <Icon as={choice(value)[1]} size={17} />;
}

export function MachineIconPicker({ value, onChange }: {
  value?: string;
  onChange: (name: string) => void;
}) {
  const { t } = useTranslation();
  const selected = choice(value)[0];
  return (
    <View className="mt-2">
      <Text className="mb-1.5 text-xs font-medium text-muted-foreground">
        {t('connection.machineIcon')}
      </Text>
      <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-1">
        {choices.map(([name, glyph]) => (
          <Button
            key={name}
            accessibilityRole="radio"
            accessibilityLabel={t(`machineIcon.${name}`)}
            accessibilityState={{ checked: name === selected }}
            className="size-12 rounded-full px-0"
            size="content"
            variant={name === selected ? 'default' : 'ghost'}
            onPress={hapticPress(() => onChange(name))}
          >
            <Icon as={glyph} size={20} />
          </Button>
        ))}
      </View>
    </View>
  );
}
