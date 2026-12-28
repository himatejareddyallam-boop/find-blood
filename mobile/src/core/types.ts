export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';

/**
 * Strict 4-state requester workflow enforced across client & backend.
 */
export type RequestStatus =
  | 'WAITING_FOR_DONOR'
  | 'DONOR_ON_THE_WAY'
  | 'GOT_THE_BLOOD'
  | 'DIDNT_GET_IT';

export interface AnonymousSession {
  /** Opaque anonymous token generated after Email OTP validation */
  anonymousToken: string;
  /** Non-reversible salted hash of email (used only for 100-day cooldown enforcement) */
  anonymousId: string;
  /** User's display name or nickname */
  displayName?: string;
  /** User's selected blood group */
  bloodGroup: BloodGroup;
  /** Coarse precision-4 geohash for FCM topic subscription (never exact GPS) */
  zoneGeohash4: string;
  /** Coarse precision-5 geohash for local 25 km radius verification */
  zoneGeohash5: string;
  /** IANA timezone for 7:30 PM local follow-up scheduling */
  timezone: string;
  /** Timestamp (ms) until which donor is locked in 100-day cooldown, or null if active */
  cooldownUntil: number | null;
  /** Created timestamp (ms) */
  createdAt: number;
}

export interface BloodRequest {
  id: string;
  /** Anonymous requester ID (never exposes email or identity) */
  requesterAnonId: string;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  /** Public hospital or blood bank landmark (never personal home address) */
  hospitalLandmark: string;
  /** Optional exact meeting coordinates shared by requester for Google Maps accuracy */
  meetingLat?: number | null;
  meetingLon?: number | null;
  /** Precision-5 geohash of the hospital/request zone */
  centerGeohash5: string;
  /** Precision-4 geohash topics targeted within 25 km radius */
  targetGeohash4Topics: string[];
  /** Precision-5 geohash cells within 25 km radius (for interactive zone map) */
  targetGeohash5Cells: string[];
  status: RequestStatus;
  /** One-time anonymous verification code shared only with accepted donor */
  handoffCode: string;
  acceptedByAnonId: string | null;
  acceptedAt: number | null;
  /** Follow-up tracking: up to 3 daily 7:30 PM prompts */
  followUpCount: number;
  maxFollowUps: 3;
  lastFollowUpAt: number | null;
  nextFollowUpAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface RelayMessage {
  id: string;
  requestId: string;
  senderRole: 'REQUESTER' | 'DONOR';
  text: string;
  sentAt: number;
}

export interface FollowUpPrompt {
  requestId: string;
  dayNumber: number; // 1, 2, or 3
  scheduledFor: number;
  hospitalLandmark: string;
  bloodGroup: BloodGroup;
}
