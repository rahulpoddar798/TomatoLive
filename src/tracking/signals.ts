import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { Database } from '../database/database.js';

export const notifyOrder = (id: string) =>
  sql`SELECT pg_notify('tomato_tracking',${id}::text)`;

type Callback = () => void;
@Injectable()
export class Signals implements OnModuleDestroy {
  private listeners = new Map<string, Set<Callback>>();
  private client?: Client;
  private connecting: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  constructor(private readonly database: Database) {}

  async subscribe(id: string, wake: Callback) {
    await this.connect();
    const group = this.listeners.get(id) ?? new Set<Callback>();
    group.add(wake);
    this.listeners.set(id, group);
    return () => {
      group.delete(wake);
      if (!group.size) this.listeners.delete(id);
    };
  }

  private connect() {
    if (this.stopped) throw new Error('Tracking shut down');
    if (this.connecting) return this.connecting;
    if (this.client) return Promise.resolve();
    this.connecting = this.listen().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  private async listen() {
    const client = this.database.listener();
    this.client = client;
    const lost = () => {
      if (this.client !== client) return;
      delete this.client;
      void client.end().catch(() => {});
      if (!this.stopped) {
        Logger.warn('Tracking listener disconnected', 'Signals');
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          void this.connect().catch(() => {});
        }, 1000);
      }
    };
    client.on('error', lost);
    client.on('end', lost);
    client.on('notification', ({ payload }) => {
      if (payload) this.listeners.get(payload)?.forEach((wake) => wake());
    });
    try {
      await client.connect();
      await client.query('LISTEN tomato_tracking');
      // A signal can be lost during a disconnect. Always reread durable state.
      this.listeners.forEach((group) => group.forEach((wake) => wake()));
    } catch (error) {
      lost();
      throw error;
    }
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.listeners.clear();
    await this.client?.end();
  }
}
