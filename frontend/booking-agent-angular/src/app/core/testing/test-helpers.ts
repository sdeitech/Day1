import { StoredSession, TokenStorage } from '../auth/token-storage';
import { UserDto } from '../models/api.models';

export class MemoryTokenStorage extends TokenStorage {
  value: StoredSession | null = null;
  read(): StoredSession | null {
    return this.value;
  }
  write(s: StoredSession): void {
    this.value = s;
  }
  clear(): void {
    this.value = null;
  }
}

export const TEST_USER: UserDto = {
  id: 'u1',
  email: 'demo@bookingagent.local',
  fullName: 'Demo User',
  phone: null,
  role: 'User',
  timeZoneId: 'UTC',
  defaultAddress: null,
  defaultPostalCode: null,
};

export function futureIso(ms = 3_600_000): string {
  return new Date(Date.now() + ms).toISOString();
}
