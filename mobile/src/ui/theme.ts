import { useColorScheme } from 'react-native';
import type { Tone } from '../lib/format';

export type Colors = {
  bg: string; surface: string; surfaceAlt: string; ink: string; muted: string; line: string;
  primary: string; primaryInk: string; primarySoft: string;
  danger: string; dangerSoft: string; warning: string; warningSoft: string; success: string; successSoft: string; info: string; infoSoft: string;
  neutralSoft: string; overlay: string;
};

const light: Colors = {
  bg: '#F4F6F8', surface: '#FFFFFF', surfaceAlt: '#EEF2F5', ink: '#0F2A43', muted: '#5B6B7C', line: '#DDE3EA',
  primary: '#0E7C66', primaryInk: '#FFFFFF', primarySoft: '#E3F3EF',
  danger: '#B83227', dangerSoft: '#FBE9E7', warning: '#9A6200', warningSoft: '#FFF3D6', success: '#17794B', successSoft: '#E1F4EA', info: '#1F5FBF', infoSoft: '#E4EEFB',
  neutralSoft: '#E8ECF0', overlay: 'rgba(15,42,67,0.45)',
};

const dark: Colors = {
  bg: '#0C1620', surface: '#142230', surfaceAlt: '#1B2E40', ink: '#EAF1F7', muted: '#9DB0C2', line: '#26394B',
  primary: '#3CC3A5', primaryInk: '#06231C', primarySoft: '#173A33',
  danger: '#FF8A7E', dangerSoft: '#3A1B18', warning: '#F2B84B', warningSoft: '#3A2D10', success: '#5FD39B', successSoft: '#143427', info: '#7DB0FF', infoSoft: '#16294A',
  neutralSoft: '#22364A', overlay: 'rgba(0,0,0,0.6)',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

export function useTheme() {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';
  return { c: isDark ? dark : light, isDark, space, radius };
}

export function toneColors(c: Colors, tone: Tone = 'neutral'): { bg: string; fg: string } {
  switch (tone) {
    case 'success': return { bg: c.successSoft, fg: c.success };
    case 'warning': return { bg: c.warningSoft, fg: c.warning };
    case 'danger': return { bg: c.dangerSoft, fg: c.danger };
    case 'info': return { bg: c.infoSoft, fg: c.info };
    default: return { bg: c.neutralSoft, fg: c.muted };
  }
}
