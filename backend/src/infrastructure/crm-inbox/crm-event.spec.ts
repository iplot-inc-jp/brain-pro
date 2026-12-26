import { parseCrmEvent } from './crm-event';

const NUL = String.fromCharCode(0);

function chat(data: Record<string, unknown> = {}, top: Record<string, unknown> = {}) {
  return {
    specVersion: '1.0',
    eventId: 'crm-chat-1-c5-aaa',
    eventType: 'chat.message.created',
    customer: { id: '5', name: '架空商事' },
    deals: [{ id: '7', name: '保守' }],
    occurredAt: '2026-12-01T00:00:00.000Z',
    data: { platform: 'slack', roomId: 'C1', messageId: 'm1', text: 'こんにちは', ...data },
    ...top,
  };
}

function meeting(data: Record<string, unknown> = {}, top: Record<string, unknown> = {}) {
  return {
    ...chat(),
    eventId: 'crm-meeting-2-c5-bbb',
    eventType: 'meeting.minutes.upserted',
    data: { meetingId: 'mt-1', ...data },
    ...top,
  };
}

describe('parseCrmEvent', () => {
  it('チャットの発言を、お客様・部屋・発言に分ける', () => {
    expect(parseCrmEvent(chat({ roomName: '進行', roomType: 'channel', userId: 'U1', userName: '佐藤' }))).toEqual({
      kind: 'CHAT',
      eventId: 'crm-chat-1-c5-aaa',
      company: { externalId: '5', name: '架空商事' },
      deals: [{ externalId: '7', name: '保守' }],
      occurredAt: new Date('2026-12-01T00:00:00.000Z'),
      thread: { key: '["chat","slack","C1"]', platform: 'slack', externalId: 'C1', title: '進行' },
      itemId: 'm1',
      data: {
        platform: 'slack', roomId: 'C1', messageId: 'm1', text: 'こんにちは',
        roomName: '進行', roomType: 'channel', userId: 'U1', userName: '佐藤',
      },
    });
  });

  it('前の形（companyId・companyName・projectIds、数字の案件 ID）で届いても、同じ結果になる', () => {
    const { customer: _customer, ...rest } = chat();
    const old = { ...rest, companyId: '5', companyName: '架空商事', projectIds: [7], deals: [{ id: 7, name: '保守' }] };
    expect(parseCrmEvent(old)).toEqual(parseCrmEvent(chat()));
    expect(parseCrmEvent({ ...old, companyId: 5 })).toEqual(parseCrmEvent(chat()));
  });

  it('案件は ID で見分ける。同じ ID は1つにし、ID がないものは使わない。名前はなくてもよい', () => {
    const deals = [{ id: 7, name: '保守' }, { id: '7', name: '保守2' }, { id: '8', name: '' }, { name: '名前だけ' }, { id: '', name: 'x' }, 'y', null];
    expect(parseCrmEvent(chat({}, { deals }))).toMatchObject({ deals: [{ externalId: '7', name: '保守' }, { externalId: '8', name: null }] });
  });

  it('案件の項目がないときは null（前の案件を残す）。空の配列は「案件なし」', () => {
    expect(parseCrmEvent(chat({}, { deals: undefined }))).toMatchObject({ deals: null });
    expect(parseCrmEvent(chat({}, { deals: null }))).toMatchObject({ deals: null });
    expect(parseCrmEvent(chat({}, { deals: [] }))).toMatchObject({ deals: [] });
  });

  it('CRM が null で送ってくる名前や本文は、null のまま受け取る', () => {
    const event = parseCrmEvent(chat({ roomName: null, roomType: 'dm', userId: null, userName: null, text: null }));
    expect(event).toMatchObject({ thread: { title: null }, data: { roomName: null, userId: null, userName: null, text: null } });
  });

  it('議事録は、送られてきた項目だけを残す（null は「空にした」、項目なしは「触れていない」）', () => {
    const event = parseCrmEvent(meeting({ title: '定例', startedAt: '2026-12-02T01:00:00Z', attendees: ['山田', '  ', 3, '鈴木'], minutes: '本文', decisions: null }));
    expect(event).toMatchObject({
      kind: 'MEETING',
      thread: { key: '["meeting","mt-1"]', platform: null, externalId: 'mt-1', title: '定例' },
      itemId: 'mt-1',
      data: { meetingId: 'mt-1', title: '定例', startedAt: '2026-12-02T01:00:00.000Z', attendees: ['山田', '鈴木'], minutes: '本文', decisions: null },
    });
    expect((event as any).data).not.toHaveProperty('nextActions');
  });

  it('ping は、お客様が決まっていなくても受け取る', () => {
    expect(parseCrmEvent({ specVersion: '1.0', eventId: 'p1', eventType: 'ping', data: { message: 'テスト' } })).toEqual({ kind: 'PING', eventId: 'p1' });
  });

  it.each([
    ['オブジェクトでない', null],
    ['配列', []],
    ['版が違う', chat({}, { specVersion: '2.0' })],
    ['知らない種類', chat({}, { eventType: 'document.created' })],
    ['eventId がない', chat({}, { eventId: '' })],
    ['eventId が長すぎる', chat({}, { eventId: 'x'.repeat(301) })],
    ['お客様がない', chat({}, { customer: undefined })],
    ['お客様の ID がない', chat({}, { customer: { name: '架空商事' } })],
    ['前の形で、お客様の ID が空', chat({}, { customer: undefined, companyId: '' })],
    ['日時が読めない', chat({}, { occurredAt: 'きのう' })],
    ['日時が遠すぎる', chat({}, { occurredAt: '9999-01-01T00:00:00Z' })],
    ['data がない', chat({}, { data: null })],
    ['deals が配列でない', chat({}, { deals: 'x' })],
    ['platform がない', chat({ platform: undefined })],
    ['roomId がない', chat({ roomId: '' })],
    ['messageId がない', chat({ messageId: null })],
    ['roomId が長すぎる', chat({ roomId: 'r'.repeat(201) })],
    ['ID に NUL が混ざる', chat({ messageId: `m${NUL}1` })],
    ['meetingId がない', meeting({ meetingId: undefined })],
  ])('形が違うものは受け取らない: %s', (_name, body) => {
    expect(parseCrmEvent(body)).toBeNull();
  });

  it('会社名がないときは null にして、前に受け取った名前を残せるようにする', () => {
    expect(parseCrmEvent(chat({}, { customer: { id: '5', name: null } }))).toMatchObject({ company: { externalId: '5', name: null } });
  });

  it('保存できない文字（NUL・壊れた絵文字）を取り除き、改行をそろえる', () => {
    const event = parseCrmEvent(chat({ text: `a${NUL}b\r\nc\ud83d`, userName: `佐${NUL}藤`, mentions: [{ name: `x${NUL}`, broken: '\udc00' }] })) as any;
    expect(event.data).toMatchObject({ text: 'ab\nc\ufffd', userName: '佐藤', mentions: [{ name: 'x', broken: '\ufffd' }] });
  });

  it('長すぎる文章は、途中までにして、そのことを書き添える', () => {
    const event = parseCrmEvent(meeting({ minutes: 'あ'.repeat(300_000), title: 'た'.repeat(900) })) as any;
    expect(event.data.minutes.length).toBeLessThan(200_100);
    expect(event.data.minutes).toMatch(/長いため、ここまで/);
    expect(event.data.title).toHaveLength(300);
  });

  it('URL は http と https だけを残す', () => {
    const of = (url: unknown) => (parseCrmEvent(meeting({ url })) as any).data.url;
    expect(of('https://crm.example.com/meetings?id=1')).toBe('https://crm.example.com/meetings?id=1');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'なし', 5, `https://example.com/${'a'.repeat(3000)}`]) {
      expect(of(bad)).toBeNull();
    }
    const media = (parseCrmEvent(chat({ media: [{ name: '図.png', mimeType: 'image/png', url: 'javascript:1' }, 'x', { name: '表', url: 'https://files.example.com/1', extra: 1 }] })) as any).data.media;
    expect(media).toEqual([{ name: '図.png', mimeType: 'image/png' }, { name: '表', url: 'https://files.example.com/1' }]);
  });
});
