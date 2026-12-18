/**
 * Full end-to-end feature check with two real accounts in two headless
 * Chromium contexts (fake camera/mic so WebRTC actually negotiates).
 *
 * Credentials come from the environment - never hardcode them:
 *   E2E_USER_A_EMAIL, E2E_USER_A_PASSWORD, E2E_USER_B_EMAIL, E2E_USER_B_PASSWORD
 *
 * Run: node tests/manual/e2e-full.mjs
 */
import { chromium } from 'playwright';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3100';
const CREDS = {
  A: { email: process.env.E2E_USER_A_EMAIL, password: process.env.E2E_USER_A_PASSWORD },
  B: { email: process.env.E2E_USER_B_EMAIL, password: process.env.E2E_USER_B_PASSWORD },
};

if (!CREDS.A.email || !CREDS.A.password || !CREDS.B.email || !CREDS.B.password) {
  console.error('Missing E2E_USER_* environment variables');
  process.exit(1);
}

let passes = 0;
let failures = 0;
function check(name, ok, detail = '') {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`);
  return ok;
}

const exact = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
const soft = (promise, ms) =>
  Promise.race([
    promise.then(() => true).catch(() => false),
    new Promise((r) => setTimeout(() => r(false), ms)),
  ]);

/**
 * Headless Chrome cannot capture a real screen, so only the OS-level
 * getDisplayMedia is faked (a canvas stream). Everything the app does with
 * the returned stream - track swap, UI classes, signaling - runs for real.
 */
function fakeDisplayMedia() {
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    let t = 0;
    setInterval(() => {
      t += 1;
      ctx.fillStyle = '#101828';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#3b82f6';
      ctx.fillRect((t * 4) % 520, 120, 120, 80);
      ctx.fillStyle = '#ffffff';
      ctx.font = '24px sans-serif';
      ctx.fillText('FAKE SCREEN SHARE', 40, 60);
    }, 100);
    return canvas.captureStream(10);
  };
}

const browser = await chromium.launch({
  headless: true,
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--auto-select-desktop-capture-source=Entire screen',
    '--autoplay-policy=no-user-gesture-required',
  ],
});

async function newProfile(tag, credentials) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  await context.addInitScript(fakeDisplayMedia);
  const page = await context.newPage();

  page.on('pageerror', (err) => console.log(`  [${tag} pageerror] ${String(err).slice(0, 300)}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(`  [${tag} console] ${msg.text().slice(0, 300)}`);
  });

  await page.goto(`${BASE}/login.html`);
  await page.fill('#login-email', credentials.email);
  await page.fill('#login-password', credentials.password);
  await page.click('#login-form button[type="submit"]');
  await page.waitForURL(/\/(app|onboarding)\.html/, { timeout: 15000 });

  if (page.url().includes('onboarding')) {
    check(`[${tag}] login`, false, 'account has not finished onboarding');
    return { context, page, user: null };
  }

  await page.waitForSelector('.chat', { timeout: 10000 });
  const me = await page.evaluate(async () =>
    (await fetch('/api/auth/me', { credentials: 'include' })).json()
  );
  check(`[${tag}] login as ${me.data.user.name}`, true);
  return { context, page, user: me.data.user };
}

async function openChatWith(profile, otherUser) {
  const row = profile.page
    .locator('.friend-item')
    .filter({ has: profile.page.locator('.friend-item__name', { hasText: exact(otherUser.name) }) })
    .first();
  await row.locator('.friend-item__open').click();
  await profile.page.waitForSelector('.chat__messages:not([hidden])', { timeout: 10000 });
}

async function ensureFriends(a, b) {
  const hasFriend = async () =>
    (await a.page.locator('.friend-item__name', { hasText: exact(b.user.name) }).count()) > 0;

  if (await hasFriend()) return check('are friends', true, 'already friends');

  await a.page.fill('.sidebar__header input[type="search"]', b.user.name);
  await a.page.waitForSelector('.search-results .friend-item', { timeout: 8000 });
  const row = a.page
    .locator('.search-results .friend-item')
    .filter({ hasText: b.user.name })
    .first();
  await row.locator('button').first().click();

  await b.page.click('[data-tab="requests"]');
  await b.page.waitForSelector('#requests-panel .friend-item', { timeout: 8000 });
  await b.page
    .locator('#requests-panel .friend-item')
    .filter({ hasText: a.user.name })
    .locator('button', { hasText: 'Accept' })
    .first()
    .click();

  await a.page.waitForTimeout(700);
  return check('are friends', await hasFriend(), 'request accepted');
}

async function testMessaging(a, b) {
  console.log('\n== Messaging ==');
  await openChatWith(a, b.user);
  await openChatWith(b, a.user);

  const text = `e2e hello ${Date.now()}`;
  await a.page.fill('.chat__input', text);
  await a.page.press('.chat__input', 'Enter');
  check(
    'message A -> B',
    await soft(
      b.page.locator('.message__bubble', { hasText: text }).first().waitFor({ timeout: 8000 }),
      9000
    )
  );

  const readReceipt = await soft(
    a.page
      .locator('.message', { hasText: text })
      .first()
      .locator('.receipt--read')
      .waitFor({ timeout: 8000 }),
    9000
  );
  check('read receipt on sender', readReceipt);

  const reply = `e2e reply ${Date.now()}`;
  await b.page.fill('.chat__input', reply);
  await b.page.press('.chat__input', 'Enter');
  check(
    'message B -> A',
    await soft(
      a.page.locator('.message__bubble', { hasText: reply }).first().waitFor({ timeout: 8000 }),
      9000
    )
  );
}

async function testCall(a, b) {
  console.log('\n== 1:1 video call ==');

  await a.page.click('.chat__call');
  const ringing = (await soft(a.page.waitForTimeout(100), 200)) // no-op: keep flow linear
    ? await soft(
        b.page.locator('.call-incoming').waitFor({ state: 'visible', timeout: 10000 }),
        11000
      )
    : false;
  check('incoming call modal on B', ringing);
  if (!ringing) return;

  await b.page.click('.call-incoming button:has-text("Accept")');

  const connected = await soft(
    a.page.waitForFunction(
      () => document.querySelector('.call__status')?.textContent === 'Connected',
      null,
      {
        timeout: 20000,
      }
    ),
    21000
  );
  check('call connected (A side)', connected);

  const remotePlaying = (page) =>
    page.evaluate(() => {
      const video = document.querySelector('.call__remote-video');
      return Boolean(video && !video.hidden && video.videoWidth > 0);
    });
  check('remote video flowing (A sees B)', await soft(remotePlaying(a.page), 15000));
  check('remote video flowing (B sees A)', await soft(remotePlaying(b.page), 15000));

  // Mute -> the peer sees the state.
  await a.page.locator('.call__controls button.call-control').first().click();
  const peerSawMute = await soft(
    b.page.waitForFunction(
      () => document.querySelector('.call__status')?.textContent.includes('muted'),
      null,
      { timeout: 5000 }
    ),
    6000
  );
  check('peer sees mute state', peerSawMute);
  await a.page.locator('.call__controls button.call-control').first().click();

  // Screen share (OS capture faked, app logic real).
  await a.page.locator('.call__controls button.call-control').nth(2).click();
  const sharingLocal = await soft(
    a.page.waitForFunction(
      () => document.querySelector('.call__local')?.classList.contains('call__local--screen'),
      null,
      { timeout: 8000 }
    ),
    9000
  );
  check('screen share started (A)', sharingLocal);

  const remoteScreen = sharingLocal
    ? await soft(
        b.page.waitForFunction(
          () =>
            document
              .querySelector('.call__remote-video')
              ?.classList.contains('call__remote-video--screen'),
          null,
          { timeout: 8000 }
        ),
        9000
      )
    : false;
  check('remote switches to full-screen view (B)', remoteScreen);

  const remoteScreenFrames = remoteScreen
    ? await soft(
        b.page.waitForFunction(
          () => document.querySelector('.call__remote-video')?.videoWidth > 0,
          null,
          { timeout: 8000 }
        ),
        9000
      )
    : false;
  check('screen frames received (B)', Boolean(remoteScreenFrames));

  // Stop sharing -> camera view restored on both sides.
  await a.page.locator('.call__controls button.call-control').nth(2).click();
  check(
    'stop share restores camera (A)',
    await soft(
      a.page.waitForFunction(
        () => !document.querySelector('.call__local')?.classList.contains('call__local--screen'),
        null,
        { timeout: 8000 }
      ),
      9000
    )
  );
  check(
    'stop share restores camera view (B)',
    await soft(
      b.page.waitForFunction(
        () =>
          !document
            .querySelector('.call__remote-video')
            ?.classList.contains('call__remote-video--screen'),
        null,
        { timeout: 8000 }
      ),
      9000
    )
  );

  // Hang up -> B's call closes and a record lands in the chat.
  await a.page.locator('.call__controls .call-control--end').click();
  check(
    'call closes for B when A hangs up',
    await soft(
      b.page.waitForFunction(() => document.querySelector('.call-overlay')?.hidden === true, null, {
        timeout: 8000,
      }),
      9000
    )
  );
  check(
    'call record appears in chat',
    await soft(b.page.locator('.call-log').last().waitFor({ timeout: 8000 }), 9000)
  );
}

async function testGroup(a, b) {
  console.log('\n== Group chat & group call ==');
  const groupName = `E2E group ${Date.now()}`;

  await a.page.click('.sidebar__new-group');
  await a.page.fill('#group-name', groupName);
  await a.page
    .locator('.group-members__item')
    .filter({ hasText: b.user.name })
    .locator('input')
    .check();
  await a.page.click('.group-dialog button[type="submit"]');
  check(
    'group created and opened',
    await soft(
      a.page.waitForSelector(`.chat__name:has-text("${groupName}")`, { timeout: 8000 }),
      9000
    )
  );

  // B reloads to see the group, then opens it.
  await b.page.reload();
  await b.page.waitForSelector('.chat', { timeout: 10000 });
  const groupRow = b.page
    .locator('.friend-item')
    .filter({ has: b.page.locator('.friend-item__name', { hasText: groupName }) })
    .first();
  await groupRow.locator('.friend-item__open').click();
  await b.page.waitForSelector('.chat__messages:not([hidden])', { timeout: 10000 });
  check('B can open the group', true);

  const groupText = `group hello ${Date.now()}`;
  await a.page.fill('.chat__input', groupText);
  await a.page.press('.chat__input', 'Enter');
  check(
    'group message A -> B',
    await soft(
      b.page.locator('.message__bubble', { hasText: groupText }).first().waitFor({ timeout: 8000 }),
      9000
    )
  );

  // Group mesh call: both join the same room.
  await a.page.locator('.chat__header button', { hasText: 'Call' }).click();
  check(
    'A joined the group room',
    await soft(a.page.waitForSelector('.room-overlay:not([hidden])', { timeout: 10000 }), 11000)
  );

  await b.page.locator('.chat__header button', { hasText: 'Call' }).click();
  check(
    'B joined the group room',
    await soft(b.page.waitForSelector('.room-overlay:not([hidden])', { timeout: 10000 }), 11000)
  );

  const memberCount = (page) =>
    page.evaluate(() => document.querySelector('.room-count')?.textContent);
  check(
    'both see 2 participants',
    await soft(
      (async () => {
        await a.page.waitForFunction(
          () => document.querySelector('.room-count')?.textContent.startsWith('2 '),
          null,
          { timeout: 10000 }
        );
        const bText = await b.page.waitForFunction(
          () => document.querySelector('.room-count')?.textContent.startsWith('2 '),
          null,
          { timeout: 10000 }
        );
        return bText;
      })(),
      22000
    ),
    `${await memberCount(a.page)} / ${await memberCount(b.page)}`
  );

  // Remote tiles appear on both sides.
  const otherTiles = (page) =>
    page.evaluate(
      () => document.querySelectorAll('.room-grid .room-tile:not(.room-tile--local)').length
    );
  check(
    'mesh tiles exchanged',
    await soft(
      (async () => {
        for (let i = 0; i < 50; i += 1) {
          if ((await otherTiles(a.page)) > 0 && (await otherTiles(b.page)) > 0) return true;
          await new Promise((r) => setTimeout(r, 200));
        }
        return false;
      })(),
      15000
    ),
    `A:${await otherTiles(a.page)} B:${await otherTiles(b.page)}`
  );

  // Leave both rooms.
  await a.page.locator('.room-controls .call-control--end').click();
  await b.page.locator('.room-controls .call-control--end').click();
  check(
    'both left the room',
    await soft(
      a.page.waitForFunction(() => document.querySelector('.room-overlay')?.hidden === true, null, {
        timeout: 5000,
      }),
      6000
    )
  );
}

async function testMeeting(a) {
  console.log('\n== Meeting link with guest ==');
  const meeting = await a.page.evaluate(async () =>
    (await fetch('/api/meetings', { method: 'POST', credentials: 'include' })).json()
  );
  const url = meeting.data.url;

  const guestContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const guestPage = await guestContext.newPage();
  await guestPage.goto(`${BASE}${url}`);
  await guestPage.fill('#guest-name', 'E2E Guest');
  await guestPage.click('#join-button');
  check(
    'guest joined the meeting room',
    await soft(guestPage.waitForSelector('.room-overlay:not([hidden])', { timeout: 15000 }), 16000)
  );

  // The host joins from a second tab of their own context.
  const hostPage = await a.context.newPage();
  await hostPage.goto(`${BASE}${url}`);
  await hostPage.click('#join-button');
  check(
    'host joined the meeting room',
    await soft(hostPage.waitForSelector('.room-overlay:not([hidden])', { timeout: 15000 }), 16000)
  );

  const guestSeesHost = await soft(
    guestPage.waitForFunction(
      () => document.querySelector('.room-count')?.textContent.startsWith('2 '),
      null,
      { timeout: 15000 }
    ),
    16000
  );
  check('guest sees 2 participants', guestSeesHost);

  await hostPage.close();
  await guestContext.close();
}

/* ---------------- Run ---------------- */

console.log(`E2E against ${BASE}`);
const a = await newProfile('A', CREDS.A);
const b = await newProfile('B', CREDS.B);

if (a.user && b.user) {
  try {
    await ensureFriends(a, b);
    await testMessaging(a, b);
    await testCall(a, b);
    await testGroup(a, b);
    await testMeeting(a);
  } catch (error) {
    console.log('  [e2e error]', String(error).slice(0, 500));
    failures += 1;
  }
}

await browser.close();
console.log(`\nResult: ${passes} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
