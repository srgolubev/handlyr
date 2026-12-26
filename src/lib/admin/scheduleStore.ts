import 'server-only';
import { jsonFile } from './jsonFile';
import { DEFAULT_SCHEDULE, type Schedule } from './schedule';

const file = jsonFile<Partial<Schedule>>('schedule.json', () => ({}));

export const readSchedule = async (): Promise<Schedule> => ({ ...DEFAULT_SCHEDULE, ...(await file.read()) });

export const saveSchedule = (s: Schedule): Promise<Schedule> => file.locked(async () => {
  await file.write(s);
  return s;
});
