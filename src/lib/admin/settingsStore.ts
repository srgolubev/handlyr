import 'server-only';
import { HANDLYR_RULES } from './draftRules';
import { jsonFile } from './jsonFile';
import { emptyRules, type ProfileId, type Rules, type SavedRules, type Settings } from './rules';

const file = jsonFile<Partial<Settings>>('reply-settings.json', () => ({}));

const withDefaults = (saved: Partial<Settings>): Settings => ({
  handlyr: saved.handlyr ?? { current: HANDLYR_RULES },
  computer: saved.computer ?? { current: emptyRules() },
});

export const readSettings = async (): Promise<Settings> => withDefaults(await file.read());

export function saveRules(id: ProfileId, rules: Rules): Promise<SavedRules> {
  return file.locked(async () => {
    const saved = await file.read();
    const next: SavedRules = { current: rules, previous: withDefaults(saved)[id].current };
    await file.write({ ...saved, [id]: next });
    return next;
  });
}
