import * as Crypto from 'expo-crypto';
import {
  COOLDOWN_MS,
  MAX_FOLLOW_UPS,
  canDonateTo,
  canTransitionStatus,
  getNext730PmTimestamp,
} from '../core/blood';
import { encodeGeohash, getGeohashesWithinRadius, isGeohashWithinRadius } from '../core/geohash';
import {
  AnonymousSession,
  BloodGroup,
  BloodRequest,
  FollowUpPrompt,
  RelayMessage,
  RequestStatus,
} from '../core/types';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || '';

export interface OtpChallengeResult {
  challengeId: string;
  /** Only populated in local simulator mode so the user can test OTP without SMTP */
  demoOtpCode?: string;
}

export interface VerifyOtpResult {
  session: AnonymousSession;
}

export interface CreateRequestInput {
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  hospitalLandmark: string;
  meetingLat?: number | null;
  meetingLon?: number | null;
  centerGeohash5: string;
  targetGeohash4Topics: string[];
  targetGeohash5Cells: string[];
}

export interface SimulatorSnapshot {
  requests: BloodRequest[];
  messagesByRequest: Record<string, RelayMessage[]>;
  pendingFollowUp: FollowUpPrompt | null;
}

/**
 * In-memory decentralized simulator so the app is 100% interactive out of the box
 * when EXPO_PUBLIC_API_BASE_URL is not configured.
 */
class DecentralizedSimulator {
  private challenges = new Map<string, { emailHash: string; code: string; expiresAt: number }>();
  private cooldownsByEmailHash = new Map<string, number>();
  private requests: BloodRequest[] = [];
  private messages: Record<string, RelayMessage[]> = {};
  private pendingFollowUp: FollowUpPrompt | null = null;
  private seeded = false;

  private ensureSeeded(zoneGeohash5: string) {
    if (this.seeded) return;
    this.seeded = true;

    const now = Date.now();
    // Seed 2 realistic nearby anonymous requests in the same 25km zone
    const req1Id = 'req_demo_01';
    const req2Id = 'req_demo_02';
    const centerLat = 12.9716;
    const centerLon = 77.5946;
    const p4 = getGeohashesWithinRadius(centerLat, centerLon, 25, 4);
    const p5 = getGeohashesWithinRadius(centerLat, centerLon, 25, 5);

    this.requests = [
      {
        id: req1Id,
        requesterAnonId: 'anon_req_7f3a',
        bloodGroup: 'O-',
        unitsNeeded: 2,
        hospitalLandmark: 'City General Blood Bank · Gate 2',
        centerGeohash5: zoneGeohash5 || encodeGeohash(centerLat, centerLon, 5),
        targetGeohash4Topics: p4,
        targetGeohash5Cells: p5,
        status: 'WAITING_FOR_DONOR',
        handoffCode: 'FB-4829',
        acceptedByAnonId: null,
        acceptedAt: null,
        followUpCount: 0,
        maxFollowUps: MAX_FOLLOW_UPS,
        lastFollowUpAt: null,
        nextFollowUpAt: null,
        createdAt: now - 14 * 60 * 1000,
        updatedAt: now - 14 * 60 * 1000,
      },
      {
        id: req2Id,
        requesterAnonId: 'anon_req_9c12',
        bloodGroup: 'A+',
        unitsNeeded: 1,
        hospitalLandmark: 'St. Jude Trauma Center · Wing B',
        centerGeohash5: zoneGeohash5 || encodeGeohash(centerLat, centerLon, 5),
        targetGeohash4Topics: p4,
        targetGeohash5Cells: p5,
        status: 'WAITING_FOR_DONOR',
        handoffCode: 'FB-7190',
        acceptedByAnonId: null,
        acceptedAt: null,
        followUpCount: 0,
        maxFollowUps: MAX_FOLLOW_UPS,
        lastFollowUpAt: null,
        nextFollowUpAt: null,
        createdAt: now - 42 * 60 * 1000,
        updatedAt: now - 42 * 60 * 1000,
      },
    ];

    this.messages[req1Id] = [
      {
        id: 'msg_seed_1',
        requestId: req1Id,
        senderRole: 'REQUESTER',
        text: 'Urgent requirement at blood bank counter. Anonymous handoff code ready.',
        sentAt: now - 12 * 60 * 1000,
      },
    ];
    this.messages[req2Id] = [];
  }

  async requestOtp(email: string): Promise<OtpChallengeResult> {
    const normalized = email.trim().toLowerCase();
    const emailHash = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `findblood-pepper-v1:${normalized}`
    );
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const challengeId = `chl_${Crypto.randomUUID()}`;
    this.challenges.set(challengeId, {
      emailHash,
      code,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    return { challengeId, demoOtpCode: code };
  }

  async verifyOtp(
    challengeId: string,
    otpCode: string,
    bloodGroup: BloodGroup,
    zoneGeohash4: string,
    zoneGeohash5: string
  ): Promise<AnonymousSession> {
    const entry = this.challenges.get(challengeId);
    if (!entry) throw new Error('OTP session expired. Please request a new code.');
    if (Date.now() > entry.expiresAt) {
      this.challenges.delete(challengeId);
      throw new Error('OTP code expired.');
    }
    if (entry.code !== otpCode.trim()) {
      throw new Error('Invalid OTP code.');
    }

    // Discard OTP challenge immediately; never store raw email
    this.challenges.delete(challengeId);
    const cooldownUntil = this.cooldownsByEmailHash.get(entry.emailHash) ?? null;

    const session: AnonymousSession = {
      anonymousToken: `anon_tok_${Crypto.randomUUID()}`,
      anonymousId: entry.emailHash.slice(0, 16),
      displayName: '',
      bloodGroup,
      zoneGeohash4,
      zoneGeohash5,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      cooldownUntil: cooldownUntil && cooldownUntil > Date.now() ? cooldownUntil : null,
      createdAt: Date.now(),
    };
    return session;
  }

  getFeed(session: AnonymousSession): SimulatorSnapshot {
    this.ensureSeeded(session.zoneGeohash5);
    // Filter requests to those within 25km of donor's coarse geohash (on-device privacy filter)
    const visible = this.requests.filter(
      (r) =>
        r.requesterAnonId === session.anonymousId ||
        r.acceptedByAnonId === session.anonymousId ||
        isGeohashWithinRadius(session.zoneGeohash5, r.centerGeohash5, 25)
    );
    return {
      requests: [...visible].sort((a, b) => b.createdAt - a.createdAt),
      messagesByRequest: { ...this.messages },
      pendingFollowUp: this.pendingFollowUp,
    };
  }

  createRequest(session: AnonymousSession, input: CreateRequestInput): BloodRequest {
    this.ensureSeeded(session.zoneGeohash5);
    const now = Date.now();
    const req: BloodRequest = {
      id: `req_${Crypto.randomUUID().slice(0, 8)}`,
      requesterAnonId: session.anonymousId,
      bloodGroup: input.bloodGroup,
      unitsNeeded: input.unitsNeeded,
      hospitalLandmark: input.hospitalLandmark.trim(),
      meetingLat: input.meetingLat ?? null,
      meetingLon: input.meetingLon ?? null,
      centerGeohash5: input.centerGeohash5,
      targetGeohash4Topics: input.targetGeohash4Topics,
      targetGeohash5Cells: input.targetGeohash5Cells,
      status: 'WAITING_FOR_DONOR',
      handoffCode: `FB-${Math.floor(1000 + Math.random() * 9000)}`,
      acceptedByAnonId: null,
      acceptedAt: null,
      followUpCount: 0,
      maxFollowUps: MAX_FOLLOW_UPS,
      lastFollowUpAt: null,
      nextFollowUpAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.requests.unshift(req);
    this.messages[req.id] = [];
    return req;
  }

  acceptRequest(session: AnonymousSession, requestId: string): BloodRequest {
    if (session.cooldownUntil && session.cooldownUntil > Date.now()) {
      throw new Error('You are currently in a 100-day recovery cooldown.');
    }
    const req = this.requests.find((r) => r.id === requestId);
    if (!req) throw new Error('Request not found.');
    if (req.status !== 'WAITING_FOR_DONOR') {
      throw new Error('Another donor is already on the way.');
    }
    if (!canDonateTo(session.bloodGroup, req.bloodGroup)) {
      throw new Error(
        `${session.bloodGroup} is not compatible with ${req.bloodGroup} recipients.`
      );
    }

    const now = Date.now();
    req.status = 'DONOR_ON_THE_WAY';
    req.acceptedByAnonId = session.anonymousId;
    req.acceptedAt = now;
    req.nextFollowUpAt = getNext730PmTimestamp(now);
    req.updatedAt = now;

    this.messages[req.id] = this.messages[req.id] || [];
    this.messages[req.id].push({
      id: `msg_${Crypto.randomUUID().slice(0, 8)}`,
      requestId: req.id,
      senderRole: 'DONOR',
      text: `Anonymous donor (${session.bloodGroup}) accepted. Heading to ${req.hospitalLandmark}.`,
      sentAt: now,
    });
    return req;
  }

  transitionRequestStatus(
    session: AnonymousSession,
    requestId: string,
    nextStatus: RequestStatus
  ): BloodRequest {
    const req = this.requests.find((r) => r.id === requestId);
    if (!req) throw new Error('Request not found.');
    if (!canTransitionStatus(req.status, nextStatus)) {
      throw new Error(`Invalid transition from ${req.status} to ${nextStatus}`);
    }
    req.status = nextStatus;
    req.updatedAt = Date.now();

    if (nextStatus === 'WAITING_FOR_DONOR') {
      req.acceptedByAnonId = null;
      req.acceptedAt = null;
      req.nextFollowUpAt = null;
    }
    if (nextStatus === 'GOT_THE_BLOOD' || nextStatus === 'DIDNT_GET_IT') {
      req.nextFollowUpAt = null;
      if (this.pendingFollowUp?.requestId === req.id) {
        this.pendingFollowUp = null;
      }
    }
    return req;
  }

  sendRelayMessage(
    session: AnonymousSession,
    requestId: string,
    text: string
  ): RelayMessage {
    const req = this.requests.find((r) => r.id === requestId);
    if (!req) throw new Error('Request not found.');
    const senderRole = req.requesterAnonId === session.anonymousId ? 'REQUESTER' : 'DONOR';
    const msg: RelayMessage = {
      id: `msg_${Crypto.randomUUID().slice(0, 8)}`,
      requestId,
      senderRole,
      text: text.trim(),
      sentAt: Date.now(),
    };
    this.messages[requestId] = this.messages[requestId] || [];
    this.messages[requestId].push(msg);
    return msg;
  }

  /**
   * Simulates the daily 7:30 PM follow-up trigger (up to 3 days).
   */
  trigger730PmFollowUp(session: AnonymousSession, requestId: string): FollowUpPrompt | null {
    const req = this.requests.find((r) => r.id === requestId);
    if (!req || req.status !== 'DONOR_ON_THE_WAY') return null;

    if (req.followUpCount >= MAX_FOLLOW_UPS) {
      // 3 follow-ups ignored -> return donor to active pool & reset request
      req.status = 'WAITING_FOR_DONOR';
      req.acceptedByAnonId = null;
      req.acceptedAt = null;
      req.followUpCount = 0;
      req.nextFollowUpAt = null;
      req.updatedAt = Date.now();
      this.pendingFollowUp = null;
      return null;
    }

    req.followUpCount += 1;
    req.lastFollowUpAt = Date.now();
    req.nextFollowUpAt =
      req.followUpCount < MAX_FOLLOW_UPS ? getNext730PmTimestamp(Date.now() + 1000) : null;

    const prompt: FollowUpPrompt = {
      requestId: req.id,
      dayNumber: req.followUpCount,
      scheduledFor: req.lastFollowUpAt,
      hospitalLandmark: req.hospitalLandmark,
      bloodGroup: req.bloodGroup,
    };
    this.pendingFollowUp = prompt;
    return prompt;
  }

  respondToFollowUp(
    session: AnonymousSession,
    requestId: string,
    outcome: 'CONFIRMED_DONATION' | 'IGNORED'
  ): { cooldownUntil: number | null; returnedToPool: boolean } {
    const req = this.requests.find((r) => r.id === requestId);
    this.pendingFollowUp = null;

    if (outcome === 'CONFIRMED_DONATION') {
      const cooldownUntil = Date.now() + COOLDOWN_MS;
      if (req) {
        req.status = 'GOT_THE_BLOOD';
        req.nextFollowUpAt = null;
        req.updatedAt = Date.now();
      }
      return { cooldownUntil, returnedToPool: false };
    }

    // Ignored: if this was day 3, return donor to active pool immediately
    if (req && req.followUpCount >= MAX_FOLLOW_UPS) {
      req.status = 'WAITING_FOR_DONOR';
      req.acceptedByAnonId = null;
      req.acceptedAt = null;
      req.followUpCount = 0;
      req.nextFollowUpAt = null;
      req.updatedAt = Date.now();
      return { cooldownUntil: null, returnedToPool: true };
    }

    return { cooldownUntil: null, returnedToPool: false };
  }
}

const simulator = new DecentralizedSimulator();

export class AuthExpiredError extends Error {
  constructor(message = 'Invalid or expired anonymous token') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

async function postJson<T>(path: string, body: unknown, token?: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      throw new Error('Server took too long to respond. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const errText = await res.text();
    let msg = errText || `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(errText) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      // Keep raw text
    }
    if (res.status === 401 || msg.toLowerCase().includes('anonymous token')) {
      throw new AuthExpiredError(msg);
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const FindBloodApi = {
  isSimulatorMode: () => !API_BASE_URL,

  async requestOtp(email: string): Promise<OtpChallengeResult> {
    if (!API_BASE_URL) return simulator.requestOtp(email);
    return postJson<OtpChallengeResult>('/requestEmailOtp', { email });
  },

  async verifyOtp(
    challengeId: string,
    otpCode: string,
    bloodGroup: BloodGroup,
    zoneGeohash4: string,
    zoneGeohash5: string,
    fcmToken?: string | null,
    subscribeTopics?: string[],
    displayName?: string
  ): Promise<AnonymousSession> {
    if (!API_BASE_URL) {
      const sim = await simulator.verifyOtp(challengeId, otpCode, bloodGroup, zoneGeohash4, zoneGeohash5);
      return { ...sim, displayName: displayName?.trim() || '' };
    }
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const result = await postJson<VerifyOtpResult>('/verifyEmailOtp', {
      challengeId,
      otpCode,
      displayName: displayName?.trim() || '',
      bloodGroup,
      zoneGeohash4,
      zoneGeohash5,
      timezone,
      fcmToken: fcmToken || null,
      subscribeTopics: subscribeTopics || [],
    });
    return result.session;
  },

  async getFeed(session: AnonymousSession): Promise<SimulatorSnapshot> {
    if (!API_BASE_URL) return simulator.getFeed(session);
    const snap = await postJson<SimulatorSnapshot>(
      '/getZoneRequests',
      { zoneGeohash4: session.zoneGeohash4, zoneGeohash5: session.zoneGeohash5 },
      session.anonymousToken
    );
    // On-device 25 km privacy filter (always keep user's own or accepted requests)
    const filtered = snap.requests.filter(
      (r) =>
        r.requesterAnonId === session.anonymousId ||
        r.acceptedByAnonId === session.anonymousId ||
        isGeohashWithinRadius(session.zoneGeohash5, r.centerGeohash5, 25)
    );
    return { ...snap, requests: filtered };
  },

  async createRequest(session: AnonymousSession, input: CreateRequestInput): Promise<BloodRequest> {
    if (!API_BASE_URL) return simulator.createRequest(session, input);
    return postJson<BloodRequest>('/broadcastBloodRequest', input, session.anonymousToken);
  },

  async acceptRequest(session: AnonymousSession, requestId: string): Promise<BloodRequest> {
    if (!API_BASE_URL) return simulator.acceptRequest(session, requestId);
    return postJson<BloodRequest>('/acceptBloodRequest', { requestId }, session.anonymousToken);
  },

  async transitionRequestStatus(
    session: AnonymousSession,
    requestId: string,
    status: RequestStatus
  ): Promise<BloodRequest> {
    if (!API_BASE_URL) return simulator.transitionRequestStatus(session, requestId, status);
    return postJson<BloodRequest>(
      '/updateRequestStatus',
      { requestId, status },
      session.anonymousToken
    );
  },

  async sendRelayMessage(
    session: AnonymousSession,
    requestId: string,
    text: string
  ): Promise<RelayMessage> {
    if (!API_BASE_URL) return simulator.sendRelayMessage(session, requestId, text);
    return postJson<RelayMessage>(
      '/sendAnonymousRelay',
      { requestId, text },
      session.anonymousToken
    );
  },

  async trigger730PmFollowUp(
    session: AnonymousSession,
    requestId: string
  ): Promise<FollowUpPrompt | null> {
    if (!API_BASE_URL) return simulator.trigger730PmFollowUp(session, requestId);
    const res = await postJson<{ prompt: FollowUpPrompt | null }>(
      '/triggerFollowUp',
      { requestId },
      session.anonymousToken
    );
    return res.prompt;
  },

  async respondToFollowUp(
    session: AnonymousSession,
    requestId: string,
    outcome: 'CONFIRMED_DONATION' | 'IGNORED'
  ): Promise<{ cooldownUntil: number | null; returnedToPool: boolean }> {
    if (!API_BASE_URL) return simulator.respondToFollowUp(session, requestId, outcome);
    return postJson<{ cooldownUntil: number | null; returnedToPool: boolean }>(
      '/respondFollowUp',
      { requestId, outcome },
      session.anonymousToken
    );
  },

  async reportContent(
    session: AnonymousSession,
    requestId: string,
    reason: string
  ): Promise<void> {
    if (!API_BASE_URL) return;
    await postJson<{ reported: boolean }>(
      '/reportContent',
      { requestId, reason },
      session.anonymousToken
    );
  },

  async deleteAccount(session: AnonymousSession): Promise<void> {
    if (!API_BASE_URL) return;
    await postJson<{ deleted: boolean }>(
      '/deleteAccount',
      {},
      session.anonymousToken
    );
  },

  async updateProfile(
    session: AnonymousSession,
    patch: {
      bloodGroup: BloodGroup;
      zoneGeohash4: string;
      zoneGeohash5: string;
      fcmToken?: string | null;
      subscribeTopics?: string[];
    }
  ): Promise<void> {
    if (!API_BASE_URL) return;
    await postJson(
      '/updateProfile',
      patch,
      session.anonymousToken
    );
  },

  async resolveMapLink(
    url: string
  ): Promise<{ lat: number; lon: number; label?: string; finalUrl?: string }> {
    if (!API_BASE_URL) {
      throw new Error('Link resolution requires live backend.');
    }
    return postJson<{ lat: number; lon: number; label?: string; finalUrl?: string }>(
      '/resolveMapLink',
      { url }
    );
  },
};
