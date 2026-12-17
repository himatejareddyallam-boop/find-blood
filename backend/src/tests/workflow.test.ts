import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canDonateTo,
  canTransitionStatus,
  COOLDOWN_DAYS,
  COOLDOWN_MS,
  getNext730PmTimestamp,
} from '../../../mobile/src/core/blood';
import {
  encodeGeohash,
  getGeohashesWithinRadius,
  isGeohashWithinRadius,
} from '../../../mobile/src/core/geohash';

test('geohash 25km radius includes center cell and nearby cells', () => {
  const lat = 12.9716;
  const lon = 77.5946;
  const center4 = encodeGeohash(lat, lon, 4);
  const center5 = encodeGeohash(lat, lon, 5);
  const topics = getGeohashesWithinRadius(lat, lon, 25, 4);
  const cells5 = getGeohashesWithinRadius(lat, lon, 25, 5);

  assert.ok(topics.includes(center4), 'Precision-4 topics must include center geohash');
  assert.ok(cells5.includes(center5), 'Precision-5 cells must include center geohash');
  assert.ok(topics.length >= 4 && topics.length <= 16, `Expected 4..16 p4 topics, got ${topics.length}`);
  assert.ok(isGeohashWithinRadius(center5, center5, 25));
});

test('blood compatibility rules enforce universal donor and recipient', () => {
  assert.equal(canDonateTo('O-', 'AB+'), true);
  assert.equal(canDonateTo('O-', 'O-'), true);
  assert.equal(canDonateTo('AB+', 'O-'), false);
  assert.equal(canDonateTo('A+', 'A-'), false);
});

test('4-state requester workflow enforces valid transitions', () => {
  assert.equal(canTransitionStatus('WAITING_FOR_DONOR', 'DONOR_ON_THE_WAY'), true);
  assert.equal(canTransitionStatus('DONOR_ON_THE_WAY', 'GOT_THE_BLOOD'), true);
  assert.equal(canTransitionStatus('DONOR_ON_THE_WAY', 'DIDNT_GET_IT'), true);
  assert.equal(canTransitionStatus('GOT_THE_BLOOD', 'WAITING_FOR_DONOR'), false);
  assert.equal(canTransitionStatus('DIDNT_GET_IT', 'DONOR_ON_THE_WAY'), false);
});

test('100-day cooldown and 7:30 PM scheduling math', () => {
  assert.equal(COOLDOWN_DAYS, 100);
  assert.equal(COOLDOWN_MS, 100 * 24 * 60 * 60 * 1000);
  const sampleNow = new Date(2026, 11, 16, 18, 0, 0, 0).getTime();
  const next = new Date(getNext730PmTimestamp(sampleNow));
  assert.equal(next.getHours(), 19);
  assert.equal(next.getMinutes(), 30);
  assert.equal(next.getDate(), 16);
});
