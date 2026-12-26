import 'server-only';
import { jsonFile } from './jsonFile';
import { DEFAULT_SCHEDULE, type Schedule } from './schedule';

const file = jsonFile<Schedule>('schedule.json', () => DEFAULT_SCHEDULE);

export const readSchedule = (): Promise<Schedule> => file.read();

export const saveSchedule = (s: Schedule): Promise<Schedule> => file.locked(async () => {
  await file.write(s);
  return s;
});
