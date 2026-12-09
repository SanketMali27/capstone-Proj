const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateRedistributionPriority, calculatePersonalizedScore } = require('../utils/redistributionPriority');

const now = new Date('2026-05-01T12:00:00Z');
const listing = (id, hours, lng, qty = 50) => ({
  _id: id, status: 'available', intendedRecipientType: 'human', foodType: 'cooked', foodName: 'Rice',
  quantity: qty, quantityUnit: 'portions', restaurantLocation: { type: 'Point', coordinates: [lng, 12.97] },
  createdAt: new Date(now - hours * 3600000), pickupAvailableFrom: new Date(now - 60000),
  pickupAvailableUntil: new Date(now.getTime() + 3600000),
});
const ngoA = { _id: 'a', role: 'ngo', location: { coordinates: [77.59, 12.97] }, priorityPreferences: { waitingTime: 10, demandMatch: 10, distance: 70, quantity: 5, pickupAvailability: 5 } };
const ngoB = { _id: 'b', role: 'ngo', location: { coordinates: [77.9, 12.97] }, priorityPreferences: { waitingTime: 10, demandMatch: 70, distance: 5, quantity: 10, pickupAvailability: 5 } };
const requirements = [
  { ngo: 'a', status: 'active', foodType: 'cooked', foodName: 'Rice', quantityRequired: 50, quantityFulfilled: 0, quantityUnit: 'portions' },
  { ngo: 'b', status: 'active', foodType: 'cooked', foodName: 'Rice', quantityRequired: 100, quantityFulfilled: 0, quantityUnit: 'portions' },
];
const preferenceC = { waitingTime: 60, demandMatch: 15, distance: 10, quantity: 5, pickupAvailability: 10 };

test('NGO personalized scores use each NGO location, own demand and own weights', () => {
  const donation = listing('d1', 12, 77.5946);
  const a = calculatePersonalizedScore({ listing: donation, recipient: ngoA, requirements, preferences: ngoA.priorityPreferences, now });
  const b = calculatePersonalizedScore({ listing: donation, recipient: ngoB, requirements, preferences: ngoB.priorityPreferences, now });
  assert.equal(a.eligible, true); assert.equal(b.eligible, true);
  assert.notEqual(a.personalScore, b.personalScore);
  assert.notEqual(a.personalFactors.distanceKm, b.personalFactors.distanceKm);
  assert.equal(a.personalFactors.distanceKm, Number((Math.round(a.personalFactors.distanceKm * 100) / 100)));
  assert.deepEqual(ngoA.priorityPreferences, { waitingTime: 10, demandMatch: 10, distance: 70, quantity: 5, pickupAvailability: 5 });
});

test('one NGO uses only its own active requirement and preferences', () => {
  const donation = listing('d2', 12, 77.5946);
  const beforeA = calculatePersonalizedScore({ listing: donation, recipient: ngoA, requirements, preferences: ngoA.priorityPreferences, now });
  const afterA = calculatePersonalizedScore({ listing: donation, recipient: ngoA, requirements, preferences: preferenceC, now });
  const b = calculatePersonalizedScore({ listing: donation, recipient: ngoB, requirements, preferences: ngoB.priorityPreferences, now });
  assert.notEqual(beforeA.personalScore, afterA.personalScore);
  assert.equal(b.personalScore, calculatePersonalizedScore({ listing: donation, recipient: ngoB, requirements, preferences: ngoB.priorityPreferences, now }).personalScore);
  assert.equal(beforeA.personalFactors.demandMatchScore, 100);
  const otherOwnerOnly = calculatePersonalizedScore({ listing: donation, recipient: ngoA, requirements: [requirements[1]], preferences: ngoA.priorityPreferences, now });
  assert.equal(otherOwnerOnly.eligible, false);
});

test('personal preference changes do not affect the global score; same listing can rank for both NGOs', () => {
  const donation = listing('d3', 8, 77.5946);
  const globalBefore = calculateRedistributionPriority({ listing: donation, recipients: [ngoA, ngoB], requirements, now });
  const personalA = calculatePersonalizedScore({ listing: donation, recipient: ngoA, requirements, preferences: ngoA.priorityPreferences, now });
  const personalB = calculatePersonalizedScore({ listing: donation, recipient: ngoB, requirements, preferences: ngoB.priorityPreferences, now });
  const globalAfter = calculateRedistributionPriority({ listing: donation, recipients: [ngoA, ngoB], requirements, now });
  assert.equal(globalBefore.priorityScore, globalAfter.priorityScore);
  assert.equal(personalA.eligible, true);
  assert.equal(personalB.eligible, true);
  assert.equal(personalA.personalFactors.demandMatchScore, 100);
  assert.equal(personalB.personalFactors.demandMatchScore, 100);
});

test('different donations can change ordering under different weights', () => {
  const olderFar = listing('older-far', 20, 77.9, 50);
  const newerNear = listing('newer-near', 2, 77.5946, 100);
  const prefsDemand = ngoB.priorityPreferences;
  const scoreOlderDistance = calculatePersonalizedScore({ listing: olderFar, recipient: ngoA, requirements, preferences: ngoA.priorityPreferences, now }).personalScore;
  const scoreNewNearDistance = calculatePersonalizedScore({ listing: newerNear, recipient: ngoA, requirements, preferences: ngoA.priorityPreferences, now }).personalScore;
  const scoreOlderDemand = calculatePersonalizedScore({ listing: olderFar, recipient: ngoB, requirements, preferences: prefsDemand, now }).personalScore;
  const scoreNewNearDemand = calculatePersonalizedScore({ listing: newerNear, recipient: ngoB, requirements, preferences: prefsDemand, now }).personalScore;
  assert.notEqual(scoreOlderDistance > scoreNewNearDistance, scoreOlderDemand > scoreNewNearDemand);
});
