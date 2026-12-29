/* Sends push notifications for every family in the shared database.
   Runs every 10 minutes from .github/workflows/notify.yml, in Israel time (TZ=Asia/Jerusalem).

   - Parents: a photo is waiting for approval.
   - The sender: their photo was approved or not approved.
   - Everyone else: someone finished a chore.
   - A swap request to the person it was sent to.
   - 17:00, and again at 20:00 if still not done: "your turn today".
     Not sent when the chore is done, or when its photo is waiting for a parent's approval.
   Only the family's fixed home (HOME_FAMILY) is notified: phones are still registered in the home they
   used before it, where nothing is marked as done any more, so its reminders were always wrong.
   Each member's notification rule (all days / weekend only / off) is set in the app's settings. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import admin from 'firebase-admin';
import webpush from 'web-push';
import { JSDOM, VirtualConsole } from 'jsdom';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const DRY = process.argv.includes('--dry');
const REMINDERS = [17, 20];          // hours, Israel time
const REMINDER_TTL = 1800;           // seconds: a phone that was off doesn't get an old reminder for a chore done since
const RECENT = 3 * 3600e3;           // ignore events older than this (e.g. after a long outage)
const WEEKEND = [5, 6];              // Friday, Saturday
const COLLS = ['members', 'chores', 'done', 'config', 'profiles', 'thanks', 'swaps', 'pending', 'subs'];

const sa = process.env.FIREBASE_SERVICE_ACCOUNT, vapidPriv = process.env.VAPID_PRIVATE_KEY;
if (!sa || !vapidPriv) {
  console.log('Missing secrets:', [!sa && 'FIREBASE_SERVICE_ACCOUNT', !vapidPriv && 'VAPID_PRIVATE_KEY'].filter(Boolean).join(', '), '- nothing to do.');
  process.exit(0);
}
try { JSON.parse(sa); } catch (e) { console.error('FIREBASE_SERVICE_ACCOUNT is not valid JSON: paste the whole downloaded file, from { to }.'); process.exit(1); }
const cfgText = fs.readFileSync(path.join(root, 'firebase-config.js'), 'utf8');
const HOME = (cfgText.match(/HOME_FAMILY\s*=\s*"([^"]*)"/) || [])[1] || '';
const vapidPub = cfgText.match(/VAPID_PUBLIC_KEY\s*=\s*"([^"]+)"/)[1];
/* check the private key belongs to the public key in the site, without printing either */
{
  let okKey = false;
  try {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(vapidPriv.trim(), 'base64url'));
    okKey = ecdh.getPublicKey().toString('base64url') === vapidPub;
  } catch (_) {}
  if (!okKey) { console.error('VAPID_PRIVATE_KEY does not match the public key in firebase-config.js: paste the value from VAPID_PRIVATE_KEY.txt.'); process.exit(1); }
  console.log('VAPID key: OK');
}
webpush.setVapidDetails('https://github.com/avivsorek-tech/sorek-house-', vapidPub, vapidPriv.trim());
try { admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) }); }
catch (e) { console.error('FIREBASE_SERVICE_ACCOUNT is not a Firebase service account file: paste the whole file from Project settings > Service accounts.'); process.exit(1); }
const db = admin.firestore();
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const now = Date.now(), d = new Date(), hour = d.getHours(), dow = d.getDay();
const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/* Run the app's own code on the family's data, so "whose turn is it" is exactly what the app shows. */
function logicFor(S) {
  const vc = new VirtualConsole();
  const dom = new JSDOM(html, {
    url: 'https://example.invalid/', runScripts: 'dangerously', virtualConsole: vc, pretendToBeVisual: true,
    beforeParse(w) {
      w.localStorage.setItem('chores.data', JSON.stringify(S));
      w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    },
  });
  const L = dom.window.choresLogic;
  if (!L) throw new Error('app logic not found');
  return { L, close: () => dom.window.close() };
}

async function family(ref) {
  const S = {};
  await Promise.all(COLLS.map(async c => {
    const snap = await ref.collection(c).get();
    S[c] = {}; snap.forEach(x => { S[c][x.id] = x.data(); });
  }));
  const sentSnap = await ref.collection('notified').get();
  const sent = new Set(sentSnap.docs.map(x => x.id));
  const member = id => ({ ...(S.members[id] || {}), ...(S.profiles[id] || {}) });
  const name = id => member(id).name || 'מישהו';
  const chore = id => S.chores[id]?.name || 'מטלה';
  const allowed = id => { const r = member(id).ntf || 'all'; return r === 'all' || (r === 'weekend' && WEEKEND.includes(dow)); };
  const subs = Object.entries(S.subs);
  const out = [];   // {key, targets:[[id,sub]], msg, ttl}
  /* every event is marked as handled even when nobody gets it (e.g. weekend-only on a weekday), so it isn't sent later */
  const queue = (key, targets, msg, ttl) => { if (!sent.has(key)) out.push({ key, targets, msg, ttl }); };
  const toMember = id => allowed(id) ? subs.filter(([, s]) => s.m === id) : [];
  const toParents = () => subs.filter(([, s]) => s.parent && allowed(s.m));
  const toAllBut = id => subs.filter(([, s]) => s.m !== id && S.members[s.m] && allowed(s.m));

  for (const [k, q] of Object.entries(S.pending)) {
    if (now - (q.at || 0) > RECENT) continue;
    if (!q.no) queue(`p_${k}_${q.at}`, toParents(), { title: '📷 תמונה לאישור', body: `${name(q.by)} שלח/ה תמונה של "${chore(q.c)}"`, tag: 'p' + k });
    else queue(`n_${k}_${q.at}`, toMember(q.by), { title: 'התמונה לא אושרה', body: `"${chore(q.c)}"${q.why ? ': ' + q.why : ''}. אפשר לצלם שוב.`, tag: 'n' + k });
  }
  for (const [k, x] of Object.entries(S.done)) {
    if (now - (x.at || 0) > RECENT) continue;
    if (x.photo) queue(`a_${k}`, toMember(x.by), { title: '✅ התמונה אושרה!', body: `"${chore(x.c)}" · ${x.m ? `${x.m / 100} ₪` : `+${x.p | 0} נקודות`}`, tag: 'a' + k });
    queue(`d_${k}`, toAllBut(x.by), { title: '🎉 מטלה בוצעה', body: `${name(x.by)} סיים/ה את "${chore(x.c)}"`, tag: 'd' + k });
  }
  for (const [k, w] of Object.entries(S.swaps)) {
    if (w.st !== 'p' || now - (w.at || 0) > RECENT) continue;
    queue(`s_${k}_${w.at}`, toMember(w.to), { title: '🔁 בקשת החלפה', body: `${name(w.from)} מבקש/ת שתעשה/י את "${chore(S.swaps[k].c)}"`, tag: 's' + k });
  }
  /* a one-time family message, kept in the database (not in this public repository) and deleted once sent */
  const bc = S.config.broadcast;
  if (process.env.SEND_BROADCAST && bc && bc.body) {
    const to = Array.isArray(bc.to) && bc.to.length ? bc.to : Object.keys(S.members);
    out.push({ key: `b_${now}`, targets: subs.filter(([, s]) => to.includes(s.m)), msg: { title: bc.title || 'מטלות הבית', body: bc.body, tag: 'b' + now } });
    if (!DRY) await ref.collection('config').doc('broadcast').delete();
  }
  if (process.env.SEND_TEST && (!HOME || ref.id === HOME)) out.push({ key: `t_${now}`, targets: process.env.SEND_TEST === 'all' ? subs : subs.filter(([, s]) => s.parent), msg: { title: '🔔 בדיקת התראות', body: 'ההתראות של מטלות הבית עובדות!', tag: 'test' } });
  const slot = REMINDERS.filter(h => hour >= h && hour < h + 2).pop();
  if (slot !== undefined) {
    const { L, close } = logicFor(S);
    try {
      for (const c of L.chores()) {
        const who = L.turnOf(c);
        const k = L.doneKey(c, L.period(c)), photo = S.pending[k];
        if (!who || S.done[k] || (photo && !photo.no)) continue;
        const key = `r_${ymd}_${slot}_${c.id}`;
        queue(key, toMember(who), { title: slot >= 20 ? '⏰ עוד לא מאוחר' : '🧹 התור שלך היום', body: slot >= 20 ? `"${c.name}" עדיין מחכה לך` : `היום התור שלך: "${c.name}"`, tag: 'r' + c.id }, REMINDER_TTL);
      }
    } finally { close(); }
  }

  for (const { key, targets, msg, ttl = 6 * 3600 } of out) {
    if (DRY) { console.log(ref.id, key, targets.map(([, s]) => s.m), msg); continue; }
    for (const [sid, s] of targets) {
      /* the log is public: name the phone only by the first letters of its member's random id */
      const who = String(s.m || '').slice(-4);
      try { const r = await webpush.sendNotification(s.sub, JSON.stringify(msg), { TTL: ttl, urgency: 'high' }); if (process.env.SEND_TEST) console.log(`  phone of …${who}: accepted (${r.statusCode})`); }
      catch (e) {
        if (process.env.SEND_TEST) console.log(`  phone of …${who}: refused (${e.statusCode || e.message})`);
        if (e.statusCode === 404 || e.statusCode === 410) await ref.collection('subs').doc(sid).delete();
        else console.warn('push failed', e.statusCode || e.message);
      }
    }
    await ref.collection('notified').doc(key).set({ at: now });
  }
  /* forget old markers */
  for (const x of sentSnap.docs) if (now - (x.data().at || 0) > 7 * 864e5 && !DRY) await x.ref.delete();
  console.log(`${ref.id.slice(0, 3)}…: ${out.length} notifications, ${subs.length} phones`);
}

let fams;
try { fams = HOME ? [db.collection('families').doc(HOME)] : await db.collection('families').listDocuments(); await fams[0]?.collection('members').limit(1).get(); }
catch (e) { console.error('Could not reach Firebase with FIREBASE_SERVICE_ACCOUNT:', e.code || e.message); process.exit(1); }
console.log(`Firebase: OK (${fams.length} home${fams.length === 1 ? '' : 's'})`);
for (const f of fams) {
  try { await family(f); } catch (e) { console.error('family failed', e); process.exitCode = 1; }
}
