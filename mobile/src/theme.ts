export interface ThemeColors {
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  crimson: string;
  crimsonSoft: string;
  crimsonBorder: string;
  emerald: string;
  emeraldSoft: string;
  emeraldBorder: string;
  amber: string;
  amberSoft: string;
  amberBorder: string;
  slate: string;
  modalOverlay: string;
}

export const LIGHT_COLORS: ThemeColors = {
  bg: '#FAFAFA',
  surface: '#FFFFFF',
  surfaceMuted: '#F3F4F6',
  border: '#E5E7EB',
  text: '#111827',
  textSecondary: '#6B7280',
  textMuted: '#9CA3AF',
  crimson: '#E11D48',
  crimsonSoft: '#FFF1F2',
  crimsonBorder: '#FECDD3',
  emerald: '#059669',
  emeraldSoft: '#ECFDF5',
  emeraldBorder: '#A7F3D0',
  amber: '#D97706',
  amberSoft: '#FFFBEB',
  amberBorder: '#FDE68A',
  slate: '#334155',
  modalOverlay: 'rgba(17, 24, 39, 0.45)',
};

export const DARK_COLORS: ThemeColors = {
  bg: '#0B0F17',
  surface: '#131A26',
  surfaceMuted: '#1C2536',
  border: '#263144',
  text: '#F9FAFB',
  textSecondary: '#9CA3AF',
  textMuted: '#6B7280',
  crimson: '#F43F5E',
  crimsonSoft: '#2A121B',
  crimsonBorder: '#6B1D34',
  emerald: '#10B981',
  emeraldSoft: '#0D2921',
  emeraldBorder: '#134E3A',
  amber: '#F59E0B',
  amberSoft: '#2A200D',
  amberBorder: '#5C4312',
  slate: '#CBD5E1',
  modalOverlay: 'rgba(0, 0, 0, 0.7)',
};

export const RADIUS = {
  sm: 10,
  md: 16,
  lg: 22,
  pill: 999,
};
