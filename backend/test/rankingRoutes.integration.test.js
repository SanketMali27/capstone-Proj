const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const http = require('node:http');
const foodRouter = require('../routes/food');
const User = require('../models/User');
const FoodListing = require('../models/FoodListing');
const NGORequirement = require('../models/NGORequirement');

test('mounted ranking routes enforce auth, persist preferences, and separate personal/global feed ordering', async () => {
  const methods = [
    [User, 'findById'], [User, 'findByIdAndUpdate'], [FoodListing, 'updateMany'], [FoodListing, 'find'], [NGORequirement, 'find'],
  ];
  const originals = methods.map(([model, name]) => [model, name, model[name]]);
  const ngoIds = ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439013', '507f1f77bcf86cd799439014'];
  const preferences = [
    { waitingTime: 10, demandMatch: 10, distance: 70, quantity: 5, pickupAvailability: 5 },
    { waitingTime: 10, demandMatch: 70, distance: 5, quantity: 10, pickupAvailability: 5 },
    { waitingTime: 60, demandMatch: 15, distance: 10, quantity: 5, pickupAvailability: 10 },
  ];
  const savedPreferences = new Map(ngoIds.map((id, index) => [id, preferences[index]]));
  const ngos = ngoIds.map((id, index) => ({ _id: id, role: 'ngo', location: { type: 'Point', coordinates: [[77.59, 12.97], [77.64, 13], [77.61, 12.98]][index] }, get priorityPreferences() { return savedPreferences.get(id); } }));
  const ngo = ngos[0];
  const ngoId = ngoIds[0];
  const restaurant = { _id: '507f1f77bcf86cd799439012', role: 'restaurant' };
  const now = Date.now();
  const listings = [
    { _id: '507f1f77bcf86cd799439021', status: 'available', intendedRecipientType: 'human', foodType: 'cooked', foodName: 'Older farther donation', quantity: 50, quantityUnit: 'portions', restaurantLocation: { type: 'Point', coordinates: [77.64, 13] }, createdAt: new Date(now - 18 * 3600000), pickupAvailableFrom: new Date(now - 300000), pickupAvailableUntil: new Date(now + 4 * 3600000), priorityScore: 95, urgencyLevel: 'URGENT', priorityFactors: { waitingTimeScore: 75, demandMatchScore: 100, distanceScore: 80, quantityScore: 100, pickupAvailabilityScore: 100, nearestDistanceKm: 7 } },
    { _id: '507f1f77bcf86cd799439022', status: 'available', intendedRecipientType: 'human', foodType: 'cooked', foodName: 'Newer closer donation', quantity: 50, quantityUnit: 'portions', restaurantLocation: { type: 'Point', coordinates: [77.5901, 12.9701] }, createdAt: new Date(now - 2 * 3600000), pickupAvailableFrom: new Date(now - 300000), pickupAvailableUntil: new Date(now + 4 * 3600000), priorityScore: 90, urgencyLevel: 'HIGH', priorityFactors: { waitingTimeScore: 8, demandMatchScore: 100, distanceScore: 99, quantityScore: 100, pickupAvailabilityScore: 100, nearestDistanceKm: 1 } },
  ].map((value) => ({ ...value, restaurantId: 'restaurant-1', claimedBy: null, toObject() { const { toObject, ...plain } = this; return plain; } }));
  const reqs = ngos.map((user, index) => ({ _id: `requirement-${index}`, ngo: user._id, status: 'active', foodType: 'cooked', quantityRequired: [50, 80, 55][index], quantityFulfilled: 0, quantityUnit: 'portions' }));

  process.env.JWT_SECRET = 'ranking-route-test-secret';
  User.findById = (id) => ({ select: async () => ngos.find((user) => String(user._id) === String(id)) || restaurant });
  User.findByIdAndUpdate = (id, update) => {
    const idString = String(id);
    assert.ok(ngoIds.includes(idString));
    savedPreferences.set(idString, update.$set.priorityPreferences);
    return { select: async () => ({ priorityPreferences: savedPreferences.get(idString) }) };
  };
  FoodListing.updateMany = async () => ({ acknowledged: true });
  FoodListing.find = () => {
    const query = {
      sort() { return this; },
      populate() { return this; },
      then(resolve, reject) { return Promise.resolve(listings).then(resolve, reject); },
    };
    return query;
  };
  NGORequirement.find = (query) => ({ lean: async () => reqs.filter((item) => String(item.ngo) === String(query.ngo) && item.status === query.status) });

  const app = express();
  app.use(express.json());
  app.use('/api/food', foodRouter);
  const server = http.createServer(app);
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/food`;
    const token = (id) => jwt.sign({ id }, process.env.JWT_SECRET);
    const get = (path, userId) => fetch(`${base}${path}`, { headers: userId ? { Authorization: `Bearer ${token(userId)}` } : {} });
    const authMissing = await get('/preferences');
    assert.equal(authMissing.status, 401);
    const wrongRole = await get('/preferences', restaurant._id);
    assert.equal(wrongRole.status, 403);

    const prefsBefore = await get('/preferences', ngoId);
    assert.equal(prefsBefore.status, 200);
    const oldSaved = (await prefsBefore.json()).data.preferences;
    const globalBeforeUpdate = await (await get('/?sortBy=priority', ngoId)).json();
    const invalidUpdate = await fetch(`${base}/preferences`, { method: 'PUT', headers: { Authorization: `Bearer ${token(ngoId)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ preferences: { waitingTime: -1, demandMatch: 1, distance: 1, quantity: 1, pickupAvailability: 1 } }) });
    assert.equal(invalidUpdate.status, 400);
    assert.deepEqual(savedPreferences.get(ngoId), oldSaved);
    const update = await fetch(`${base}/preferences`, { method: 'PUT', headers: { Authorization: `Bearer ${token(ngoId)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ preferences: { waitingTime: 1, demandMatch: 1, distance: 90, quantity: 1, pickupAvailability: 1 } }) });
    assert.equal(update.status, 200);
    const persistedAfterReload = await (await get('/preferences', ngoId)).json();
    assert.deepEqual(persistedAfterReload.data.preferences, savedPreferences.get(ngoId));
    assert.deepEqual(savedPreferences.get(ngoIds[1]), preferences[1]);
    assert.deepEqual(savedPreferences.get(ngoIds[2]), preferences[2]);

    const defaultFeed = await (await get('/', ngoId)).json();
    const globalFeed = await (await get('/?sortBy=priority', ngoId)).json();
    assert.equal(defaultFeed.success, true);
    assert.deepEqual(defaultFeed.data.map((item) => item._id), [listings[1]._id, listings[0]._id]);
    assert.deepEqual(globalFeed.data.map((item) => item._id), [listings[0]._id, listings[1]._id]);
    assert.deepEqual(globalFeed.data.map((item) => item.priorityScore), globalBeforeUpdate.data.map((item) => item.priorityScore));
    const feeds = [defaultFeed.data];
    for (let index = 1; index < ngos.length; index += 1) {
      const feed = await (await get('/', ngoIds[index])).json();
      const global = await (await get('/?sortBy=priority', ngoIds[index])).json();
      feeds.push(feed.data);
      assert.deepEqual(global.data.map((item) => item._id), globalFeed.data.map((item) => item._id));
      assert.deepEqual(global.data.map((item) => item.priorityScore), globalFeed.data.map((item) => item.priorityScore));
      assert.deepEqual(feed.data[0].appliedWeights, savedPreferences.get(ngoIds[index]));
    }
    assert.ok(new Set(feeds.map((feed) => feed[0]._id)).size >= 2);
    assert.ok(feeds.every((feed) => feed.some((item) => item._id === listings[0]._id)));
    for (const item of defaultFeed.data) {
      assert.equal(typeof item.personalScore, 'number');
      assert.equal(typeof item.priorityScore, 'number');
      assert.equal(typeof item.personalFactors.distanceScore, 'number');
      assert.deepEqual(item.appliedWeights, savedPreferences.get(ngoId));
      assert.equal(item.status, 'available');
    }
    const malformed = { _id: 'malformed', status: 'available', intendedRecipientType: 'human', foodType: 'cooked', quantity: 5, quantityUnit: 'portions', restaurantLocation: { coordinates: [0, 0] }, createdAt: null, pickupAvailableFrom: null };
    listings.push(malformed);
    const malformedFeed = await (await get('/', ngoId)).json();
    assert.equal(malformedFeed.data.length, 2);
    listings.pop();
    const remaining = [...listings];
    listings.splice(0, listings.length);
    const emptyFeed = await (await get('/', ngoId)).json();
    assert.deepEqual(emptyFeed.data, []);
    listings.push(...remaining);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const [model, name, original] of originals) model[name] = original;
  }
});
