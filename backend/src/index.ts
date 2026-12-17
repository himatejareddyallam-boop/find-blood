import * as crypto from 'node:crypto';
import * as admin from 'firebase-admin';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import nodemailer from 'nodemailer';

admin.initializeApp();
const db = admin.firestore();
const messaging = admin.messaging();

const OTP_PEPPER = process.env.OTP_PEPPER || 'find-blood-dev-pepper-change-in-prod';
const COOLDOWN_MS = 100 * 24 * 60 * 60 * 1000;
const MAX_FOLLOW_UPS = 3;

type RequestStatus =
  | 'WAITING_FOR_DONOR'
  | 'DONOR_ON_THE_WAY'
  | 'GOT_THE_BLOOD'
  | 'DIDNT_GET_IT';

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
  // Compute next 7:30 PM using timezone offset if supported, defaulting to UTC+0
  const date = new Date(fromMs);
  const localStr = date.toLocaleString('en-US', { timeZone: timezone });
  const localNow = new Date(localStr);
  const offsetMs = date.getTime() - localNow.getTime();

  const targetLocal = new Date(localNow);
  targetLocal.setHours(19, 30, 0, 0);
  if (targetLocal.getTime() <= localNow.getTime()) {
    targetLocal.setDate(targetLocal.getDate() + 1);
  }
  return targetLocal.getTime() + offsetMs;
}

async function authenticateBearer(authHeader?: string) {
  if (!authHeader?.startsWith('Bearer ')) {
    throw new Error('Missing anonymous bearer token');
  }
  const rawToken = authHeader.slice(7).trim();
  const snap = await db.collection('sessions').doc(hashToken(rawToken)).get();
  if (!snap.exists) {
    throw new Error('Invalid or expired anonymous token');
  }
  return snap.data() as {
    anonymousId: string;
    emailHash: string;
    bloodGroup: string;
    zoneGeohash4: string;
    zoneGeohash5: string;
    timezone: string;
    fcmToken?: string;
  };
}

/**
 * 1. Email OTP Request: hashes email ephemerally, never stores raw email.
 */
export const requestEmailOtp = onRequest({ cors: true }, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email.includes('@')) {
      res.status(400).json({ error: 'Valid email is required' });
      return;
    }

    const emailHash = hmacEmail(email);
    const code = String(crypto.randomInt(100000, 999999));
    const challengeId = `chl_${crypto.randomUUID()}`;

    await db.collection('otpChallenges').doc(challengeId).set({
      emailHash,
      codeHash: hashToken(code),
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || 'no-reply@findblood.local',
        to: email,
        subject: 'Your Find Blood One-Time Passcode',
        text: `Your verification code is ${code}. It expires in 10 minutes. We do not store your email.`,
      });
    }

    res.json({ challengeId });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/**
 * 2. Email OTP Verification: issues anonymous token & deletes OTP challenge.
 */
export const verifyEmailOtp = onRequest({ cors: true }, async (req, res) => {
  try {
    const { challengeId, otpCode, bloodGroup, zoneGeohash4, zoneGeohash5, timezone, fcmToken } =
      req.body || {};

    const ref = db.collection('otpChallenges').doc(String(challengeId));
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(400).json({ error: 'OTP challenge expired or invalid' });
      return;
    }

    const data = snap.data()!;
    if (Date.now() > data.expiresAt || data.codeHash !== hashToken(String(otpCode).trim())) {
      res.status(400).json({ error: 'Invalid or expired OTP code' });
      return;
    }

    await ref.delete();

    const cooldownSnap = await db.collection('donorCooldowns').doc(data.emailHash).get();
    const cooldownUntil = cooldownSnap.exists ? cooldownSnap.data()?.cooldownUntil ?? null : null;

    const anonymousToken = `anon_tok_${crypto.randomUUID()}`;
    const anonymousId = data.emailHash.slice(0, 16);

    await db.collection('sessions').doc(hashToken(anonymousToken)).set({
      anonymousId,
      emailHash: data.emailHash,
      bloodGroup,
      zoneGeohash4,
      zoneGeohash5,
      timezone: timezone || 'UTC',
      fcmToken: fcmToken || null,
      createdAt: Date.now(),
    });

    res.json({
      session: {
        anonymousToken,
        anonymousId,
        bloodGroup,
        zoneGeohash4,
        zoneGeohash5,
        timezone: timezone || 'UTC',
        cooldownUntil: cooldownUntil && cooldownUntil > Date.now() ? cooldownUntil : null,
        createdAt: Date.now(),
      },
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/**
 * 3. Broadcast Blood Request to 25 km geohash FCM topics (zero central GPS tracking).
 */
export const broadcastBloodRequest = onRequest({ cors: true }, async (req, res) => {
  try {
    const session = await authenticateBearer(req.headers.authorization);
    const {
      bloodGroup,
      unitsNeeded,
      hospitalLandmark,
      centerGeohash5,
      targetGeohash4Topics,
      targetGeohash5Cells,
    } = req.body || {};

    const now = Date.now();
    const id = `req_${crypto.randomUUID().slice(0, 8)}`;
    const handoffCode = `FB-${crypto.randomInt(1000, 9999)}`;

    const requestDoc = {
      id,
      requesterAnonId: session.anonymousId,
      requesterFcmToken: session.fcmToken || null,
      bloodGroup,
      unitsNeeded: Number(unitsNeeded || 1),
      hospitalLandmark: String(hospitalLandmark || '').trim(),
      centerGeohash5,
      targetGeohash4Topics: Array.isArray(targetGeohash4Topics) ? targetGeohash4Topics : [],
      targetGeohash5Cells: Array.isArray(targetGeohash5Cells) ? targetGeohash5Cells : [],
      status: 'WAITING_FOR_DONOR' as RequestStatus,
      handoffCode,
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

    await db.collection('requests').doc(id).set(requestDoc);

    // Fan out push notifications exclusively to target geohash topics within 25 km
    const topics: string[] = requestDoc.targetGeohash4Topics.slice(0, 15);
    await Promise.allSettled(
      topics.map((hash) =>
        messaging.send({
          topic: `geohash_${hash}`,
          notification: {
            title: `Urgent ${bloodGroup} Blood Needed`,
            body: `${requestDoc.hospitalLandmark} · Zone #${centerGeohash5}`,
          },
          data: {
            type: 'NEW_BLOOD_REQUEST',
            requestId: id,
            bloodGroup: String(bloodGroup),
            centerGeohash5: String(centerGeohash5),
          },
        })
      )
    );

    res.json(requestDoc);
  } catch (err) {
    res.status(401).json({ error: (err as Error).message });
  }
});

/**
 * 4. Accept Blood Request -> transitions to DONOR_ON_THE_WAY & schedules 7:30 PM follow-up.
 */
export const acceptBloodRequest = onRequest({ cors: true }, async (req, res) => {
  try {
    const session = await authenticateBearer(req.headers.authorization);
    const cooldownSnap = await db.collection('donorCooldowns').doc(session.emailHash).get();
    const cooldownUntil = cooldownSnap.exists ? cooldownSnap.data()?.cooldownUntil : null;
    if (cooldownUntil && cooldownUntil > Date.now()) {
      res.status(403).json({ error: 'Donor is in 100-day recovery cooldown' });
      return;
    }

    const requestId = String(req.body?.requestId || '');
    const reqRef = db.collection('requests').doc(requestId);
    const now = Date.now();
    const nextFollowUpAt = getNext730PmUtc(session.timezone, now);

    const updated = await db.runTransaction(async (tx) => {
      const snap = await tx.get(reqRef);
      if (!snap.exists) throw new Error('Request not found');
      const data = snap.data() as Record<string, unknown>;
      if (data.status !== 'WAITING_FOR_DONOR') {
        throw new Error('Request already accepted or closed');
      }
      const patch = {
        status: 'DONOR_ON_THE_WAY',
        acceptedByAnonId: session.anonymousId,
        acceptedByEmailHash: session.emailHash,
        acceptedByFcmToken: session.fcmToken || null,
        acceptedAt: now,
        nextFollowUpAt,
        updatedAt: now,
      };
      tx.update(reqRef, patch);
      return {
        ...data,
        ...patch,
        requesterFcmToken: (data.requesterFcmToken as string | null) ?? null,
      };
    });

    if (updated.requesterFcmToken) {
      await messaging.send({
        token: updated.requesterFcmToken,
        notification: {
          title: 'Donor On The Way',
          body: `An anonymous ${session.bloodGroup} donor accepted your request.`,
        },
        data: { type: 'DONOR_ON_THE_WAY', requestId },
      });
    }

    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

/**
 * 5. Enforce 4-state requester workflow transitions.
 */
export const updateRequestStatus = onRequest({ cors: true }, async (req, res) => {
  try {
    const session = await authenticateBearer(req.headers.authorization);
    const { requestId, status } = req.body || {};
    const valid: RequestStatus[] = [
      'WAITING_FOR_DONOR',
      'DONOR_ON_THE_WAY',
      'GOT_THE_BLOOD',
      'DIDNT_GET_IT',
    ];
    if (!valid.includes(status)) {
      res.status(400).json({ error: 'Invalid workflow state' });
      return;
    }

    const ref = db.collection('requests').doc(String(requestId));
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    const data = snap.data()!;
    if (data.requesterAnonId !== session.anonymousId) {
      res.status(403).json({ error: 'Only the requester can update workflow state' });
      return;
    }

    await ref.update({
      status,
      nextFollowUpAt: status === 'GOT_THE_BLOOD' || status === 'DIDNT_GET_IT' ? null : data.nextFollowUpAt,
      updatedAt: Date.now(),
    });

    res.json({ ...data, status });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

/**
 * 6. Anonymous FCM Relay between requester and accepted donor.
 */
export const sendAnonymousRelay = onRequest({ cors: true }, async (req, res) => {
  try {
    const session = await authenticateBearer(req.headers.authorization);
    const { requestId, text } = req.body || {};
    const snap = await db.collection('requests').doc(String(requestId)).get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    const data = snap.data()!;
    const isRequester = data.requesterAnonId === session.anonymousId;
    const isDonor = data.acceptedByAnonId === session.anonymousId;
    if (!isRequester && !isDonor) {
      res.status(403).json({ error: 'Not a participant in this request' });
      return;
    }

    const targetToken = isRequester ? data.acceptedByFcmToken : data.requesterFcmToken;
    const senderRole = isRequester ? 'REQUESTER' : 'DONOR';

    if (targetToken) {
      await messaging.send({
        token: targetToken,
        notification: {
          title: `Find Blood · ${senderRole === 'REQUESTER' ? 'Requester' : 'Donor'}`,
          body: String(text).slice(0, 200),
        },
        data: {
          type: 'ANONYMOUS_RELAY',
          requestId: String(requestId),
          senderRole,
        },
      });
    }

    const msg = {
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      requestId: String(requestId),
      senderRole,
      text: String(text).trim(),
      sentAt: Date.now(),
    };

    await db
      .collection('requests')
      .doc(String(requestId))
      .collection('messages')
      .doc(msg.id)
      .set(msg);

    res.json(msg);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

/**
 * 6b. Fetch requests targeting the user's coarse geohash4 zone (or owned/accepted by user).
 */
export const getZoneRequests = onRequest({ cors: true }, async (req, res) => {
  try {
    const session = await authenticateBearer(req.headers.authorization);
    const zoneGeohash4 = String(req.body?.zoneGeohash4 || session.zoneGeohash4 || '');

    const [zoneSnap, mineSnap, acceptedSnap] = await Promise.all([
      zoneGeohash4
        ? db
            .collection('requests')
            .where('targetGeohash4Topics', 'array-contains', zoneGeohash4)
            .limit(40)
            .get()
        : Promise.resolve(null),
      db
        .collection('requests')
        .where('requesterAnonId', '==', session.anonymousId)
        .limit(20)
        .get(),
      db
        .collection('requests')
        .where('acceptedByAnonId', '==', session.anonymousId)
        .limit(20)
        .get(),
    ]);

    const byId = new Map<string, Record<string, unknown>>();
    for (const snap of [zoneSnap, mineSnap, acceptedSnap]) {
      if (!snap) continue;
      for (const doc of snap.docs) {
        const d = doc.data();
        const {
          requesterFcmToken: _r,
          acceptedByEmailHash: _e,
          acceptedByFcmToken: _f,
          ...safe
        } = d;
        byId.set(doc.id, safe);
      }
    }

    const requests = Array.from(byId.values()).sort(
      (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
    );

    const messagesByRequest: Record<string, unknown[]> = {};
    await Promise.all(
      requests
        .filter(
          (r) =>
            r.requesterAnonId === session.anonymousId ||
            r.acceptedByAnonId === session.anonymousId
        )
        .map(async (r) => {
          const msgSnap = await db
            .collection('requests')
            .doc(String(r.id))
            .collection('messages')
            .orderBy('sentAt', 'asc')
            .limit(50)
            .get();
          messagesByRequest[String(r.id)] = msgSnap.docs.map((m) => m.data());
        })
    );

    res.json({
      requests,
      messagesByRequest,
      pendingFollowUp: null,
    });
  } catch (err) {
    res.status(401).json({ error: (err as Error).message });
  }
});

/**
 * 7. Follow-up response: confirms donation (100-day cooldown) or returns donor to pool.
 */
export const respondFollowUp = onRequest({ cors: true }, async (req, res) => {
  try {
    const session = await authenticateBearer(req.headers.authorization);
    const { requestId, outcome } = req.body || {};
    const ref = db.collection('requests').doc(String(requestId));
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    const data = snap.data()!;

    if (outcome === 'CONFIRMED_DONATION') {
      const cooldownUntil = Date.now() + COOLDOWN_MS;
      await db.collection('donorCooldowns').doc(session.emailHash).set({
        cooldownUntil,
        updatedAt: Date.now(),
      });
      await ref.update({
        status: 'GOT_THE_BLOOD',
        nextFollowUpAt: null,
        updatedAt: Date.now(),
      });
      res.json({ cooldownUntil, returnedToPool: false });
      return;
    }

    if (data.followUpCount >= MAX_FOLLOW_UPS) {
      await ref.update({
        status: 'WAITING_FOR_DONOR',
        acceptedByAnonId: null,
        acceptedByEmailHash: null,
        acceptedByFcmToken: null,
        acceptedAt: null,
        followUpCount: 0,
        nextFollowUpAt: null,
        updatedAt: Date.now(),
      });
      res.json({ cooldownUntil: null, returnedToPool: true });
      return;
    }

    res.json({ cooldownUntil: null, returnedToPool: false });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

/**
 * 8. Scheduled 7:30 PM daily follow-up dispatcher (up to 3 days).
 */
export const processDailyFollowUps = onSchedule('every 15 minutes', async () => {
  const now = Date.now();
  const dueSnap = await db
    .collection('requests')
    .where('status', '==', 'DONOR_ON_THE_WAY')
    .where('nextFollowUpAt', '<=', now)
    .get();

  for (const doc of dueSnap.docs) {
    const data = doc.data();
    const count = Number(data.followUpCount || 0);

    if (count >= MAX_FOLLOW_UPS) {
      // Ignored for 3 days -> return donor to active pool
      await doc.ref.update({
        status: 'WAITING_FOR_DONOR',
        acceptedByAnonId: null,
        acceptedByEmailHash: null,
        acceptedByFcmToken: null,
        acceptedAt: null,
        followUpCount: 0,
        nextFollowUpAt: null,
        updatedAt: now,
      });
      continue;
    }

    const nextCount = count + 1;
    if (data.acceptedByFcmToken) {
      await messaging.send({
        token: data.acceptedByFcmToken,
        notification: {
          title: `Find Blood · Day ${nextCount}/3 Check-In`,
          body: `Did you donate at ${data.hospitalLandmark}? Confirm to start your 100-day cooldown.`,
        },
        data: {
          type: 'FOLLOW_UP_730PM',
          requestId: doc.id,
          dayNumber: String(nextCount),
        },
      });
    }

    await doc.ref.update({
      followUpCount: nextCount,
      lastFollowUpAt: now,
      nextFollowUpAt: nextCount < MAX_FOLLOW_UPS ? now + 24 * 60 * 60 * 1000 : now + 24 * 60 * 60 * 1000,
      updatedAt: now,
    });
  }
});
