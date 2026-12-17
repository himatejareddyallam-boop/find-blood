import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import * as admin from 'firebase-admin';
import nodemailer from 'nodemailer';

let fcmMessaging: admin.messaging.Messaging | null = null;
try {
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (saRaw) {
    const parsed = JSON.parse(saRaw) as admin.ServiceAccount;
    if (!admin.apps.length) {
      admin.initializeApp({ credential: admin.credential.cert(parsed) });
    }
    fcmMessaging = admin.messaging();
    console.log('[FindBlood FCM] Firebase Admin Messaging initialized');
  }
} catch (err) {
  console.warn('[FindBlood FCM] Disabled:', (err as Error).message);
}

const PORT = Number(process.env.PORT || 5050);
const OTP_PEPPER = process.env.OTP_PEPPER || 'find-blood-local-pepper';
const COOLDOWN_MS = 100 * 24 * 60 * 60 * 1000;
const MAX_FOLLOW_UPS = 3;
const DATA_DIR = path.resolve(__dirname, '../../../data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

type RequestStatus =
  | 'WAITING_FOR_DONOR'
  | 'DONOR_ON_THE_WAY'
  | 'GOT_THE_BLOOD'
  | 'DIDNT_GET_IT';

interface StoredSession {
  anonymousId: string;
  emailHash: string;
  bloodGroup: string;
  zoneGeohash4: string;
  zoneGeohash5: string;
  timezone: string;
  fcmToken?: string | null;
  createdAt: number;
}

interface StoredRequest {
  id: string;
  requesterAnonId: string;
  requesterFcmToken?: string | null;
  bloodGroup: string;
  unitsNeeded: number;
  hospitalLandmark: string;
  centerGeohash5: string;
  targetGeohash4Topics: string[];
  targetGeohash5Cells: string[];
  status: RequestStatus;
  handoffCode: string;
  acceptedByAnonId: string | null;
  acceptedByEmailHash: string | null;
  acceptedByFcmToken?: string | null;
  acceptedAt: number | null;
  followUpCount: number;
  maxFollowUps: number;
  lastFollowUpAt: number | null;
  nextFollowUpAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredMessage {
  id: string;
  requestId: string;
  senderRole: 'REQUESTER' | 'DONOR';
  text: string;
  sentAt: number;
}

interface DbSchema {
  otpChallenges: Record<string, { emailHash: string; codeHash: string; expiresAt: number }>;
  sessions: Record<string, StoredSession>;
  donorCooldowns: Record<string, number>;
  requests: Record<string, StoredRequest>;
  messages: Record<string, StoredMessage[]>;
  reports?: Array<{ id: string; requestId: string; reporterAnonId: string; reason: string; createdAt: number }>;
}

function loadDb(): DbSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial: DbSchema = {
      otpChallenges: {},
      sessions: {},
      donorCooldowns: {},
      requests: {},
      messages: {},
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) as DbSchema;
}

function saveDb(db: DbSchema): void {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function hmacEmail(email: string): string {
  return crypto
    .createHmac('sha256', OTP_PEPPER)
    .update(email.trim().toLowerCase())
    .digest('hex');
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getNext730PmUtc(timezone: string, fromMs = Date.now()): number {
  try {
    const date = new Date(fromMs);
    const localStr = date.toLocaleString('en-US', { timeZone: timezone || 'UTC' });
    const localNow = new Date(localStr);
    const offsetMs = date.getTime() - localNow.getTime();
    const targetLocal = new Date(localNow);
    targetLocal.setHours(19, 30, 0, 0);
    if (targetLocal.getTime() <= localNow.getTime()) {
      targetLocal.setDate(targetLocal.getDate() + 1);
    }
    return targetLocal.getTime() + offsetMs;
  } catch {
    return fromMs + 24 * 60 * 60 * 1000;
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(JSON.stringify(payload));
}

function requireAuth(db: DbSchema, req: http.IncomingMessage): StoredSession {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    throw new Error('Missing anonymous bearer token');
  }
  const token = auth.slice(7).trim();
  const session = db.sessions[hashToken(token)];
  if (!session) {
    throw new Error('Invalid or expired anonymous token');
  }
  return session;
}

function runFollowUpSweep(): void {
  const db = loadDb();
  const now = Date.now();
  let changed = false;

  for (const r of Object.values(db.requests)) {
    if (r.status !== 'DONOR_ON_THE_WAY' || !r.nextFollowUpAt || r.nextFollowUpAt > now) {
      continue;
    }
    if (r.followUpCount >= MAX_FOLLOW_UPS) {
      r.status = 'WAITING_FOR_DONOR';
      r.acceptedByAnonId = null;
      r.acceptedByEmailHash = null;
      r.acceptedAt = null;
      r.followUpCount = 0;
      r.nextFollowUpAt = null;
      r.updatedAt = now;
      changed = true;
    } else {
      r.followUpCount += 1;
      r.lastFollowUpAt = now;
      r.nextFollowUpAt = now + 24 * 60 * 60 * 1000;
      r.updatedAt = now;
      changed = true;
    }
  }

  if (changed) saveDb(db);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/health') {
    sendJson(res, 200, { ok: true, service: 'find-blood-local-api' });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const db = loadDb();

    if (urlPath === '/requestEmailOtp') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!email.includes('@')) {
        sendJson(res, 400, { error: 'Valid email is required' });
        return;
      }
      const emailHash = hmacEmail(email);
      const code = String(crypto.randomInt(100000, 999999));
      const challengeId = `chl_${crypto.randomUUID()}`;
      db.otpChallenges[challengeId] = {
        emailHash,
        codeHash: hashToken(code),
        expiresAt: Date.now() + 10 * 60 * 1000,
      };
      saveDb(db);

      let sentViaSmtp = false;
      if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
        await transporter.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: email,
          subject: 'Your Find Blood One-Time Passcode',
          text: `Your verification code is ${code}. It expires in 10 minutes. We do not store your email.`,
        });
        sentViaSmtp = true;
      } else {
        console.log(`[FindBlood OTP] EmailHash=${emailHash.slice(0, 12)}... Code=${code}`);
      }

      sendJson(res, 200, {
        challengeId,
        ...(sentViaSmtp ? {} : { demoOtpCode: code }),
      });
      return;
    }

    if (urlPath === '/verifyEmailOtp') {
      const challengeId = String(body.challengeId || '');
      const otpCode = String(body.otpCode || '').trim();
      const entry = db.otpChallenges[challengeId];
      if (!entry || Date.now() > entry.expiresAt || entry.codeHash !== hashToken(otpCode)) {
        sendJson(res, 400, { error: 'Invalid or expired OTP code' });
        return;
      }
      delete db.otpChallenges[challengeId];

      const anonymousToken = `anon_tok_${crypto.randomUUID()}`;
      const anonymousId = entry.emailHash.slice(0, 16);
      const cooldownUntil = db.donorCooldowns[entry.emailHash] ?? null;

      const stored: StoredSession = {
        anonymousId,
        emailHash: entry.emailHash,
        bloodGroup: String(body.bloodGroup || 'O-'),
        zoneGeohash4: String(body.zoneGeohash4 || ''),
        zoneGeohash5: String(body.zoneGeohash5 || ''),
        timezone: String(body.timezone || 'UTC'),
        fcmToken: body.fcmToken ? String(body.fcmToken) : null,
        createdAt: Date.now(),
      };
      db.sessions[hashToken(anonymousToken)] = stored;
      saveDb(db);

      // Subscribe donor's device token to their 25km geohash4 topics
      if (fcmMessaging && stored.fcmToken && Array.isArray(body.subscribeTopics)) {
        const topics = (body.subscribeTopics as unknown[]).map(String).slice(0, 15);
        await Promise.allSettled(
          topics.map((h) => fcmMessaging!.subscribeToTopic(stored.fcmToken!, `geohash_${h}`))
        );
      }

      sendJson(res, 200, {
        session: {
          anonymousToken,
          anonymousId,
          bloodGroup: stored.bloodGroup,
          zoneGeohash4: stored.zoneGeohash4,
          zoneGeohash5: stored.zoneGeohash5,
          timezone: stored.timezone,
          cooldownUntil: cooldownUntil && cooldownUntil > Date.now() ? cooldownUntil : null,
          createdAt: stored.createdAt,
        },
      });
      return;
    }

    const session = requireAuth(db, req);

    if (urlPath === '/getZoneRequests') {
      const zone4 = String(body.zoneGeohash4 || session.zoneGeohash4);
      const requests = Object.values(db.requests)
        .filter(
          (r) =>
            r.requesterAnonId === session.anonymousId ||
            r.acceptedByAnonId === session.anonymousId ||
            r.targetGeohash4Topics.includes(zone4)
        )
        .map(({ acceptedByEmailHash: _e, ...safe }) => safe)
        .sort((a, b) => b.createdAt - a.createdAt);

      const messagesByRequest: Record<string, StoredMessage[]> = {};
      for (const r of requests) {
        if (
          r.requesterAnonId === session.anonymousId ||
          r.acceptedByAnonId === session.anonymousId
        ) {
          messagesByRequest[r.id] = db.messages[r.id] || [];
        }
      }

      const dueFollowUpReq = Object.values(db.requests).find(
        (r) =>
          r.acceptedByAnonId === session.anonymousId &&
          r.status === 'DONOR_ON_THE_WAY' &&
          r.followUpCount > 0 &&
          r.lastFollowUpAt &&
          Date.now() - r.lastFollowUpAt < 12 * 60 * 60 * 1000
      );

      sendJson(res, 200, {
        requests,
        messagesByRequest,
        pendingFollowUp: dueFollowUpReq
          ? {
              requestId: dueFollowUpReq.id,
              dayNumber: dueFollowUpReq.followUpCount,
              scheduledFor: dueFollowUpReq.lastFollowUpAt,
              hospitalLandmark: dueFollowUpReq.hospitalLandmark,
              bloodGroup: dueFollowUpReq.bloodGroup,
            }
          : null,
      });
      return;
    }

    if (urlPath === '/broadcastBloodRequest') {
      const now = Date.now();
      const id = `req_${crypto.randomUUID().slice(0, 8)}`;
      const reqDoc: StoredRequest = {
        id,
        requesterAnonId: session.anonymousId,
        requesterFcmToken: session.fcmToken || null,
        bloodGroup: String(body.bloodGroup || 'O-'),
        unitsNeeded: Number(body.unitsNeeded || 1),
        hospitalLandmark: String(body.hospitalLandmark || '').trim(),
        centerGeohash5: String(body.centerGeohash5 || session.zoneGeohash5),
        targetGeohash4Topics: Array.isArray(body.targetGeohash4Topics)
          ? body.targetGeohash4Topics.map(String)
          : [],
        targetGeohash5Cells: Array.isArray(body.targetGeohash5Cells)
          ? body.targetGeohash5Cells.map(String)
          : [],
        status: 'WAITING_FOR_DONOR',
        handoffCode: `FB-${crypto.randomInt(1000, 9999)}`,
        acceptedByAnonId: null,
        acceptedByEmailHash: null,
        acceptedByFcmToken: null,
        acceptedAt: null,
        followUpCount: 0,
        maxFollowUps: MAX_FOLLOW_UPS,
        lastFollowUpAt: null,
        nextFollowUpAt: null,
        createdAt: now,
        updatedAt: now,
      };
      db.requests[id] = reqDoc;
      db.messages[id] = [];
      saveDb(db);

      if (fcmMessaging) {
        const topics = reqDoc.targetGeohash4Topics.slice(0, 15);
        await Promise.allSettled(
          topics.map((hash) =>
            fcmMessaging!.send({
              topic: `geohash_${hash}`,
              notification: {
                title: `Urgent ${reqDoc.bloodGroup} Blood Needed`,
                body: `${reqDoc.hospitalLandmark} · Zone #${reqDoc.centerGeohash5}`,
              },
              data: {
                type: 'NEW_BLOOD_REQUEST',
                requestId: id,
                bloodGroup: reqDoc.bloodGroup,
                centerGeohash5: reqDoc.centerGeohash5,
              },
            })
          )
        );
      }

      const {
        acceptedByEmailHash: _e,
        requesterFcmToken: _rf,
        acceptedByFcmToken: _af,
        ...safe
      } = reqDoc;
      sendJson(res, 200, safe);
      return;
    }

    if (urlPath === '/acceptBloodRequest') {
      const cooldownUntil = db.donorCooldowns[session.emailHash];
      if (cooldownUntil && cooldownUntil > Date.now()) {
        sendJson(res, 403, { error: 'Donor is in 100-day recovery cooldown' });
        return;
      }
      const r = db.requests[String(body.requestId || '')];
      if (!r) {
        sendJson(res, 404, { error: 'Request not found' });
        return;
      }
      if (r.status !== 'WAITING_FOR_DONOR') {
        sendJson(res, 400, { error: 'Request already accepted or closed' });
        return;
      }
      const now = Date.now();
      r.status = 'DONOR_ON_THE_WAY';
      r.acceptedByAnonId = session.anonymousId;
      r.acceptedByEmailHash = session.emailHash;
      r.acceptedByFcmToken = session.fcmToken || null;
      r.acceptedAt = now;
      r.nextFollowUpAt = getNext730PmUtc(session.timezone, now);
      r.updatedAt = now;
      saveDb(db);

      if (fcmMessaging && r.requesterFcmToken) {
        await fcmMessaging
          .send({
            token: r.requesterFcmToken,
            notification: {
              title: 'Donor On The Way',
              body: `An anonymous ${session.bloodGroup} donor accepted your request (Code ${r.handoffCode}).`,
            },
            data: { type: 'DONOR_ON_THE_WAY', requestId: r.id },
          })
          .catch(() => {});
      }

      const {
        acceptedByEmailHash: _e,
        requesterFcmToken: _rf,
        acceptedByFcmToken: _af,
        ...safe
      } = r;
      sendJson(res, 200, safe);
      return;
    }

    if (urlPath === '/updateRequestStatus') {
      const r = db.requests[String(body.requestId || '')];
      if (!r) {
        sendJson(res, 404, { error: 'Request not found' });
        return;
      }
      if (r.requesterAnonId !== session.anonymousId) {
        sendJson(res, 403, { error: 'Only requester can update status' });
        return;
      }
      const status = String(body.status || '') as RequestStatus;
      r.status = status;
      r.updatedAt = Date.now();
      if (status === 'GOT_THE_BLOOD' || status === 'DIDNT_GET_IT') {
        r.nextFollowUpAt = null;
      }
      saveDb(db);

      const { acceptedByEmailHash: _e, ...safe } = r;
      sendJson(res, 200, safe);
      return;
    }

    if (urlPath === '/sendAnonymousRelay') {
      const requestId = String(body.requestId || '');
      const r = db.requests[requestId];
      if (!r) {
        sendJson(res, 404, { error: 'Request not found' });
        return;
      }
      const senderRole = r.requesterAnonId === session.anonymousId ? 'REQUESTER' : 'DONOR';
      const msg: StoredMessage = {
        id: `msg_${crypto.randomUUID().slice(0, 8)}`,
        requestId,
        senderRole,
        text: String(body.text || '').trim(),
        sentAt: Date.now(),
      };
      db.messages[requestId] = db.messages[requestId] || [];
      db.messages[requestId].push(msg);
      saveDb(db);

      if (fcmMessaging) {
        const targetToken =
          senderRole === 'REQUESTER' ? r.acceptedByFcmToken : r.requesterFcmToken;
        if (targetToken) {
          await fcmMessaging
            .send({
              token: targetToken,
              notification: {
                title: `Find Blood · ${senderRole === 'REQUESTER' ? 'Requester' : 'Donor'}`,
                body: msg.text.slice(0, 180),
              },
              data: { type: 'ANONYMOUS_RELAY', requestId, senderRole },
            })
            .catch(() => {});
        }
      }

      sendJson(res, 200, msg);
      return;
    }

    if (urlPath === '/triggerFollowUp') {
      const r = db.requests[String(body.requestId || '')];
      if (!r || r.status !== 'DONOR_ON_THE_WAY') {
        sendJson(res, 200, { prompt: null });
        return;
      }
      if (r.followUpCount >= MAX_FOLLOW_UPS) {
        r.status = 'WAITING_FOR_DONOR';
        r.acceptedByAnonId = null;
        r.acceptedByEmailHash = null;
        r.acceptedAt = null;
        r.followUpCount = 0;
        r.nextFollowUpAt = null;
        r.updatedAt = Date.now();
        saveDb(db);
        sendJson(res, 200, { prompt: null });
        return;
      }
      r.followUpCount += 1;
      r.lastFollowUpAt = Date.now();
      r.updatedAt = Date.now();
      saveDb(db);
      sendJson(res, 200, {
        prompt: {
          requestId: r.id,
          dayNumber: r.followUpCount,
          scheduledFor: r.lastFollowUpAt,
          hospitalLandmark: r.hospitalLandmark,
          bloodGroup: r.bloodGroup,
        },
      });
      return;
    }

    if (urlPath === '/respondFollowUp') {
      const r = db.requests[String(body.requestId || '')];
      const outcome = String(body.outcome || '');
      if (outcome === 'CONFIRMED_DONATION') {
        const cooldownUntil = Date.now() + COOLDOWN_MS;
        db.donorCooldowns[session.emailHash] = cooldownUntil;
        if (r) {
          r.status = 'GOT_THE_BLOOD';
          r.nextFollowUpAt = null;
          r.updatedAt = Date.now();
        }
        saveDb(db);
        sendJson(res, 200, { cooldownUntil, returnedToPool: false });
        return;
      }

      if (r && r.followUpCount >= MAX_FOLLOW_UPS) {
        r.status = 'WAITING_FOR_DONOR';
        r.acceptedByAnonId = null;
        r.acceptedByEmailHash = null;
        r.acceptedAt = null;
        r.followUpCount = 0;
        r.nextFollowUpAt = null;
        r.updatedAt = Date.now();
        saveDb(db);
        sendJson(res, 200, { cooldownUntil: null, returnedToPool: true });
        return;
      }

      sendJson(res, 200, { cooldownUntil: null, returnedToPool: false });
      return;
    }

    if (urlPath === '/reportContent') {
      const requestId = String(body.requestId || '');
      const reason = String(body.reason || 'Inappropriate or paid solicitation').slice(0, 200);
      db.reports = db.reports || [];
      db.reports.push({
        id: `rep_${crypto.randomUUID().slice(0, 8)}`,
        requestId,
        reporterAnonId: session.anonymousId,
        reason,
        createdAt: Date.now(),
      });
      saveDb(db);
      sendJson(res, 200, { reported: true });
      return;
    }

    if (urlPath === '/deleteAccount') {
      const auth = req.headers.authorization || '';
      const rawToken = auth.slice(7).trim();
      if (rawToken) {
        delete db.sessions[hashToken(rawToken)];
      }
      saveDb(db);
      sendJson(res, 200, { deleted: true });
      return;
    }

    sendJson(res, 404, { error: 'Unknown endpoint' });
  } catch (err) {
    sendJson(res, 400, { error: (err as Error).message });
  }
});

setInterval(runFollowUpSweep, 60 * 1000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Find Blood Local API listening on http://0.0.0.0:${PORT}`);
});
