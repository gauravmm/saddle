import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Text } from '../components/ui/text';

export function BrowserStartPage() {
  const { t } = useTranslation();
  return (
    <View className="flex-1 bg-background px-5 pt-12">
      <Text className="text-3xl font-semibold">Saddle</Text>
      <Text className="mt-2 text-muted-foreground">{t('browser.startPrompt')}</Text>
    </View>
  );
}
