import 'server-only';
import { HANDLYR_RULES } from './draftRules';
import { jsonFile } from './jsonFile';
import { emptyRules, withRule, type ProfileId, type Rules, type SavedRules, type Settings } from './rules';

const file = jsonFile<Partial<Settings>>('reply-settings.json', () => ({}));

const withDefaults = (saved: Partial<Settings>): Settings => ({
  handlyr: saved.handlyr ?? { current: HANDLYR_RULES },
  computer: saved.computer ?? { current: emptyRules() },
});

export const readSettings = async (): Promise<Settings> => withDefaults(await file.read());

function change(id: ProfileId, edit: (now: SavedRules) => SavedRules): Promise<SavedRules> {
  return file.locked(async () => {
    const saved = await file.read();
    const next = edit(withDefaults(saved)[id]);
    await file.write({ ...saved, [id]: next });
    return next;
  });
}

export const saveRules = (id: ProfileId, rules: Rules) => change(id, (now) => ({ ...now, current: rules, previous: now.current }));
/** Keeps the owner's wish from a chat as a rule. False when there is no room left. */
export async function addRule(id: ProfileId, text: string): Promise<boolean> {
  let fits = true;
  await change(id, (now) => {
    const rules = withRule(now.current, text);
    fits = rules !== null;
    return rules && rules !== now.current ? { ...now, current: rules, previous: now.current } : now;
  });
  return fits;
}
export const setTrial = (id: ProfileId, trial: boolean) => change(id, (now) => ({ ...now, trial }));
export const setAuto = (id: ProfileId, on: boolean) => change(id, (now) => ({ ...now, autoSince: on ? new Date().toISOString() : undefined }));
