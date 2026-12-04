import { describe, expect, it } from 'vitest';
import type { AppData, CategoryId, Expense } from '../lib/types';
import { emptyData, reducer, sanitize, type Action } from '../state/reducer';
import { toBackupJSON } from '../lib/backup';
import { pendingCount, runSync } from './engine';
import type { ExpenseRow, MessageRow, ProfileRow, Remote } from './remote';

/** A stand-in for the database with the same rules: its own clock, soft deletes, one profile row. */
class FakeServer {
  expenses = new Map<string, ExpenseRow>();
  messages = new Map<string, MessageRow>();
  profile: ProfileRow | null = null;
  online = true;
  calls: string[] = [];
  private clock = Date.parse('2026-12-04T10:00:00Z');

  private now(): string {
    this.clock += 1_000;
    return new Date(this.clock).toISOString();
  }

  /** Lets time pass, so a later sync's overlap window no longer covers older rows. */
  wait(ms: number): void {
    this.clock += ms;
  }

  remote(): Remote {
    const guard = (name: string) => {
      this.calls.push(name);
      if (!this.online) throw new Error('offline');
    };
    const after = (since: string | null) => (row: { updated_at: string }) =>
      since === null || Date.parse(row.updated_at) > Date.parse(since);
    return {
      upsertExpenses: async (rows) => {
        guard(`upsertExpenses:${rows.length}`);
        for (const row of rows) this.expenses.set(row.id, { ...row, updated_at: this.now() });
      },
      deleteExpenses: async (ids) => {
        guard(`deleteExpenses:${ids.length}`);
        for (const id of ids) {
          const row = this.expenses.get(id);
          if (row) this.expenses.set(id, { ...row, deleted_at: this.now(), updated_at: this.now() });
        }
      },
      pullExpenses: async (since) => {
        guard('pullExpenses');
        const rows = [...this.expenses.values()].filter(after(since));
        this.calls.push(`pulledExpenses:${rows.length}`);
        return rows;
      },
      listExpenseIds: async () => {
        guard('listExpenseIds');
        return [...this.expenses.values()].filter((row) => row.deleted_at === null).map((row) => row.id);
      },
      upsertMessages: async (rows) => {
        guard(`upsertMessages:${rows.length}`);
        for (const row of rows) this.messages.set(row.id, { ...row, updated_at: this.now() });
      },
      pullMessages: async (since, limit) => {
        guard('pullMessages');
        const rows = [...this.messages.values()];
        if (since !== null) return rows.filter(after(since));
        return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
      },
      pullProfile: async () => {
        guard('pullProfile');
        return this.profile;
      },
      pushProfile: async (profile) => {
        guard('pushProfile');
        this.profile = { ...profile, updated_at: this.now() };
        return this.profile.updated_at;
      },
      eraseAll: async () => {
        guard('eraseAll');
        for (const [id, row] of this.expenses) this.expenses.set(id, { ...row, deleted_at: this.now(), updated_at: this.now() });
        for (const [id, row] of this.messages) this.messages.set(id, { ...row, deleted_at: this.now(), updated_at: this.now() });
      },
    };
  }
}

let seq = 0;

/** One phone or laptop: its own copy of the book, driven through the real reducer. */
class Device {
  state: AppData = emptyData();
  constructor(private server: FakeServer) {}

  do(action: Action): void {
    this.state = reducer(this.state, action);
  }

  signIn(userId = 'user-1'): this {
    this.do({ type: 'syncLinked', userId });
    return this;
  }

  log(note: string, amount: number, category: CategoryId = 'food'): Expense {
    seq += 1;
    const expense: Expense = { id: `e${seq}`, amount, note, category, date: '2026-12-04', createdAt: 1_000 + seq };
    this.do({
      type: 'log',
      expenses: [expense],
      message: { id: `m${seq}`, at: 1_000 + seq, role: 'app', kind: 'entries', expenseIds: [expense.id], logged: true },
    });
    return expense;
  }

  async sync(checkRemoved = false): Promise<void> {
    const result = await runSync(this.state, this.server.remote(), { checkRemoved });
    this.do({ type: 'syncApplied', result, at: 42 });
  }

  notes(): string[] {
    return this.state.expenses.map((e) => e.note).sort();
  }

  get pending(): number {
    return pendingCount(this.state.sync);
  }
}

describe('before an account is linked', () => {
  it('tracks nothing', () => {
    const device = new Device(new FakeServer());
    device.log('Coffee', 150);
    expect(device.pending).toBe(0);
    expect(device.state.sync.userId).toBeNull();
  });
});

describe('first sign-in', () => {
  it('uploads the book that was already on the device', async () => {
    const server = new FakeServer();
    const phone = new Device(server);
    phone.log('Coffee', 150);
    phone.log('Auto', 80, 'transport');
    phone.signIn();
    expect(phone.pending).toBe(4); // two expenses and their two chat messages

    await phone.sync();
    expect(phone.pending).toBe(0);
    expect(server.expenses.size).toBe(2);
    expect(server.messages.size).toBe(2);
    expect(server.profile?.settings).toMatchObject({ weekStart: 1, monthlyBudget: null });
    expect(phone.state.sync.lastSyncedAt).toBe(42);
    expect(server.expenses.get(phone.state.expenses[0].id)).toMatchObject({ note: 'Coffee', amount: 150, method: null, deleted_at: null });
  });

  it('gives a new device the whole book, chat included, in order', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    phone.log('Coffee', 150);
    phone.log('Auto', 80);
    await phone.sync();

    const laptop = new Device(server).signIn();
    await laptop.sync();
    expect(laptop.notes()).toEqual(['Auto', 'Coffee']);
    expect(laptop.state.messages.map((m) => m.id)).toEqual(phone.state.messages.map((m) => m.id));
    expect(laptop.pending).toBe(0);
  });

  it('merges two devices that each had a book', async () => {
    const server = new FakeServer();
    const phone = new Device(server);
    const laptop = new Device(server);
    phone.log('Coffee', 150);
    laptop.log('Rent', 18500, 'home');
    phone.signIn();
    laptop.signIn();
    await phone.sync();
    await laptop.sync();
    await phone.sync();
    expect(phone.notes()).toEqual(['Coffee', 'Rent']);
    expect(laptop.notes()).toEqual(['Coffee', 'Rent']);
  });

  it('adopts the account’s settings instead of overwriting them with a new device’s defaults', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    phone.do({ type: 'settings', patch: { monthlyBudget: 45000, currency: 'USD' } });
    await phone.sync();

    const laptop = new Device(server);
    laptop.do({ type: 'settings', patch: { apiKey: 'sk-laptop', theme: 'dark' } });
    laptop.signIn();
    await laptop.sync();
    expect(laptop.state.settings).toMatchObject({ monthlyBudget: 45000, currency: 'USD', apiKey: 'sk-laptop', theme: 'dark' });
    expect(server.profile?.settings).toMatchObject({ monthlyBudget: 45000, currency: 'USD' });
    expect(JSON.stringify(server.profile)).not.toContain('sk-laptop');
  });

  it('keeps what each side had learned about categories', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    const sharma = phone.log('Sharma ji', 500, 'other');
    phone.do({ type: 'updateExpense', expense: { ...sharma, category: 'home' } });
    await phone.sync();

    const laptop = new Device(server);
    const gym = laptop.log('Cult', 900, 'other');
    laptop.do({ type: 'updateExpense', expense: { ...gym, category: 'health' } });
    laptop.signIn();
    await laptop.sync(); // takes the account's settings, notices it knows something extra
    expect(laptop.state.learned).toEqual({ 'sharma ji': 'home', cult: 'health' });
    await laptop.sync(); // sends the union up
    await phone.sync();
    expect(phone.state.learned).toEqual({ 'sharma ji': 'home', cult: 'health' });
  });
});

describe('ongoing sync between two devices', () => {
  async function pair() {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    const laptop = new Device(server).signIn();
    const coffee = phone.log('Coffee', 150);
    await phone.sync();
    await laptop.sync();
    return { server, phone, laptop, coffee };
  }

  it('carries an edit across', async () => {
    const { phone, laptop, coffee } = await pair();
    phone.do({ type: 'updateExpense', expense: { ...coffee, amount: 180, note: 'Coffee and cake' } });
    await phone.sync();
    await laptop.sync();
    expect(laptop.state.expenses[0]).toMatchObject({ amount: 180, note: 'Coffee and cake' });
  });

  it('carries a delete across', async () => {
    const { server, phone, laptop, coffee } = await pair();
    phone.do({ type: 'deleteExpenses', ids: [coffee.id] });
    expect(phone.pending).toBe(1);
    await phone.sync();
    expect(server.expenses.get(coffee.id)?.deleted_at).not.toBeNull();
    await laptop.sync();
    expect(laptop.state.expenses).toEqual([]);
  });

  it('never uploads an expense that was logged and deleted before syncing', async () => {
    const { server, phone } = await pair();
    const oops = phone.log('Oops', 999);
    phone.do({ type: 'deleteExpenses', ids: [oops.id] });
    await phone.sync();
    expect(server.expenses.has(oops.id)).toBe(false);
    expect(phone.pending).toBe(0);
  });

  it('keeps a local change that is still waiting when older data comes down', async () => {
    const { phone, laptop, coffee } = await pair();
    laptop.do({ type: 'updateExpense', expense: { ...coffee, amount: 200 } });
    await laptop.sync();
    // The phone edits the same expense before it has heard about the laptop's change.
    phone.do({ type: 'updateExpense', expense: { ...coffee, amount: 175 } });
    await phone.sync(); // uploads 175 first, so the phone's later upload wins
    await laptop.sync();
    expect(phone.state.expenses[0].amount).toBe(175);
    expect(laptop.state.expenses[0].amount).toBe(175);
  });

  it('does not lose a change made while a sync is in flight', async () => {
    const { server, phone, laptop, coffee } = await pair();
    phone.do({ type: 'updateExpense', expense: { ...coffee, amount: 160 } });
    const inFlight = runSync(phone.state, server.remote()); // reads the book with amount 160
    phone.do({ type: 'updateExpense', expense: { ...coffee, amount: 170 } }); // typed during the upload
    phone.do({ type: 'syncApplied', result: await inFlight, at: 1 });
    expect(phone.state.expenses[0].amount).toBe(170);
    expect(phone.pending).toBe(1); // still waiting: the 170 has not gone up
    await phone.sync();
    await laptop.sync();
    expect(laptop.state.expenses[0].amount).toBe(170);
  });

  it('lets an edit bring back an expense another device deleted', async () => {
    const { phone, laptop, coffee } = await pair();
    phone.do({ type: 'deleteExpenses', ids: [coffee.id] });
    await phone.sync();
    laptop.do({ type: 'updateExpense', expense: { ...coffee, amount: 155 } }); // has not synced yet
    await laptop.sync();
    await phone.sync();
    expect(phone.state.expenses).toHaveLength(1);
    expect(phone.state.expenses[0].amount).toBe(155);
  });

  it('carries a budget change across but leaves device-only settings alone', async () => {
    const { server, phone, laptop } = await pair();
    laptop.do({ type: 'settings', patch: { theme: 'dark' } });
    expect(laptop.pending).toBe(0); // the theme never leaves the device
    phone.do({ type: 'settings', patch: { monthlyBudget: 30000 } });
    expect(phone.pending).toBe(1);
    await phone.sync();
    await laptop.sync();
    expect(laptop.state.settings).toMatchObject({ monthlyBudget: 30000, theme: 'dark' });
    expect(server.profile?.settings).toEqual({ currency: phone.state.settings.currency, weekStart: 1, monthlyBudget: 30000 });
  });

  it('downloads only what changed since the last sync', async () => {
    const { server, phone, laptop } = await pair();
    for (let i = 0; i < 5; i++) phone.log(`Item ${i}`, 10 + i);
    await phone.sync();
    await laptop.sync();
    server.wait(60_000);
    phone.log('One more', 5);
    await phone.sync();
    server.calls = [];
    await laptop.sync();
    // The new row, plus at most the couple re-read from the overlap window: not all seven.
    const pulled = Number(server.calls.find((c) => c.startsWith('pulledExpenses:'))?.split(':')[1]);
    expect(pulled).toBeGreaterThanOrEqual(1);
    expect(pulled).toBeLessThanOrEqual(3);
    expect(laptop.notes()).toHaveLength(7);
  });

  it('does not touch the book when a sync brings nothing new', async () => {
    const { laptop } = await pair();
    const before = laptop.state;
    await laptop.sync();
    expect(laptop.state.expenses).toBe(before.expenses);
    expect(laptop.state.messages).toBe(before.messages);
  });

  it('posts a period’s report once even if two devices both notice the period closed', async () => {
    const { phone, laptop } = await pair();
    const report = (at: number) =>
      ({ id: 'auto-week-2026-11-23', at, role: 'app', kind: 'report', periodType: 'week', start: '2026-11-23', auto: true }) as const;
    phone.do({ type: 'reportMarks', marks: { week: '2026-11-23' }, messages: [report(5_000)] });
    laptop.do({ type: 'reportMarks', marks: { week: '2026-11-23' }, messages: [report(6_000)] });
    await phone.sync();
    await laptop.sync();
    await phone.sync();
    const count = (d: Device) => d.state.messages.filter((m) => m.role === 'app' && m.kind === 'report').length;
    expect(count(phone)).toBe(1);
    expect(count(laptop)).toBe(1);
  });
});

describe('when the connection fails', () => {
  it('keeps changes waiting and sends them on the next successful sync', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    await phone.sync();
    server.online = false;
    phone.log('Chai', 20);
    await expect(phone.sync()).rejects.toThrow('offline');
    expect(phone.pending).toBe(2);
    expect(phone.notes()).toEqual(['Chai']);
    server.online = true;
    await phone.sync();
    expect(phone.pending).toBe(0);
    expect(server.expenses.size).toBe(1);
  });
});

describe('erasing and restoring', () => {
  it('erasing the account removes the book from every device', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    const laptop = new Device(server).signIn();
    phone.log('Coffee', 150);
    await phone.sync();
    await laptop.sync();

    await server.remote().eraseAll();
    phone.do({ type: 'clear' });
    expect(phone.state.sync.userId).toBe('user-1');
    await phone.sync();
    await laptop.sync();
    expect(phone.state.expenses).toEqual([]);
    expect(laptop.state.expenses).toEqual([]);
    expect(laptop.state.messages).toEqual([]);
  });

  it('erasing only this device leaves the account intact and unlinks the device', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    phone.log('Coffee', 150);
    await phone.sync();
    phone.do({ type: 'clear', unlink: true });
    expect(phone.state.sync.userId).toBeNull();
    expect([...server.expenses.values()].filter((row) => row.deleted_at === null)).toHaveLength(1);
    phone.signIn();
    await phone.sync();
    expect(phone.notes()).toEqual(['Coffee']);
  });

  it('restoring a backup on a linked device merges it into the account', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    phone.log('Coffee', 150);
    const backup = sanitize(JSON.parse(toBackupJSON(phone.state)))!;
    phone.log('Lunch', 250); // logged after the backup was taken
    await phone.sync();

    phone.do({ type: 'replace', data: backup });
    expect(phone.notes()).toEqual(['Coffee']);
    expect(phone.state.sync.userId).toBe('user-1');
    await phone.sync();
    expect(phone.notes()).toEqual(['Coffee', 'Lunch']); // nothing in the account is lost
  });

  it('leaves sync bookkeeping and the API key out of a backup', () => {
    const phone = new Device(new FakeServer()).signIn();
    phone.do({ type: 'settings', patch: { apiKey: 'sk-secret' } });
    phone.log('Coffee', 150);
    const json = toBackupJSON(phone.state);
    expect(json).not.toContain('sk-secret');
    expect(json).not.toContain('user-1');
    expect(sanitize(JSON.parse(json))?.sync.userId).toBeNull();
  });
});

describe('stored data from before sync existed', () => {
  it('loads with an unlinked sync state', () => {
    const old = { version: 1, expenses: [{ id: 'a', amount: 10, note: 'Tea', category: 'food', date: '2026-12-01', createdAt: 1 }], messages: [] };
    const data = sanitize(old)!;
    expect(data.expenses).toHaveLength(1);
    expect(data.sync).toMatchObject({ userId: null, dirtyProfile: 0 });
  });
});

describe('a row removed outright in the database', () => {
  it('disappears from every device on the next check-in', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    phone.log('Coffee', 150);
    phone.log('Auto', 80);
    await phone.sync();
    const laptop = new Device(server).signIn();
    await laptop.sync();
    expect(laptop.notes()).toEqual(['Auto', 'Coffee']);

    // Deleted in the dashboard: the row is simply gone, with nothing to download.
    const coffee = phone.state.expenses.find((e) => e.note === 'Coffee')!;
    server.expenses.delete(coffee.id);
    server.wait(60_000);

    await laptop.sync();
    expect(laptop.notes()).toEqual(['Auto', 'Coffee']); // an ordinary round cannot tell
    await laptop.sync(true);
    await phone.sync(true);
    expect(laptop.notes()).toEqual(['Auto']);
    expect(phone.notes()).toEqual(['Auto']);
  });

  it('keeps an expense this device has not uploaded yet', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    phone.log('Coffee', 150);
    await phone.sync();
    server.online = false;
    phone.log('Lunch', 250);
    server.online = true;
    // Uploaded in the same round before the check, so it counts as live.
    await phone.sync(true);
    expect(phone.notes()).toEqual(['Coffee', 'Lunch']);
    expect(phone.pending).toBe(0);
  });

  it('keeps an expense changed here while the database removed it', async () => {
    const server = new FakeServer();
    const phone = new Device(server).signIn();
    const coffee = phone.log('Coffee', 150);
    await phone.sync();
    server.expenses.delete(coffee.id);
    phone.do({ type: 'updateExpense', expense: { ...phone.state.expenses[0], amount: 170 } });
    await phone.sync(true);
    // Last change wins: the edit went up again, so it is back in the database too.
    expect(phone.notes()).toEqual(['Coffee']);
    expect(server.expenses.get(coffee.id)?.amount).toBe(170);
  });
});
