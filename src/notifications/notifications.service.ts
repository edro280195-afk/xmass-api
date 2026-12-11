import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { appSettings, eventConfig, members, pushSubscriptions } from '../db/schema.js';
import {
  attendanceMessage,
  AttendanceChange,
  LAST_SURPRISE_HOUR,
  localTime,
  PushMessage,
  ShoppingChange,
  shoppingMessage,
  ShoppingVerb,
  surpriseHour,
  surpriseMessage,
} from './messages.js';

type Subscription = typeof pushSubscriptions.$inferSelect;

interface Batch<T> {
  changes: T[];
  startedAt: number;
  timer?: NodeJS.Timeout;
}

/** Se espera a que terminen de moverle para mandar un solo aviso... */
const QUIET_MS = Number(process.env.NOTIFY_QUIET_MS) || 45_000;
/** ...pero nunca más que esto. */
const MAX_WAIT_MS = 3 * QUIET_MS;
const SURPRISE_CHECK_MS = 10 * 60_000;
const SEND_AT_ONCE = 20;

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly shopping = new Map<string, Batch<ShoppingChange>>();
  private readonly attendance = new Map<string, Batch<AttendanceChange>>();
  private keys?: Promise<{ publicKey: string; privateKey: string }>;
  private surpriseTimer?: NodeJS.Timeout;

  constructor(private readonly dbService: DatabaseService) {}

  onModuleInit(): void {
    this.surpriseTimer = setInterval(() => {
      this.sendDailySurprise().catch((error) => this.logger.warn(`Aviso del día: ${String(error)}`));
    }, SURPRISE_CHECK_MS);
    this.surpriseTimer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.surpriseTimer);
    for (const batch of [...this.shopping.values(), ...this.attendance.values()]) {
      clearTimeout(batch.timer);
    }
  }

  async publicKey(): Promise<string> {
    return (await this.vapidKeys()).publicKey;
  }

  async subscribe(
    user: AuthPayload,
    device: { endpoint: string; p256dh: string; auth: string },
    wantsFun?: boolean,
  ): Promise<{ wantsFun: boolean }> {
    // El mismo celular puede cambiar de persona: manda la última que entró.
    const owner = {
      eventId: user.eventId,
      memberId: user.memberId,
      p256dh: device.p256dh,
      auth: device.auth,
      ...(wantsFun === undefined ? {} : { wantsFun }),
    };
    const [saved] = await this.dbService.db
      .insert(pushSubscriptions)
      .values({ ...owner, endpoint: device.endpoint })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: owner })
      .returning();
    return { wantsFun: saved.wantsFun };
  }

  async unsubscribe(user: AuthPayload, endpoint: string): Promise<void> {
    await this.dbService.db
      .delete(pushSubscriptions)
      .where(
        and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.eventId, user.eventId)),
      );
  }

  /** Un aviso de prueba al propio celular, para ver que sí llegan. */
  async sendTest(user: AuthPayload, endpoint: string): Promise<boolean> {
    const [device] = await this.dbService.db
      .select()
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, endpoint),
          eq(pushSubscriptions.memberId, user.memberId),
        ),
      );
    if (!device) return false;
    return this.send(device, {
      title: '¡Listo, sí llegan!',
      body: 'Así te vamos a avisar de lo que pase con la fiesta.',
      url: '/',
      tag: 'prueba',
    });
  }

  shoppingChanged(user: AuthPayload, verb: ShoppingVerb, item: string): void {
    this.collect(this.shopping, user.eventId, { actorId: user.memberId, verb, item }, (changes) =>
      this.deliverShopping(user.eventId, changes),
    );
  }

  attendanceChanged(user: AuthPayload, going: boolean, person: string): void {
    this.collect(
      this.attendance,
      user.eventId,
      { actorId: user.memberId, going, person },
      (changes) => this.deliverAttendance(user.eventId, changes),
    );
  }

  /** Aviso inmediato a toda la celebración, menos a quien lo provocó. */
  async announce(eventId: string, message: PushMessage, exceptMemberId: string): Promise<void> {
    try {
      const devices = await this.dbService.db
        .select()
        .from(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.eventId, eventId),
            ne(pushSubscriptions.memberId, exceptMemberId),
          ),
        );
      await this.sendAll(devices.map((device) => ({ device, message })));
    } catch (error) {
      this.logger.warn(`No se pudo mandar el aviso "${message.tag}": ${String(error)}`);
    }
  }

  /**
   * El chiste, dato o cuenta regresiva del día. Se puede llamar las veces que sea:
   * solo sale una vez al día, y a partir de la hora que le tocó a ese día.
   */
  async sendDailySurprise(now = new Date()): Promise<{ sent: number }> {
    const { day, hour } = localTime(now);
    if (hour < surpriseHour(day) || hour >= LAST_SURPRISE_HOUR) return { sent: 0 };

    const devices = await this.dbService.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.wantsFun, true));
    if (devices.length === 0) return { sent: 0 };

    // Quien logra anotar el día es quien lo manda.
    const claimed = await this.dbService.db
      .insert(appSettings)
      .values({ key: `surprise:${day}`, value: now.toISOString() })
      .onConflictDoNothing()
      .returning();
    if (claimed.length === 0) return { sent: 0 };

    const events = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(inArray(eventConfig.id, [...new Set(devices.map((d) => d.eventId))]));
    const messages = new Map(events.map((event) => [event.id, surpriseMessage(event, now)]));

    const deliveries = devices.flatMap((device) => {
      const message = messages.get(device.eventId);
      return message ? [{ device, message }] : [];
    });
    return { sent: await this.sendAll(deliveries) };
  }

  private collect<T>(
    batches: Map<string, Batch<T>>,
    eventId: string,
    change: T,
    deliver: (changes: T[]) => Promise<void>,
  ): void {
    const batch = batches.get(eventId) ?? { changes: [], startedAt: Date.now() };
    batch.changes.push(change);
    clearTimeout(batch.timer);
    const wait = Math.max(0, Math.min(QUIET_MS, batch.startedAt + MAX_WAIT_MS - Date.now()));
    batch.timer = setTimeout(() => {
      batches.delete(eventId);
      deliver(batch.changes).catch((error) => this.logger.warn(`No se pudo avisar: ${String(error)}`));
    }, wait);
    batch.timer.unref();
    batches.set(eventId, batch);
  }

  /** A cada quien se le cuenta lo que hicieron los demás, no lo suyo. */
  private async deliverShopping(eventId: string, changes: ShoppingChange[]): Promise<void> {
    const [devices, people] = await Promise.all([
      this.devicesOf(eventId),
      this.dbService.db.select().from(members).where(eq(members.eventId, eventId)),
    ]);
    const names = new Map(people.map((m) => [m.id, m.fullName]));
    await this.sendAll(
      devices.flatMap((device) => {
        const news = changes.filter((c) => c.actorId !== device.memberId);
        if (news.length === 0) return [];
        const message = shoppingMessage(news, (id) => names.get(id) ?? 'Alguien');
        return [{ device, message }];
      }),
    );
  }

  private async deliverAttendance(eventId: string, changes: AttendanceChange[]): Promise<void> {
    const devices = await this.devicesOf(eventId);
    await this.sendAll(
      devices.flatMap((device) => {
        const news = changes.filter((c) => c.actorId !== device.memberId);
        return news.length > 0 ? [{ device, message: attendanceMessage(news) }] : [];
      }),
    );
  }

  private devicesOf(eventId: string): Promise<Subscription[]> {
    return this.dbService.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.eventId, eventId));
  }

  private async sendAll(
    deliveries: Array<{ device: Subscription; message: PushMessage }>,
  ): Promise<number> {
    let sent = 0;
    for (let i = 0; i < deliveries.length; i += SEND_AT_ONCE) {
      const results = await Promise.all(
        deliveries
          .slice(i, i + SEND_AT_ONCE)
          .map(({ device, message }) => this.send(device, message)),
      );
      sent += results.filter(Boolean).length;
    }
    return sent;
  }

  private async send(device: Subscription, message: PushMessage): Promise<boolean> {
    // La forma que entiende el service worker de Angular.
    const payload = JSON.stringify({
      notification: {
        title: message.title,
        body: message.body,
        icon: '/icon-192.png',
        badge: '/badge.png',
        tag: message.tag,
        renotify: true,
        data: {
          onActionClick: {
            default: { operation: 'navigateLastFocusedOrOpen', url: message.url },
          },
        },
      },
    });

    try {
      await sendNotification(
        { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
        payload,
        {
          vapidDetails: { subject: vapidSubject(), ...(await this.vapidKeys()) },
          TTL: 12 * 60 * 60,
          timeout: 10_000,
        },
      );
      return true;
    } catch (error) {
      const status = error instanceof WebPushError ? error.statusCode : 0;
      if (status === 404 || status === 410) {
        // Ese celular quitó la app o apagó los avisos.
        await this.dbService.db
          .delete(pushSubscriptions)
          .where(eq(pushSubscriptions.id, device.id));
      } else {
        this.logger.warn(`El aviso no llegó (${status || String(error)})`);
      }
      return false;
    }
  }

  /** Las llaves se crean solas la primera vez y se guardan en la base de datos. */
  private vapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
    this.keys ??= this.loadKeys().catch((error) => {
      this.keys = undefined;
      throw error;
    });
    return this.keys;
  }

  private async loadKeys(): Promise<{ publicKey: string; privateKey: string }> {
    const read = () =>
      this.dbService.db.select().from(appSettings).where(eq(appSettings.key, 'vapid'));

    let [row] = await read();
    if (!row) {
      await this.dbService.db
        .insert(appSettings)
        .values({ key: 'vapid', value: JSON.stringify(generateVAPIDKeys()) })
        .onConflictDoNothing();
      [row] = await read();
    }
    return JSON.parse(row.value) as { publicKey: string; privateKey: string };
  }
}

/** Los servicios de avisos piden una dirección de contacto: usamos la de la página. */
function vapidSubject(): string {
  const url = process.env.FRONTEND_URL?.split(',')[0]?.trim() ?? '';
  return url.startsWith('https://') ? url : 'https://xmass-2026.vercel.app';
}
