/** How the admin looks. Shared by the server and the settings page. */
export const THEMES = [
  { id: 'light', name: 'Светлая' },
  { id: 'dark', name: 'Тёмная' },
  { id: 'auto', name: 'Как на устройстве' },
] as const;
export type Theme = (typeof THEMES)[number]['id'];

export const parseTheme = (v: unknown): Theme | undefined => THEMES.find((t) => t.id === v)?.id;
