'use client';

import { remembered } from './remembered';

// Whether Russian translations are shown.
export const { useValue: useTranslation, set: setTranslation } = remembered('handlyr-translate');
