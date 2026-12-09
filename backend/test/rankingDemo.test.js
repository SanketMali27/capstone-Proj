const test = require('node:test');
const assert = require('node:assert/strict');
const { calculatePersonalizedScore, calculateRedistributionPriority } = require('../utils/redistributionPriority');

test('demo scenario gives each NGO a different first donation and keeps global scores shared', () => {
  const now = new Date('2026-01-01T12:00:00Z');
  const profiles = [
    { _id: 'ngo-a', role: 'ngo', location: { coordinates: [77.59, 12.97] }, weights: { waitingTime: 10, demandMatch: 10, distance: 70, quantity: 5, pickupAvailability: 5 }, demand: 35 },
    { _id: 'ngo-b', role: 'ngo', location: { coordinates: [77.64, 13] }, weights: { waitingTime: 10, demandMatch: 70, distance: 5, quantity: 10, pickupAvailability: 5 }, demand: 80 },
    { _id: 'ngo-c', role: 'ngo', location: { coordinates: [77.61, 12.98] }, weights: { waitingTime: 60, demandMatch: 15, distance: 10, quantity: 5, pickupAvailability: 10 }, demand: 55 },
  ];
  const specs = [[201, 20, 77.59, 12.97, 18, 0], [202, 35, 77.64, 13, 10, 2], [203, 55, 77.9, 13.2, 23, 0], [204, 80, 77.64, 13, 20, 4], [205, 110, 77.605, 12.975, 16, 1], [206, 50, 77.61, 12.98, 4, 0]];
  const listings = specs.map(([id, quantity, lng, lat, age, start]) => ({ _id: String(id), status: 'available', intendedRecipientType: 'human', foodType: 'cooked', foodName: 'Demo Rice', quantity, quantityUnit: 'portions', restaurantLocation: { coordinates: [lng, lat] }, createdAt: new Date(now.getTime() - age * 3600000), pickupAvailableFrom: new Date(now.getTime() + start * 3600000), pickupAvailableUntil: new Date(now.getTime() + (start + 8) * 3600000) }));
  const requirements = profiles.map((profile) => ({ ngo: profile._id, status: 'active', foodType: 'cooked', quantityUnit: 'portions', quantityRequired: profile.demand, quantityFulfilled: 0 }));
  const orders = profiles.map((profile, index) => listings.map((listing) => ({ listing, ...calculatePersonalizedScore({ listing, recipient: profile, requirements: [requirements[index]], preferences: profile.weights, now }) })).filter((item) => item.eligible).sort((a, b) => b.personalScore - a.personalScore || String(a.listing._id).localeCompare(String(b.listing._id))));
  assert.equal(orders[0].length, 6);
  assert.equal(orders[1].length, 6);
  assert.equal(orders[2].length, 6);
  assert.deepEqual(orders.map((order) => order[0].listing._id), ['201', '204', '203']);
  const global = listings.map((listing) => ({ listing, ...calculateRedistributionPriority({ listing, recipients: profiles, requirements, now }) }));
  assert.ok(global.every((item) => item.priorityFactors.hasEligibleNgo));
  for (const profile of profiles) {
    const recalc = listings.map((listing) => calculateRedistributionPriority({ listing, recipients: profiles, requirements, now }));
    assert.deepEqual(recalc.map((item) => item.priorityScore), global.map((item) => item.priorityScore));
    assert.ok(profile._id);
  }
});
