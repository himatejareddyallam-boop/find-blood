import * as crypto from 'node:crypto';
import * as http from 'node:http';
import * as admin from 'firebase-admin';
import nodemailer from 'nodemailer';
import {
  createDataStore,
  RequestStatus,
  StoredMessage,
  StoredRequest,
  StoredSession,
} from './store';

const PORT = Number(process.env.PORT || 5050);
const OTP_PEPPER = process.env.OTP_PEPPER || 'find-blood-local-pepper';
const COOLDOWN_MS = 100 * 24 * 60 * 60 * 1000;
const MAX_FOLLOW_UPS = 3;
const ANDROID_CHANNEL_ID = 'urgent-blood';

const COMPATIBLE_DONORS: Record<string, string[]> = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
};

function toFcmTopic(geohash4: string, bloodGroup: string): string {
  const bgKey = bloodGroup.trim().toUpperCase().replace('+', 'p').replace('-', 'm');
  return `geohash_${geohash4}_${bgKey}`;
}

let fcmMessaging: admin.messaging.Messaging | null = null;
let firestoreEnabled = false;

try {
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (saRaw) {
    const parsed = JSON.parse(saRaw) as admin.ServiceAccount;
    if (!admin.apps.length) {
      admin.initializeApp({ credential: admin.credential.cert(parsed) });
    }
    fcmMessaging = admin.messaging();
    firestoreEnabled = true;
    console.log('[FindBlood] Firebase Admin (FCM + Firestore) initialized');
  }
} catch (err) {
  console.warn('[FindBlood] Firebase Admin disabled:', (err as Error).message);
}

const store = createDataStore(firestoreEnabled);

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

async function requireAuth(req: http.IncomingMessage): Promise<StoredSession> {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    throw new Error('Missing anonymous bearer token');
  }
  const token = auth.slice(7).trim();
  const session = await store.getSession(hashToken(token));
  if (!session) {
    throw new Error('Invalid or expired anonymous token');
  }
  return session;
}

function sanitizeRequest(r: StoredRequest) {
  const {
    acceptedByEmailHash: _e,
    requesterFcmToken: _rf,
    acceptedByFcmToken: _af,
    ...safe
  } = r;
  return safe;
}

async function runFollowUpSweep(): Promise<void> {
  const now = Date.now();
  const due = await store.listDueFollowUpRequests(now);

  for (const r of due) {
    if (r.followUpCount >= MAX_FOLLOW_UPS) {
      r.status = 'WAITING_FOR_DONOR';
      r.acceptedByAnonId = null;
      r.acceptedByEmailHash = null;
      r.acceptedByFcmToken = null;
      r.acceptedAt = null;
      r.followUpCount = 0;
      r.nextFollowUpAt = null;
      r.updatedAt = now;
      await store.saveRequest(r);
    } else {
      r.followUpCount += 1;
      r.lastFollowUpAt = now;
      r.nextFollowUpAt = now + 24 * 60 * 60 * 1000;
      r.updatedAt = now;
      await store.saveRequest(r);

      if (fcmMessaging && r.acceptedByFcmToken) {
        await fcmMessaging
          .send({
            token: r.acceptedByFcmToken,
            notification: {
              title: `Find Blood · Day ${r.followUpCount}/3 Check-In`,
              body: `Did you donate at ${r.hospitalLandmark}? Confirm to start your 100-day cooldown.`,
            },
            android: {
              priority: 'high',
              notification: {
                channelId: ANDROID_CHANNEL_ID,
                sound: 'default',
              },
            },
            data: {
              type: 'FOLLOW_UP_730PM',
              requestId: r.id,
              dayNumber: String(r.followUpCount),
            },
          })
          .catch(() => {});
      }
    }
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'find-blood-api',
      storage: store.isFirestore() ? 'firestore' : 'local-json',
      fcm: Boolean(fcmMessaging),
    });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);

    if (urlPath === '/requestEmailOtp') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!email.includes('@')) {
        sendJson(res, 400, { error: 'Valid email is required' });
        return;
      }
      const emailHash = hmacEmail(email);
      const code = String(crypto.randomInt(100000, 999999));
      const challengeId = `chl_${crypto.randomUUID()}`;
      await store.saveOtpChallenge(challengeId, {
        emailHash,
        codeHash: hashToken(code),
        expiresAt: Date.now() + 10 * 60 * 1000,
      });

      let sentViaEmail = false;
      const htmlBody = `
        <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:460px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:14px;">
          <h2 style="margin:0 0 8px;color:#e11d48;">Find Blood</h2>
          <p style="margin:0 0 16px;color:#374151;font-size:14px;">Use this one-time passcode to generate your anonymous token:</p>
          <div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#fff1f2;color:#e11d48;border-radius:10px;text-align:center;">${code}</div>
          <p style="margin:16px 0 0;color:#6b7280;font-size:12px;">Expires in 10 minutes. We never store your email address.</p>
        </div>
      `;

      if (process.env.BREVO_API_KEY?.trim()) {
        const brevoKey = process.env.BREVO_API_KEY.trim();
        const bRes = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': brevoKey,
          },
          body: JSON.stringify({
            sender: {
              name: 'Find Blood',
              email: process.env.SMTP_USER?.trim() || 'no-reply@findblood.app',
            },
            to: [{ email }],
            subject: `${code} is your Find Blood verification code`,
            htmlContent: htmlBody,
          }),
        });
        if (!bRes.ok) {
          const detail = await bRes.text().catch(() => '');
          throw new Error(`Brevo email error (${bRes.status}): ${detail.slice(0, 120)}`);
        }
        sentViaEmail = true;
      } else if (process.env.RESEND_API_KEY) {
        const rRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          },
          body: JSON.stringify({
            from: process.env.SMTP_FROM || 'Find Blood <onboarding@resend.dev>',
            to: [email],
            subject: `${code} is your Find Blood verification code`,
            html: htmlBody,
          }),
        });
        if (!rRes.ok) {
          throw new Error(`Email provider error (${rRes.status})`);
        }
        sentViaEmail = true;
      } else if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
        try {
          const port = Number(process.env.SMTP_PORT || 587);
          const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            connectionTimeout: 6000,
            greetingTimeout: 6000,
            socketTimeout: 6000,
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
          });
          await transporter.sendMail({
            from: process.env.SMTP_FROM || `Find Blood <${process.env.SMTP_USER}>`,
            to: email,
            subject: `${code} is your Find Blood verification code`,
            text: `Your Find Blood verification code is ${code}. It expires in 10 minutes. We do not store your email.`,
            html: htmlBody,
          });
          sentViaEmail = true;
        } catch (smtpErr) {
          console.warn('[FindBlood OTP] SMTP failed/blocked:', (smtpErr as Error).message);
        }
      } else {
        console.log(`[FindBlood OTP] EmailHash=${emailHash.slice(0, 12)}... Code=${code}`);
      }

      sendJson(res, 200, {
        challengeId,
        ...(sentViaEmail ? {} : { demoOtpCode: code }),
      });
      return;
    }

    if (urlPath === '/verifyEmailOtp') {
      const challengeId = String(body.challengeId || '');
      const otpCode = String(body.otpCode || '').trim();
      const entry = await store.getOtpChallenge(challengeId);
      if (!entry || Date.now() > entry.expiresAt || entry.codeHash !== hashToken(otpCode)) {
        sendJson(res, 400, { error: 'Invalid or expired OTP code' });
        return;
      }
      await store.deleteOtpChallenge(challengeId);

      const anonymousToken = `anon_tok_${crypto.randomUUID()}`;
      const anonymousId = entry.emailHash.slice(0, 16);
      const cooldownUntil = await store.getCooldown(entry.emailHash);

      const stored: StoredSession = {
        anonymousId,
        emailHash: entry.emailHash,
        displayName: body.displayName ? String(body.displayName).trim().slice(0, 60) : '',
        bloodGroup: String(body.bloodGroup || 'O-'),
        zoneGeohash4: String(body.zoneGeohash4 || ''),
        zoneGeohash5: String(body.zoneGeohash5 || ''),
        timezone: String(body.timezone || 'UTC'),
        fcmToken: body.fcmToken ? String(body.fcmToken) : null,
        createdAt: Date.now(),
      };
      await store.saveSession(hashToken(anonymousToken), stored);

      if (fcmMessaging && stored.fcmToken && Array.isArray(body.subscribeTopics)) {
        const topics = (body.subscribeTopics as unknown[]).map(String).slice(0, 15);
        await Promise.allSettled([
          // Unsubscribe from legacy blood-agnostic topics if previously subscribed
          ...topics.map((h) =>
            fcmMessaging!.unsubscribeFromTopic(stored.fcmToken!, `geohash_${h}`)
          ),
          // Subscribe only to (geohash4 + donor bloodGroup) topics
          ...topics.map((h) =>
            fcmMessaging!.subscribeToTopic(
              stored.fcmToken!,
              toFcmTopic(h, stored.bloodGroup)
            )
          ),
        ]);
      }

      sendJson(res, 200, {
        session: {
          anonymousToken,
          anonymousId,
          displayName: stored.displayName,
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

    if (urlPath === '/resolveMapLink') {
      const rawUrl = String(body.url || '').trim();
      if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
        sendJson(res, 400, { error: 'Valid Google Maps URL is required' });
        return;
      }

      const resp = await fetch(rawUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
      });
      const finalUrl = resp.url || rawUrl;
      const html = await resp.text();

      let lat: number | null = null;
      let lon: number | null = null;

      const urlPatterns = [
        /@(-?\d{1,2}\.\d{4,}),(-?\d{1,3}\.\d{4,})/,
        /!3d(-?\d{1,2}\.\d{4,})!4d(-?\d{1,3}\.\d{4,})/,
        /[?&](?:q|ll|center)=(-?\d{1,2}\.\d{4,})(?:%2C|,)(-?\d{1,3}\.\d{4,})/i,
      ];

      for (const pat of urlPatterns) {
        const m = finalUrl.match(pat);
        if (m) {
          const pLat = parseFloat(m[1]);
          const pLon = parseFloat(m[2]);
          if (pLat >= -90 && pLat <= 90 && pLon >= -180 && pLon <= 180) {
            lat = pLat;
            lon = pLon;
            break;
          }
        }
      }

      if (lat === null || lon === null) {
        const htmlCenter = html.match(
          /staticmap\?[^"']*center=(-?\d{1,2}\.\d{4,})(?:%2C|,)(-?\d{1,3}\.\d{4,})/i
        );
        if (htmlCenter) {
          lat = parseFloat(htmlCenter[1]);
          lon = parseFloat(htmlCenter[2]);
        }
      }

      let label: string | undefined;
      const placeMatch = finalUrl.match(/\/maps\/place\/([^/]+)/);
      if (placeMatch?.[1]) {
        label = decodeURIComponent(placeMatch[1].replace(/\+/g, ' '));
      }

      if (lat === null || lon === null) {
        sendJson(res, 422, {
          error: 'Could not extract coordinates from that link. Try long-pressing the pin in Google Maps to copy coordinates.',
          finalUrl,
          label,
        });
        return;
      }

      sendJson(res, 200, { lat, lon, label, finalUrl });
      return;
    }

    const session = await requireAuth(req);

    if (urlPath === '/getZoneRequests') {
      const zone4 = String(body.zoneGeohash4 || session.zoneGeohash4);
      const rawRequests = await store.listRequestsForUser(session.anonymousId, zone4);
      const requests = rawRequests
        .map(sanitizeRequest)
        .sort((a, b) => b.createdAt - a.createdAt);

      const messagesByRequest: Record<string, StoredMessage[]> = {};
      await Promise.all(
        rawRequests
          .filter(
            (r) =>
              r.requesterAnonId === session.anonymousId ||
              r.acceptedByAnonId === session.anonymousId
          )
          .map(async (r) => {
            messagesByRequest[r.id] = await store.listMessages(r.id);
          })
      );

      const dueFollowUpReq = rawRequests.find(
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
        meetingLat: typeof body.meetingLat === 'number' ? body.meetingLat : null,
        meetingLon: typeof body.meetingLon === 'number' ? body.meetingLon : null,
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
      await store.saveRequest(reqDoc);

      if (fcmMessaging) {
        const hashes = reqDoc.targetGeohash4Topics.slice(0, 15);
        const compatibleDonors = COMPATIBLE_DONORS[reqDoc.bloodGroup] || [reqDoc.bloodGroup];
        const targetTopics = hashes.flatMap((hash) =>
          compatibleDonors.map((donorBg) => toFcmTopic(hash, donorBg))
        );
        await Promise.allSettled(
          targetTopics.map((topic) =>
            fcmMessaging!.send({
              topic,
              notification: {
                title: `Urgent ${reqDoc.bloodGroup} Blood Needed`,
                body: `${reqDoc.hospitalLandmark} · Zone #${reqDoc.centerGeohash5}`,
              },
              android: {
                priority: 'high',
                notification: {
                  channelId: ANDROID_CHANNEL_ID,
                  sound: 'default',
                },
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

      sendJson(res, 200, sanitizeRequest(reqDoc));
      return;
    }

    if (urlPath === '/acceptBloodRequest') {
      const cooldownUntil = await store.getCooldown(session.emailHash);
      if (cooldownUntil && cooldownUntil > Date.now()) {
        sendJson(res, 403, { error: 'Donor is in 100-day recovery cooldown' });
        return;
      }
      const r = await store.getRequest(String(body.requestId || ''));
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
      await store.saveRequest(r);

      if (fcmMessaging && r.requesterFcmToken) {
        await fcmMessaging
          .send({
            token: r.requesterFcmToken,
            notification: {
              title: 'Donor On The Way',
              body: `An anonymous ${session.bloodGroup} donor accepted your request (Code ${r.handoffCode}).`,
            },
            android: {
              priority: 'high',
              notification: {
                channelId: ANDROID_CHANNEL_ID,
                sound: 'default',
              },
            },
            data: { type: 'DONOR_ON_THE_WAY', requestId: r.id },
          })
          .catch(() => {});
      }

      sendJson(res, 200, sanitizeRequest(r));
      return;
    }

    if (urlPath === '/updateRequestStatus') {
      const r = await store.getRequest(String(body.requestId || ''));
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
      await store.saveRequest(r);
      sendJson(res, 200, sanitizeRequest(r));
      return;
    }

    if (urlPath === '/sendAnonymousRelay') {
      const requestId = String(body.requestId || '');
      const r = await store.getRequest(requestId);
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
      await store.addMessage(msg);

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
              android: {
                priority: 'high',
                notification: {
                  channelId: ANDROID_CHANNEL_ID,
                  sound: 'default',
                },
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
      const r = await store.getRequest(String(body.requestId || ''));
      if (!r || r.status !== 'DONOR_ON_THE_WAY') {
        sendJson(res, 200, { prompt: null });
        return;
      }
      if (r.followUpCount >= MAX_FOLLOW_UPS) {
        r.status = 'WAITING_FOR_DONOR';
        r.acceptedByAnonId = null;
        r.acceptedByEmailHash = null;
        r.acceptedByFcmToken = null;
        r.acceptedAt = null;
        r.followUpCount = 0;
        r.nextFollowUpAt = null;
        r.updatedAt = Date.now();
        await store.saveRequest(r);
        sendJson(res, 200, { prompt: null });
        return;
      }
      r.followUpCount += 1;
      r.lastFollowUpAt = Date.now();
      r.updatedAt = Date.now();
      await store.saveRequest(r);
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
      const r = await store.getRequest(String(body.requestId || ''));
      const outcome = String(body.outcome || '');
      if (outcome === 'CONFIRMED_DONATION') {
        const cooldownUntil = Date.now() + COOLDOWN_MS;
        await store.setCooldown(session.emailHash, cooldownUntil);
        if (r) {
          r.status = 'GOT_THE_BLOOD';
          r.nextFollowUpAt = null;
          r.updatedAt = Date.now();
          await store.saveRequest(r);
        }
        sendJson(res, 200, { cooldownUntil, returnedToPool: false });
        return;
      }

      if (r && r.followUpCount >= MAX_FOLLOW_UPS) {
        r.status = 'WAITING_FOR_DONOR';
        r.acceptedByAnonId = null;
        r.acceptedByEmailHash = null;
        r.acceptedByFcmToken = null;
        r.acceptedAt = null;
        r.followUpCount = 0;
        r.nextFollowUpAt = null;
        r.updatedAt = Date.now();
        await store.saveRequest(r);
        sendJson(res, 200, { cooldownUntil: null, returnedToPool: true });
        return;
      }

      sendJson(res, 200, { cooldownUntil: null, returnedToPool: false });
      return;
    }

    if (urlPath === '/reportContent') {
      const requestId = String(body.requestId || '');
      const reason = String(body.reason || 'Inappropriate or paid solicitation').slice(0, 200);
      await store.addReport({
        id: `rep_${crypto.randomUUID().slice(0, 8)}`,
        requestId,
        reporterAnonId: session.anonymousId,
        reason,
        createdAt: Date.now(),
      });
      sendJson(res, 200, { reported: true });
      return;
    }

    if (urlPath === '/deleteAccount') {
      const auth = req.headers.authorization || '';
      const rawToken = auth.slice(7).trim();
      if (rawToken) {
        await store.deleteSession(hashToken(rawToken));
      }
      sendJson(res, 200, { deleted: true });
      return;
    }

    if (urlPath === '/updateProfile') {
      const auth = req.headers.authorization || '';
      const rawToken = auth.slice(7).trim();
      const prevBlood = session.bloodGroup;
      const nextBlood = body.bloodGroup ? String(body.bloodGroup) : session.bloodGroup;
      const nextZone4 = body.zoneGeohash4 ? String(body.zoneGeohash4) : session.zoneGeohash4;
      const nextZone5 = body.zoneGeohash5 ? String(body.zoneGeohash5) : session.zoneGeohash5;
      const nextFcm = body.fcmToken ? String(body.fcmToken) : session.fcmToken || null;

      const updated: StoredSession = {
        ...session,
        bloodGroup: nextBlood,
        zoneGeohash4: nextZone4,
        zoneGeohash5: nextZone5,
        fcmToken: nextFcm,
      };
      if (rawToken) {
        await store.saveSession(hashToken(rawToken), updated);
      }

      if (fcmMessaging && nextFcm && Array.isArray(body.subscribeTopics)) {
        const topics = (body.subscribeTopics as unknown[]).map(String).slice(0, 15);
        await Promise.allSettled([
          ...topics.map((h) =>
            fcmMessaging!.unsubscribeFromTopic(nextFcm, toFcmTopic(h, prevBlood))
          ),
          ...topics.map((h) =>
            fcmMessaging!.subscribeToTopic(nextFcm, toFcmTopic(h, nextBlood))
          ),
        ]);
      }

      sendJson(res, 200, {
        bloodGroup: updated.bloodGroup,
        zoneGeohash4: updated.zoneGeohash4,
        zoneGeohash5: updated.zoneGeohash5,
      });
      return;
    }

    sendJson(res, 404, { error: 'Unknown endpoint' });
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.toLowerCase().includes('anonymous token') ? 401 : 400;
    sendJson(res, status, { error: msg });
  }
});

setInterval(() => {
  runFollowUpSweep().catch(() => {});
}, 60 * 1000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Find Blood API listening on http://0.0.0.0:${PORT} (storage=${store.isFirestore() ? 'firestore' : 'local-json'})`);
});
