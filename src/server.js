import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import crypto from 'node:crypto';
import { db } from './db.js';
import { createDraftAccount, readAccountDeals } from './metaapi.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.FANDSCALPING_API_KEY;
if (!API_KEY || API_KEY.length < 32) {
  console.error('FANDSCALPING_API_KEY wajib diisi dengan secret acak minimal 32 karakter.');
  process.exit(1);
}
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: (process.env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean), credentials: false }));
app.use(express.json({ limit: '200kb' }));

function auth(req, res, next) {
  const supplied = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(supplied); const b = Buffer.from(API_KEY);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'API key tidak valid.' });
  next();
}
app.get('/health', (_req, res) => res.json({ ok: true, service: 'Fandscalping MT5 Bridge', time: new Date().toISOString() }));
app.use('/api', auth);

app.get('/api/mt5/accounts', (req, res) => {
  const appAccountId = String(req.query.appAccountId || '');
  if (!appAccountId) return res.status(400).json({ error: 'appAccountId wajib diisi.' });
  const rows = db.prepare(`SELECT id, app_account_id AS appAccountId, name, broker_server AS brokerServer,
    environment, platform, created_at AS createdAt, last_sync_at AS lastSyncAt, last_status AS status
    FROM mt5_accounts WHERE app_account_id = ? ORDER BY created_at DESC`).all(appAccountId);
  res.json({ accounts: rows });
});

app.post('/api/mt5/accounts', async (req, res) => {
  try {
    const { appAccountId, name, server, environment = 'demo' } = req.body || {};
    if (!appAccountId || !name || !server) return res.status(400).json({ error: 'appAccountId, name, dan server wajib diisi.' });
    if (!['demo', 'real'].includes(environment)) return res.status(400).json({ error: 'environment harus demo atau real.' });
    const { account, configurationLink } = await createDraftAccount({ name: String(name).slice(0, 80), server: String(server).slice(0, 120) });
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO mt5_accounts (id, app_account_id, metaapi_account_id, name, broker_server, environment, created_at, last_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'AWAITING_CREDENTIALS')`).run(id, String(appAccountId), account.id, String(name), String(server), environment, new Date().toISOString());
    res.status(201).json({ id, configurationLink, status: 'AWAITING_CREDENTIALS', message: 'Buka tautan konfigurasi MetaApi dan masukkan Investor Password untuk akses read-only.' });
  } catch (error) {
    console.error('create account:', error);
    res.status(502).json({ error: safeError(error) });
  }
});

app.post('/api/mt5/accounts/:id/sync', async (req, res) => {
  try {
    const row = db.prepare('SELECT * FROM mt5_accounts WHERE id = ? AND app_account_id = ?').get(req.params.id, String(req.body?.appAccountId || ''));
    if (!row) return res.status(404).json({ error: 'Akun MT5 tidak ditemukan untuk profil jurnal ini.' });
    const { deals, accountInfo, connected } = await readAccountDeals(row.metaapi_account_id);
    const normalized = normalizeClosingDeals(deals, row);
    const insert = db.prepare(`INSERT OR IGNORE INTO mt5_deals (id, mt5_account_id, app_account_id, deal_ticket, position_id, payload_json, imported_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const now = new Date().toISOString();
    const tx = db.transaction(items => { for (const item of items) insert.run(item.id, row.id, row.app_account_id, item.ticket, item.positionId, JSON.stringify(item.trade), now); });
    tx(normalized);
    const fresh = db.prepare(`SELECT payload_json FROM mt5_deals WHERE mt5_account_id = ? ORDER BY imported_at ASC`).all(row.id)
      .map(x => JSON.parse(x.payload_json));
    db.prepare('UPDATE mt5_accounts SET last_sync_at = ?, last_status = ? WHERE id = ?').run(now, connected ? 'CONNECTED' : 'DISCONNECTED', row.id);
    res.json({ connected, syncedAt: now, importedCount: normalized.length, trades: fresh, accountInfo });
  } catch (error) {
    console.error('sync:', error);
    res.status(502).json({ error: safeError(error) });
  }
});


// Background sync: continues collecting closed MT5 deals while the APK is closed.
// Requires an always-on paid hosting instance and persistent storage for SQLite.
const SYNC_INTERVAL_MS = Math.max(30000, Number(process.env.SYNC_INTERVAL_MS || 60000));
let backgroundSyncRunning = false;
async function runBackgroundSync() {
  if (backgroundSyncRunning) return;
  backgroundSyncRunning = true;
  try {
    const rows = db.prepare('SELECT * FROM mt5_accounts').all();
    for (const row of rows) {
      try {
        const { deals, connected } = await readAccountDeals(row.metaapi_account_id);
        const normalized = normalizeClosingDeals(deals, row);
        const insert = db.prepare(`INSERT OR IGNORE INTO mt5_deals (id, mt5_account_id, app_account_id, deal_ticket, position_id, payload_json, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
        const now = new Date().toISOString();
        const tx = db.transaction(items => {
          for (const item of items) insert.run(item.id, row.id, row.app_account_id, item.ticket, item.positionId, JSON.stringify(item.trade), now);
        });
        tx(normalized);
        db.prepare('UPDATE mt5_accounts SET last_sync_at = ?, last_status = ? WHERE id = ?')
          .run(now, connected ? 'CONNECTED' : 'DISCONNECTED', row.id);
      } catch (error) {
        const msg = safeError(error);
        console.error(`Background sync failed for account ${row.id}: ${msg}`);
        db.prepare('UPDATE mt5_accounts SET last_status = ? WHERE id = ?').run('SYNC_ERROR', row.id);
      }
    }
  } finally {
    backgroundSyncRunning = false;
  }
}

// Initial scan after startup, then repeat independently of APK activity.
setTimeout(() => { runBackgroundSync().catch(e => console.error('Initial background sync:', safeError(e))); }, 15000);
setInterval(() => { runBackgroundSync().catch(e => console.error('Background sync:', safeError(e))); }, SYNC_INTERVAL_MS);

app.delete('/api/mt5/accounts/:id', async (req, res) => {
  const row = db.prepare('SELECT * FROM mt5_accounts WHERE id = ? AND app_account_id = ?').get(req.params.id, String(req.body?.appAccountId || ''));
  if (!row) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
  try {
    const { getMetaApi } = await import('./metaapi.js');
    const account = await getMetaApi().metatraderAccountApi.getAccount(row.metaapi_account_id);
    await account.undeploy();
  } catch (e) { console.warn('MetaApi undeploy warning:', e.message); }
  db.prepare('DELETE FROM mt5_deals WHERE mt5_account_id = ?').run(row.id);
  db.prepare('DELETE FROM mt5_accounts WHERE id = ?').run(row.id);
  res.json({ deleted: true });
});

function normalizeClosingDeals(deals, accountRow) {
  const list = Array.isArray(deals) ? deals : Object.values(deals || {});
  const entries = new Map();
  for (const d of list) {
    const entry = String(d.entryType ?? d.entry ?? '').toUpperCase();
    const pid = String(d.positionId ?? d.position ?? '');
    if (!pid) continue;
    if (entry.includes('IN') || entry === '0') {
      const arr = entries.get(pid) || [];
      arr.push(d); entries.set(pid, arr);
    }
  }
  const output = [];
  for (const d of list) {
    const entryType = String(d.entryType ?? d.entry ?? '').toUpperCase();
    const isOut = entryType.includes('OUT') || entryType.includes('OUT_BY') || entryType === '1' || entryType === '2';
    if (!isOut) continue;
    const pid = String(d.positionId ?? d.position ?? '');
    const ticket = String(d.id ?? d.ticket ?? d.deal ?? `${pid}-${d.time || d.timeMsc || output.length}`);
    if (!pid || !ticket) continue;
    const openDeals = entries.get(pid) || [];
    const totalVolume = openDeals.reduce((s, x) => s + Number(x.volume || 0), 0);
    const entryPrice = totalVolume > 0
      ? openDeals.reduce((s, x) => s + Number(x.price || 0) * Number(x.volume || 0), 0) / totalVolume
      : Number(d.price || 0);
    const first = openDeals[0] || {};
    const rawType = String(first.type ?? d.type ?? '').toUpperCase();
    const buy = rawType.includes('BUY') || rawType === '0';
    const timeValue = d.time || d.timeMsc || d.timeCreated || Date.now();
    const date = typeof timeValue === 'number'
      ? new Date(timeValue > 1e12 ? timeValue : timeValue * 1000).toISOString()
      : new Date(timeValue).toISOString();
    const pnl = Number(d.profit || 0) + Number(d.commission || 0) + Number(d.swap || 0) + Number(d.fee || 0);
    const trade = {
      id: `mt5:${accountRow.id}:${ticket}`,
      date,
      asset: String(d.symbol || first.symbol || 'UNKNOWN').toUpperCase(),
      position: buy ? 'BUY' : 'SELL',
      entry: Number(entryPrice || 0),
      exit: Number(d.price || 0),
      qty: Number(d.volume || 0),
      pnl,
      emosi: 'Auto-Sync MT5',
      notes: `MT5 ${accountRow.broker_server} | Deal ${ticket} | Position ${pid}`,
      img: '',
      source: 'metaapi',
      mt5AccountId: accountRow.id,
      mt5DealTicket: ticket,
      mt5PositionId: pid
    };
    output.push({ id: trade.id, ticket, positionId: pid, trade });
  }
  return output;
}
function safeError(error) {
  const msg = String(error?.message || error || 'Unknown error');
  // Never return tokens, passwords, or raw upstream response bodies to the browser.
  if (/token|password|authorization/i.test(msg)) return 'MetaApi gagal memproses akun. Periksa konfigurasi akun/server di MetaApi.';
  return msg.slice(0, 240);
}

app.listen(PORT, () => console.log(`Fandscalping MT5 Bridge listening on :${PORT}`));
