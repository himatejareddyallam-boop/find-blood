import { BloodGroup, RequestStatus } from './types';

export const ALL_BLOOD_GROUPS: BloodGroup[] = [
  'O-',
  'O+',
  'A-',
  'A+',
  'B-',
  'B+',
  'AB-',
  'AB+',
];

/**
 * Red blood cell compatibility map:
 * Key = recipient blood group, Value = compatible donor blood groups.
 */
const COMPATIBLE_DONORS: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
};

export function canDonateTo(donor: BloodGroup, recipient: BloodGroup): boolean {
  return COMPATIBLE_DONORS[recipient].includes(donor);
}

export function getCompatibleDonors(recipient: BloodGroup): BloodGroup[] {
  return COMPATIBLE_DONORS[recipient];
}

export const COOLDOWN_DAYS = 100;
export const COOLDOWN_MS = COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
export const MAX_FOLLOW_UPS = 3;

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  WAITING_FOR_DONOR: 'Waiting for donor',
  DONOR_ON_THE_WAY: 'Donor on the way',
  GOT_THE_BLOOD: 'Got the blood',
  DIDNT_GET_IT: "Didn't get it",
};

/**
 * Enforces valid transitions in the 4-state requester workflow.
 */
export function canTransitionStatus(from: RequestStatus, to: RequestStatus): boolean {
  if (from === 'WAITING_FOR_DONOR') {
    return to === 'DONOR_ON_THE_WAY' || to === 'GOT_THE_BLOOD' || to === 'DIDNT_GET_IT';
  }
  if (from === 'DONOR_ON_THE_WAY') {
    return to === 'GOT_THE_BLOOD' || to === 'DIDNT_GET_IT' || to === 'WAITING_FOR_DONOR';
  }
  return false;
}

/**
 * Computes the next 7:30 PM timestamp in local time (or after `fromMs`).
 */
export function getNext730PmTimestamp(fromMs = Date.now()): number {
  const date = new Date(fromMs);
  const target = new Date(date);
  target.setHours(19, 30, 0, 0);
  if (target.getTime() <= fromMs) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}
