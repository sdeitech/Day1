import { createClinicStore } from './clinicStore.js';
import { createFlowerStore } from './flowerStore.js';

export function createStores({ now, config }) {
  return {
    clinic: createClinicStore({ now, config }),
    flowers: createFlowerStore({ now, config }),
    outbox: [], // messages that would be sent (nothing is sent from this project)
    tickets: [], // hand-offs to staff
  };
}
