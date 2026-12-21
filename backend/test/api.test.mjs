/**
 * End-to-end API test against running servers and a throwaway database.
 *   API_A=http://localhost:5000 API_B=http://localhost:5001 node --test test/*.test.mjs
 * The two users talk to two different instances, like on a serverless host.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';

const A = process.env.API_A || 'http://localhost:5000';
const B = process.env.API_B || A;
const run = randomBytes(3).toString('hex');
const PASSWORD = `Aa1!${randomBytes(9).toString('hex')}<&>`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

class Client {
  constructor(base, name) { this.base = base; this.name = `${name}_${run}`; this.cookies = {}; this.events = []; }
  get cookie() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '); }
  async call(method, path, body) {
    const form = body instanceof FormData;
    const res = await fetch(`${this.base}/api${path}`, {
      method,
      headers: { cookie: this.cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      body: form ? body : body && JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';'); const at = pair.indexOf('=');
      this.cookies[pair.slice(0, at)] = pair.slice(at + 1);
    }
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  open() {
    this.ws = new WebSocket(`${this.base.replace('http', 'ws')}/ws`, { headers: { cookie: this.cookie } });
    this.ws.on('message', (m) => this.events.push(JSON.parse(m)));
    return new Promise((ok, no) => { this.ws.on('open', ok); this.ws.on('error', no); });
  }
  async waitFor(match, ms = 4000) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
      const found = this.events.find(match); if (found) return found;
    }
    throw new Error(`${this.name} never got ${match}; had ${this.events.map((e) => e.type)}`);
  }
  async join(first, gender, preference) {
    const reg = await this.call('POST', '/auth/register', {
      email: `${this.name}@Example.com`, username: this.name, newPassword: PASSWORD, firstName: first, lastName: "O'Brien",
    });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    const form = new FormData();
    Object.entries({ gender, sexualPreference: preference, birth_date: '1998-04-02', biography: 'Hi <3 & bye',
      interests: JSON.stringify(['#music', '#travel', '#art']), profilePhotoIndex: '1' }).forEach(([k, v]) => form.append(k, v));
    form.append('photo0', new Blob([PNG], { type: 'image/png' }), 'a.png');
    form.append('photo1', new Blob([PNG], { type: 'image/png' }), 'b.png');
    const done = await this.call('POST', '/profile/complete', form);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const loc = await this.call('PUT', '/profile/update-location', { latitude: 33.251234, longitude: -8.501234 });
    assert.equal(loc.status, 200);
    const me = (await this.call('GET', '/profile')).body; this.id = String(me.id); return me;
  }
}
const amal = new Client(A, 'amal'); const bilal = new Client(B, 'bilal');
after(() => { amal.ws?.terminate(); bilal.ws?.terminate(); });

test('sign up, profile, photos, session', async () => {
  const me = await amal.join('أمل', 'female', 'both');
  assert.equal(me.sexual_preference, 'both');
  assert.equal(me.biography, 'Hi <3 & bye');
  assert.equal(me.first_name, 'أمل');
  assert.equal(me.photos.length, 2);
  assert.equal(me.photos.filter((p) => p.is_profile_picture).length, 1);
  const photo = await fetch(A + me.photos[0].photo_url);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), PNG);
  await bilal.join('Bilal', 'male', 'women');

  const fresh = new Client(A, 'amal');
  assert.equal((await fresh.call('POST', '/auth/login', { username: amal.name.toUpperCase(), password: PASSWORD })).status, 200);
  assert.equal((await fresh.call('POST', '/auth/login', { username: amal.name, password: 'Wrong1!aa' })).status, 400);
  delete fresh.cookies.token;
  assert.equal((await fresh.call('GET', '/profile')).status, 401);
  const refreshed = await fresh.call('POST', '/auth/refresh');
  assert.equal(refreshed.body.user.completed_profile, true, 'refresh keeps the finished profile');
  assert.equal((await fresh.call('GET', '/profile')).status, 200);
});

test('bad input is refused', async () => {
  const fake = new FormData();
  fake.append('galleryPicture', new Blob(['<script>'], { type: 'image/png' }), 'x.png');
  assert.equal((await amal.call('POST', '/profile/add-gallery-picture', fake)).status, 400);
  assert.equal((await amal.call('PUT', '/profile/update', { username: 'a b' })).status, 400);
  assert.equal((await amal.call('GET', `/chat/${bilal.id}`)).status, 403, 'no chat before a match');
  assert.equal((await amal.call('POST', `/like/${amal.name}`)).status, 400);
  assert.equal((await new Client(A, 'x').call('GET', '/chat/users')).status, 401);
  const dup = await new Client(A, 'x').call('POST', '/auth/register', { email: `${amal.name}@example.com`, username: 'other_' + run, newPassword: PASSWORD, firstName: 'A', lastName: 'B' });
  assert.equal(dup.status, 400);
});

test('saving the profile keeps the account verified', async () => {
  const saved = await amal.call('PUT', '/profile/update', { first_name: 'Amal', last_name: 'B', username: amal.name, email: `${amal.name}@example.com`, gender: 'female', sexual_preference: 'both', biography: '', city: 'El Jadida' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await new Client(A, 'amal').call('POST', '/auth/login', { username: amal.name, password: PASSWORD })).status, 200);
});

test('discover, search and privacy', async () => {
  const near = await bilal.call('POST', '/suggestions?limit=50&maxDistance=100&minAge=18&maxAge=70&minFame=0&maxFame=5');
  const found = near.body.suggestions.find((s) => s.username === amal.name);
  assert.ok(found, 'nearby member is suggested');
  assert.equal(Number(found.latitude), 33.3, 'position is rounded');
  assert.ok(near.body.suggestions.some((s) => s.username.startsWith('demo_')));
  assert.ok(near.body.suggestions.every((s) => s.gender === 'female'));
  const tagged = await bilal.call('POST', `/suggestions?tags=${encodeURIComponent('#music,#art')}`);
  assert.ok(tagged.body.suggestions.every((s) => s.tags.some((t) => t.name === '#art')));
  const city = await bilal.call('POST', '/suggestions?city=paris');
  assert.ok(city.body.suggestions.length && city.body.suggestions.every((s) => s.city === 'Paris'));
  const seen = await bilal.call('GET', `/profile/user/${amal.name}`);
  assert.equal(seen.body.email, undefined);
});

test('like, match, chat, typing, receipts and presence across instances', async () => {
  await Promise.all([amal.open(), bilal.open()]);
  await amal.waitFor((e) => e.type === 'users_online' || e.type === 'user_status_change');
  await new Promise((r) => setTimeout(r, 400));

  assert.equal((await amal.call('POST', `/like/${bilal.name}`)).body.isMatch, false);
  await bilal.waitFor((e) => e.type === 'notification' && e.data.type === 'like');
  assert.equal((await bilal.call('POST', `/like/${amal.name}`)).body.isMatch, true);
  await amal.waitFor((e) => e.type === 'notification' && e.data.type === 'match');

  amal.ws.send(JSON.stringify({ type: 'typing_start', receiverId: bilal.id }));
  const typing = await bilal.waitFor((e) => e.type === 'typing_start');
  assert.equal(typing.senderId, amal.id);

  const text = 'Salam! <3 & how are you? سلام 👋';
  const sent = await amal.call('POST', `/chat/${bilal.id}`, { content: text });
  assert.equal(sent.status, 201);
  const got = await bilal.waitFor((e) => e.type === 'chat_message');
  assert.equal(got.content, text);

  const list = (await bilal.call('GET', '/chat/users')).body.users;
  assert.equal(list[0].unreadCount, 1);
  assert.equal(list[0].lastMessage.content, text);
  assert.equal(list[0].email, undefined, 'emails stay private');
  assert.equal(list[0].is_online, true);

  await bilal.call('POST', `/chat/${amal.id}/read`);
  await amal.waitFor((e) => e.type === 'messages_read' && e.readerId === bilal.id);
  assert.equal((await amal.call('GET', `/chat/${bilal.id}`)).body.messages[0].read, true);

  // Too big for one NOTIFY payload: the other instance is told to reload instead.
  await bilal.call('POST', `/chat/${amal.id}`, { content: '\u0001'.repeat(2000) });
  await amal.waitFor((e) => e.type === 'sync', 4000).catch((error) => { if (A !== B) throw error; });

  for (let i = 0; i < 25; i++) await bilal.call('POST', `/chat/${amal.id}`, { content: `n${i}` });
  const page = (await amal.call('GET', `/chat/${bilal.id}?limit=20`)).body;
  const older = (await amal.call('GET', `/chat/${bilal.id}?limit=20&cursor=${page.pagination.nextCursor}`)).body;
  assert.equal(page.messages.length + older.messages.length, 27);
  assert.equal(older.pagination.hasMore, false);

  bilal.ws.close();
  await amal.waitFor((e) => e.type === 'user_status_change' && e.data.userId === bilal.id && e.data.status === 'offline', 8000);
});

test('unlike and block close the chat', async () => {
  await bilal.call('DELETE', `/like/${amal.name}`);
  assert.equal((await amal.call('POST', `/chat/${bilal.id}`, { content: 'hi' })).body.error, 'NOT_MATCHED');
  await bilal.call('POST', `/like/${amal.name}`);
  await bilal.call('POST', `/users/block/${amal.name}`);
  assert.equal((await amal.call('POST', `/chat/${bilal.id}`, { content: 'hi' })).status, 403);
  await bilal.call('DELETE', `/users/block/${amal.name}`);
  assert.equal((await amal.call('POST', `/chat/${bilal.id}`, { content: 'hi' })).status, 201);
});

test('a demo profile matches and answers', async () => {
  assert.equal((await amal.call('POST', '/like/demo_yassine')).body.isMatch, true);
  const demo = (await amal.call('GET', '/chat/users')).body.users.find((u) => u.username === 'demo_yassine');
  await amal.call('POST', `/chat/${demo.id}`, { content: 'hello' });
  const { messages } = (await amal.call('GET', `/chat/${demo.id}`)).body;
  assert.equal(messages.length, 2);
  assert.match(messages[1].content, /demo profile/i);
  assert.equal((await new Client(A, 'x').call('POST', '/auth/login', { username: 'demo_yassine', password: PASSWORD })).status, 400);
});
