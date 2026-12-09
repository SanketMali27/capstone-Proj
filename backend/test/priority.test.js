const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WEIGHTS, DEFAULT_PREFERENCES, urgencyFor, isValidCoordinate, haversineKm,
  calculateWaitingTimeScore, calculateQuantitySuitability, calculatePickupReadinessScore,
  validateDonationNgoPair, scoreDonationNgoPair, calculateRedistributionPriority,
  validateAndNormalizePreferences, compareByScoreAndId, calculatePersonalizedScore,
} = require('../utils/redistributionPriority');

const NOW = new Date('2026-01-02T12:00:00Z');
const ngo = { _id: 'ngo-a', role: 'ngo', location: { type: 'Point', coordinates: [77.59, 12.97] } };
const listing = (overrides = {}) => ({
  _id: 'listing-a', status: 'available', intendedRecipientType: 'human', foodType: 'cooked', foodName: 'Rice',
  quantity: 50, quantityUnit: 'portions', restaurantLocation: { type: 'Point', coordinates: [77.5946, 12.9716] },
  createdAt: new Date(NOW.getTime() - 12 * 60 * 60 * 1000), pickupAvailableFrom: new Date(NOW.getTime() - 1000),
  pickupAvailableUntil: new Date(NOW.getTime() + 3600000), ...overrides,
});
const requirement = (overrides = {}) => ({ _id: 'req-a', ngo: 'ngo-a', status: 'active', foodType: 'cooked', itemName: 'rice', quantityRequired: 50, quantityFulfilled: 0, quantityUnit: 'portions', ...overrides });

test('fixed global weights and urgency bands', () => {
  assert.deepEqual(WEIGHTS, { waitingTime: .35, demandMatch: .3, distance: .2, quantity: .1, pickupAvailability: .05 });
  assert.equal(Number(Object.values(WEIGHTS).reduce((a, b) => a + b, 0).toFixed(2)), 1);
  assert.deepEqual(DEFAULT_PREFERENCES, { waitingTime: 35, demandMatch: 30, distance: 20, quantity: 10, pickupAvailability: 5 });
  assert.equal(urgencyFor(80), 'URGENT'); assert.equal(urgencyFor(60), 'HIGH'); assert.equal(urgencyFor(40), 'MEDIUM');
});

test('waiting time follows the 24 hour cap', () => {
  assert.equal(calculateWaitingTimeScore(NOW, NOW), 0);
  assert.equal(calculateWaitingTimeScore(NOW - 12 * 3600000, NOW), 50);
  assert.equal(calculateWaitingTimeScore(NOW - 24 * 3600000, NOW), 100);
  assert.equal(calculateWaitingTimeScore(NOW - 36 * 3600000, NOW), 100);
  assert.equal(calculateWaitingTimeScore('invalid', NOW), null);
});

test('quantity suitability is symmetric, exact and rejects nonpositive quantities', () => {
  assert.equal(calculateQuantitySuitability(50, 50), 100);
  assert.equal(calculateQuantitySuitability(100, 50), 50);
  assert.equal(calculateQuantitySuitability(25, 50), 50);
  assert.equal(calculateQuantitySuitability(10, 100), 10);
  assert.equal(calculateQuantitySuitability(0, 10), null);
  assert.equal(calculateQuantitySuitability(-1, 10), null);
});

test('Haversine uses GeoJSON longitude/latitude and invalid coordinates fail closed', () => {
  assert.equal(isValidCoordinate({ coordinates: [0, 0] }), false);
  assert.equal(isValidCoordinate({ coordinates: [181, 12] }), false);
  assert.equal(isValidCoordinate({ coordinates: [77.59, 12.97] }), true);
  assert.equal(haversineKm(null, ngo.location), null);
  assert.ok(haversineKm({ coordinates: [77.5946, 12.9716] }, ngo.location) < 1);
  assert.ok(Number.isFinite(haversineKm({ coordinates: [1, 0] }, { coordinates: [-179, 0] })));
});

test('pickup readiness handles immediate, future and invalid times', () => {
  assert.equal(calculatePickupReadinessScore(NOW, NOW), 100);
  assert.equal(calculatePickupReadinessScore(new Date(NOW.getTime() + 12 * 3600000), NOW), 50);
  assert.equal(calculatePickupReadinessScore('bad', NOW), null);
});

test('eligible pair has binary demand match and stores all five pair-specific factors', () => {
  const pair = scoreDonationNgoPair({ listing: listing(), ngo, requirements: [requirement()], now: NOW });
  assert.equal(pair.eligible, true);
  assert.equal(pair.factors.waitingTimeScore, 50);
  assert.equal(pair.factors.demandMatchScore, 100);
  assert.equal(pair.factors.quantityScore, 100);
  assert.ok(pair.score >= 0 && pair.score <= 100);
});

test('demand aggregation includes only this owner, active compatible item/unit with outstanding demand', () => {
  const reqs = [requirement(), requirement({ _id: 'other-owner', ngo: 'ngo-b' }), requirement({ _id: 'paused', status: 'paused' }), requirement({ _id: 'fulfilled', quantityFulfilled: 50 }), requirement({ _id: 'wrong-unit', quantityUnit: 'kg' }), requirement({ _id: 'wrong-item', itemName: 'dal' })];
  const result = validateDonationNgoPair({ listing: listing(), ngo, requirements: reqs, now: NOW });
  assert.equal(result.eligible, true);
  assert.equal(result.matches.length, 1);
  assert.equal(result.outstandingDemand, 50);
  assert.equal(validateDonationNgoPair({ listing: listing(), ngo, requirements: [], now: NOW }).reason, 'no_compatible_demand');
});

test('eligibility rejects missing timestamps/coordinates/pickup, recipient mismatch, expired and inactive listings', () => {
  const check = (overrides) => validateDonationNgoPair({ listing: listing(overrides), ngo, requirements: [requirement()], now: NOW });
  assert.equal(check({ createdAt: null }).reason, 'invalid_created_at');
  assert.equal(check({ restaurantLocation: null }).reason, 'invalid_coordinates');
  assert.equal(check({ pickupAvailableFrom: null }).reason, 'invalid_pickup_start');
  assert.equal(check({ pickupAvailableUntil: new Date(NOW.getTime() - 1) }).reason, 'pickup_window_expired');
  assert.equal(check({ pickupAvailableUntil: NOW }).reason, 'pickup_window_expired');
  assert.equal(check({ intendedRecipientType: 'animal' }).reason, 'recipient_type_mismatch');
  assert.equal(check({ status: 'claimed' }).reason, 'not_available');
  assert.equal(check({ createdAt: new Date(NOW.getTime() - 25 * 3600000) }).reason, 'donation_expired');
  assert.equal(check({ expiredAt: NOW }).reason, 'donation_expired');
  assert.equal(check({ quantity: 0 }).reason, 'invalid_donation_quantity');
  assert.equal(check({ restaurantLocation: { coordinates: [78.5, 12.97] } }).reason, 'distance_exceeded');
});

test('global priority is maximum fixed-weight eligible NGO pair and no-pair is explicit', () => {
  const ngoB = { _id: 'ngo-b', role: 'ngo', location: { coordinates: [77.5946, 12.9716] } };
  const result = calculateRedistributionPriority({ listing: listing(), recipients: [ngo, ngoB], requirements: [requirement(), requirement({ _id: 'req-b', ngo: 'ngo-b', quantityRequired: 25 })], now: NOW });
  const pairScores = [ngo, ngoB].map((candidate) => scoreDonationNgoPair({ listing: listing(), ngo: candidate, requirements: [requirement(), requirement({ _id: 'req-b', ngo: 'ngo-b', quantityRequired: 25 })], now: NOW }).score);
  assert.equal(result.priorityFactors.eligiblePairCount, 2);
  assert.equal(result.priorityFactors.hasEligibleNgo, true);
  assert.equal(result.priorityScore, Math.max(...pairScores));
  const none = calculateRedistributionPriority({ listing: listing(), recipients: [ngo], requirements: [], now: NOW });
  assert.equal(none.priorityFactors.hasEligibleNgo, false);
  assert.equal(none.priorityFactors.eligiblePairCount, 0);
  assert.equal(none.priorityScore, 0);
});

test('preferences reject invalid values and normalize accepted weights exactly', () => {
  const good = validateAndNormalizePreferences({ waitingTime: 1, demandMatch: 1, distance: 1, quantity: 1, pickupAvailability: 1 });
  assert.equal(good.valid, true);
  assert.equal(Object.values(good.preferences).reduce((a, b) => a + b, 0), 100);
  for (const preferences of [null, { ...DEFAULT_PREFERENCES, distance: -1 }, { ...DEFAULT_PREFERENCES, distance: '20' }, { ...DEFAULT_PREFERENCES, distance: Infinity }, { ...DEFAULT_PREFERENCES, extra: 1 }, { waitingTime: 0, demandMatch: 0, distance: 0, quantity: 0, pickupAvailability: 0 }]) {
    assert.equal(validateAndNormalizePreferences(preferences).valid, false);
  }
  const fractional = validateAndNormalizePreferences({ waitingTime: 84.45626568017607, demandMatch: 77.5354180421162, distance: 81.40384918879285, quantity: 26.977447564187106, pickupAvailability: 0.012968730888951452 });
  assert.equal(fractional.valid, true);
  assert.ok(Object.values(fractional.preferences).every((value) => value >= 0));
  assert.equal(Object.values(fractional.preferences).reduce((a, b) => a + b, 0), 100);
});

test('weighted score uses full precision before rounding the returned score', () => {
  const preciseListing = listing({
    quantity: 55.67523525749131,
    restaurantLocation: { type: 'Point', coordinates: [77.82862340117418, 12.97] },
    createdAt: new Date(NOW.getTime() - 15.438597309963564 * 3600000),
    pickupAvailableFrom: new Date('2026-01-02T21:06:31.800Z'),
    pickupAvailableUntil: new Date('2026-01-03T04:00:00Z'),
  });
  const pair = scoreDonationNgoPair({ listing: preciseListing, ngo, requirements: [requirement({ quantityRequired: 53 })], now: NOW });
  const raw = pair.rawFactors;
  const exact = raw.waitingTimeScore * .35 + raw.demandMatchScore * .3 + raw.distanceScore * .2 + raw.quantityScore * .1 + raw.pickupAvailabilityScore * .05;
  const roundedInputs = pair.factors.waitingTimeScore * .35 + pair.factors.demandMatchScore * .3 + pair.factors.distanceScore * .2 + pair.factors.quantityScore * .1 + pair.factors.pickupAvailabilityScore * .05;
  assert.equal(pair.score, Number(exact.toFixed(2)));
  assert.notEqual(pair.score, Number(roundedInputs.toFixed(2)));
});

test('score ties resolve by older creation time then stable ID', () => {
  const rows = [{ _id: 'b', score: 10, createdAt: new Date('2026-01-01') }, { _id: 'c', score: 10, createdAt: new Date('2026-01-02') }, { _id: 'a', score: 10, createdAt: new Date('2026-01-01') }];
  rows.sort(compareByScoreAndId('score'));
  assert.deepEqual(rows.map((row) => row._id), ['a', 'b', 'c']);
});

test('animal and industry feeds retain their intent-specific ranking path', () => {
  for (const [intent, role] of [['animal', 'animal_husbandry'], ['industry', 'industry']]) {
    const donation = { ...listing(), intendedRecipientType: intent };
    const recipient = { _id: `recipient-${intent}`, role, location: ngo.location };
    const global = calculateRedistributionPriority({ listing: donation, recipients: [recipient], now: NOW });
    const personal = calculatePersonalizedScore({ listing: donation, recipient, now: NOW });
    assert.equal(personal.eligible, true);
    assert.equal(typeof personal.personalScore, 'number');
    assert.equal(global.priorityFactors.hasEligibleNgo, false);
    assert.ok(global.priorityScore >= 0 && global.priorityScore <= 100);
  }
});
