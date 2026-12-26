import 'server-only';
import { jsonFile } from './jsonFile';
import { parseTheme, type Theme } from './theme';

// One choice for every device: the home screen app and Safari don't share cookies.
const file = jsonFile<{ theme?: Theme }>('appearance.json', () => ({}));

export const readTheme = async (): Promise<Theme> => parseTheme((await file.read()).theme) ?? 'light';
export const saveTheme = (theme: Theme): Promise<void> => file.locked(() => file.write({ theme }));
