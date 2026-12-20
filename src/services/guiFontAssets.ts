import { chatCjkFontFamily, guiFontFamilies } from '../lib/guiFonts';
import { bundledAsset } from '../lib/bundledAsset';
import { chatCjkFontAsset } from './chatFontAsset';
import { terminalFontFamily } from '../lib/terminalFonts';

export const guiFontAssets = {
  [chatCjkFontFamily]: chatCjkFontAsset,
  [guiFontFamilies.regular]: bundledAsset(require('../../assets/gui-fonts/Inter-Regular.ttf')),
  [guiFontFamilies.medium]: bundledAsset(require('../../assets/gui-fonts/Inter-Medium.ttf')),
  [guiFontFamilies.semiBold]: bundledAsset(require('../../assets/gui-fonts/Inter-SemiBold.ttf')),
  [guiFontFamilies.bold]: bundledAsset(require('../../assets/gui-fonts/Inter-Bold.ttf')),
  [guiFontFamilies.extraBold]: bundledAsset(require('../../assets/gui-fonts/Inter-ExtraBold.ttf')),
  [guiFontFamilies.black]: bundledAsset(require('../../assets/gui-fonts/Inter-Black.ttf')),
  [terminalFontFamily]: bundledAsset(require('../../assets/terminal-fonts/JetBrainsMono-Regular.ttf')),
};
