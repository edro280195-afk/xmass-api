import {
  attendanceMessage,
  isPushEndpoint,
  localTime,
  shoppingMessage,
  surpriseHour,
  surpriseMessage,
} from './messages.js';

const names = (id: string) => (id === 'm' ? 'Marta López' : 'Abuela Lupe');

describe('avisos de la lista', () => {
  it('junta lo que hizo cada quien en un solo aviso', () => {
    const message = shoppingMessage(
      [
        { actorId: 'm', verb: 'added', item: 'Hielo' },
        { actorId: 'm', verb: 'added', item: 'Tamales' },
        { actorId: 'a', verb: 'claimed', item: 'Pavo' },
      ],
      names,
    );
    expect(message.body).toBe('Marta anotó: Hielo y Tamales\nAbuela Lupe va a llevar: Pavo');
    expect(message.url).toBe('/compras');
  });

  it('resume cuando son muchas cosas', () => {
    const items = ['Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco'];
    const message = shoppingMessage(
      items.map((item) => ({ actorId: 'm', verb: 'added' as const, item })),
      names,
    );
    expect(message.body).toBe('Marta anotó: Uno, Dos, Tres y 2 más');
  });
});

describe('avisos de asistencia', () => {
  it('dice quién va y quién no, tomando la última respuesta', () => {
    const message = attendanceMessage([
      { actorId: 'm', going: false, person: 'Juan Pérez' },
      { actorId: 'm', going: true, person: 'Marta López' },
      { actorId: 'm', going: true, person: 'Juan Pérez' },
      { actorId: 'm', going: false, person: 'Beto López' },
    ]);
    expect(message.body).toBe('Confirmaron que van: Juan y Marta.\nBeto no va a poder ir.');
  });
});

describe('aviso sorpresa', () => {
  const event = {
    id: 'familia',
    title: 'Navidad de los López',
    eventDate: new Date('2026-12-24T20:00:00-06:00'),
  };

  it('toca a una hora decente y distinta según el día', () => {
    const hours = Array.from({ length: 30 }, (_, i) => surpriseHour(`2026-12-${i + 1}`));
    expect(Math.min(...hours)).toBeGreaterThanOrEqual(11);
    expect(Math.max(...hours)).toBeLessThanOrEqual(19);
    expect(new Set(hours).size).toBeGreaterThan(3);
  });

  it('usa la hora de Nuevo Laredo', () => {
    expect(localTime(new Date('2026-12-11T03:30:00Z'))).toEqual({ day: '2026-12-10', hour: 21 });
  });

  it('se turna entre cuenta regresiva, chiste y dato', () => {
    const titles = [10, 11, 12].map(
      (day) => surpriseMessage(event, new Date(`2026-12-${day}T18:00:00Z`))!.title,
    );
    expect(titles).toContain('Chiste navideño');
    expect(titles).toContain('¿Sabías que...?');
    expect(titles.some((t) => t.startsWith('Faltan'))).toBe(true);
  });

  it('avisa el mero día y después ya no molesta', () => {
    expect(surpriseMessage(event, new Date('2026-12-24T18:00:00Z'))?.title).toBe('¡Hoy es el día!');
    expect(surpriseMessage(event, new Date('2026-12-26T18:00:00Z'))).toBeNull();
  });
});

describe('a dónde se pueden mandar avisos', () => {
  it('solo a los servidores de los navegadores', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(isPushEndpoint('https://wns2-bl2p.notify.windows.com/w/?token=abc')).toBe(true);
    expect(isPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isPushEndpoint('https://127.0.0.1/x')).toBe(false);
    expect(isPushEndpoint('https://fcm.googleapis.com.malo.com/x')).toBe(false);
    expect(isPushEndpoint('https://fcm.googleapis.com:8080/x')).toBe(false);
  });
});
