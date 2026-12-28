import * as fs from 'node:fs';
import * as path from 'node:path';
import * as admin from 'firebase-admin';

export type RequestStatus =
  | 'WAITING_FOR_DONOR'
  | 'DONOR_ON_THE_WAY'
  | 'GOT_THE_BLOOD'
  | 'DIDNT_GET_IT';

export interface StoredSession {
  anonymousId: string;
  emailHash: string;
  displayName?: string;
  bloodGroup: string;
  zoneGeohash4: string;
  zoneGeohash5: string;
  timezone: string;
  fcmToken?: string | null;
  createdAt: number;
}

export interface StoredRequest {
  id: string;
  requesterAnonId: string;
  requesterFcmToken?: string | null;
  bloodGroup: string;
  unitsNeeded: number;
  hospitalLandmark: string;
  meetingLat?: number | null;
  meetingLon?: number | null;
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

export interface StoredMessage {
  id: string;
  requestId: string;
  senderRole: 'REQUESTER' | 'DONOR';
  text: string;
  sentAt: number;
}

export interface OtpChallenge {
  emailHash: string;
  codeHash: string;
  expiresAt: number;
}

export interface ReportRecord {
  id: string;
  requestId: string;
  reporterAnonId: string;
  reason: string;
  createdAt: number;
}

export interface DataStore {
  isFirestore(): boolean;
  saveOtpChallenge(id: string, data: OtpChallenge): Promise<void>;
  getOtpChallenge(id: string): Promise<OtpChallenge | null>;
  deleteOtpChallenge(id: string): Promise<void>;

  saveSession(tokenHash: string, session: StoredSession): Promise<void>;
  getSession(tokenHash: string): Promise<StoredSession | null>;
  deleteSession(tokenHash: string): Promise<void>;

  getCooldown(emailHash: string): Promise<number | null>;
  setCooldown(emailHash: string, cooldownUntil: number): Promise<void>;

  saveRequest(req: StoredRequest): Promise<void>;
  getRequest(id: string): Promise<StoredRequest | null>;
  listRequestsForUser(anonymousId: string, zone4: string): Promise<StoredRequest[]>;
  listDueFollowUpRequests(nowMs: number): Promise<StoredRequest[]>;

  addMessage(msg: StoredMessage): Promise<void>;
  listMessages(requestId: string): Promise<StoredMessage[]>;

  addReport(report: ReportRecord): Promise<void>;
}

interface JsonDbSchema {
  otpChallenges: Record<string, OtpChallenge>;
  sessions: Record<string, StoredSession>;
  donorCooldowns: Record<string, number>;
  requests: Record<string, StoredRequest>;
  messages: Record<string, StoredMessage[]>;
  reports: ReportRecord[];
}

class JsonFileStore implements DataStore {
  private dataDir = path.resolve(__dirname, '../../../data');
  private dbFile = path.join(this.dataDir, 'db.json');

  private load(): JsonDbSchema {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    if (!fs.existsSync(this.dbFile)) {
      const init: JsonDbSchema = {
        otpChallenges: {},
        sessions: {},
        donorCooldowns: {},
        requests: {},
        messages: {},
        reports: [],
      };
      fs.writeFileSync(this.dbFile, JSON.stringify(init, null, 2));
      return init;
    }
    const parsed = JSON.parse(fs.readFileSync(this.dbFile, 'utf8')) as JsonDbSchema;
    parsed.reports = parsed.reports || [];
    return parsed;
  }

  private save(db: JsonDbSchema): void {
    fs.writeFileSync(this.dbFile, JSON.stringify(db, null, 2));
  }

  isFirestore(): boolean {
    return false;
  }

  async saveOtpChallenge(id: string, data: OtpChallenge) {
    const db = this.load();
    db.otpChallenges[id] = data;
    this.save(db);
  }

  async getOtpChallenge(id: string) {
    return this.load().otpChallenges[id] ?? null;
  }

  async deleteOtpChallenge(id: string) {
    const db = this.load();
    delete db.otpChallenges[id];
    this.save(db);
  }

  async saveSession(tokenHash: string, session: StoredSession) {
    const db = this.load();
    db.sessions[tokenHash] = session;
    this.save(db);
  }

  async getSession(tokenHash: string) {
    return this.load().sessions[tokenHash] ?? null;
  }

  async deleteSession(tokenHash: string) {
    const db = this.load();
    delete db.sessions[tokenHash];
    this.save(db);
  }

  async getCooldown(emailHash: string) {
    return this.load().donorCooldowns[emailHash] ?? null;
  }

  async setCooldown(emailHash: string, cooldownUntil: number) {
    const db = this.load();
    db.donorCooldowns[emailHash] = cooldownUntil;
    this.save(db);
  }

  async saveRequest(req: StoredRequest) {
    const db = this.load();
    db.requests[req.id] = req;
    if (!db.messages[req.id]) db.messages[req.id] = [];
    this.save(db);
  }

  async getRequest(id: string) {
    return this.load().requests[id] ?? null;
  }

  async listRequestsForUser(anonymousId: string, zone4: string) {
    return Object.values(this.load().requests).filter(
      (r) =>
        r.requesterAnonId === anonymousId ||
        r.acceptedByAnonId === anonymousId ||
        r.targetGeohash4Topics.includes(zone4)
    );
  }

  async listDueFollowUpRequests(nowMs: number) {
    return Object.values(this.load().requests).filter(
      (r) => r.status === 'DONOR_ON_THE_WAY' && r.nextFollowUpAt && r.nextFollowUpAt <= nowMs
    );
  }

  async addMessage(msg: StoredMessage) {
    const db = this.load();
    db.messages[msg.requestId] = db.messages[msg.requestId] || [];
    db.messages[msg.requestId].push(msg);
    this.save(db);
  }

  async listMessages(requestId: string) {
    return this.load().messages[requestId] || [];
  }

  async addReport(report: ReportRecord) {
    const db = this.load();
    db.reports.push(report);
    this.save(db);
  }
}

class FirestoreStore implements DataStore {
  constructor(private db: admin.firestore.Firestore) {}

  isFirestore(): boolean {
    return true;
  }

  async saveOtpChallenge(id: string, data: OtpChallenge) {
    await this.db.collection('otpChallenges').doc(id).set(data);
  }

  async getOtpChallenge(id: string) {
    const snap = await this.db.collection('otpChallenges').doc(id).get();
    return snap.exists ? (snap.data() as OtpChallenge) : null;
  }

  async deleteOtpChallenge(id: string) {
    await this.db.collection('otpChallenges').doc(id).delete();
  }

  async saveSession(tokenHash: string, session: StoredSession) {
    await this.db.collection('sessions').doc(tokenHash).set(session);
  }

  async getSession(tokenHash: string) {
    const snap = await this.db.collection('sessions').doc(tokenHash).get();
    return snap.exists ? (snap.data() as StoredSession) : null;
  }

  async deleteSession(tokenHash: string) {
    await this.db.collection('sessions').doc(tokenHash).delete();
  }

  async getCooldown(emailHash: string) {
    const snap = await this.db.collection('donorCooldowns').doc(emailHash).get();
    return snap.exists ? ((snap.data()?.cooldownUntil as number | undefined) ?? null) : null;
  }

  async setCooldown(emailHash: string, cooldownUntil: number) {
    await this.db
      .collection('donorCooldowns')
      .doc(emailHash)
      .set({ cooldownUntil, updatedAt: Date.now() });
  }

  async saveRequest(req: StoredRequest) {
    await this.db.collection('requests').doc(req.id).set(req);
  }

  async getRequest(id: string) {
    const snap = await this.db.collection('requests').doc(id).get();
    return snap.exists ? (snap.data() as StoredRequest) : null;
  }

  async listRequestsForUser(anonymousId: string, zone4: string) {
    const [zoneSnap, mineSnap, acceptedSnap] = await Promise.all([
      zone4
        ? this.db
            .collection('requests')
            .where('targetGeohash4Topics', 'array-contains', zone4)
            .limit(40)
            .get()
        : Promise.resolve(null),
      this.db
        .collection('requests')
        .where('requesterAnonId', '==', anonymousId)
        .limit(20)
        .get(),
      this.db
        .collection('requests')
        .where('acceptedByAnonId', '==', anonymousId)
        .limit(20)
        .get(),
    ]);

    const map = new Map<string, StoredRequest>();
    for (const snap of [zoneSnap, mineSnap, acceptedSnap]) {
      if (!snap) continue;
      for (const doc of snap.docs) {
        map.set(doc.id, doc.data() as StoredRequest);
      }
    }
    return Array.from(map.values());
  }

  async listDueFollowUpRequests(nowMs: number) {
    const snap = await this.db
      .collection('requests')
      .where('status', '==', 'DONOR_ON_THE_WAY')
      .where('nextFollowUpAt', '<=', nowMs)
      .get();
    return snap.docs.map((d) => d.data() as StoredRequest);
  }

  async addMessage(msg: StoredMessage) {
    await this.db
      .collection('requests')
      .doc(msg.requestId)
      .collection('messages')
      .doc(msg.id)
      .set(msg);
  }

  async listMessages(requestId: string) {
    const snap = await this.db
      .collection('requests')
      .doc(requestId)
      .collection('messages')
      .orderBy('sentAt', 'asc')
      .limit(50)
      .get();
    return snap.docs.map((d) => d.data() as StoredMessage);
  }

  async addReport(report: ReportRecord) {
    await this.db.collection('reports').doc(report.id).set(report);
  }
}

export function createDataStore(useFirestore: boolean): DataStore {
  if (useFirestore) {
    return new FirestoreStore(admin.firestore());
  }
  return new JsonFileStore();
}
