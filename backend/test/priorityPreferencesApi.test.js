const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../routes/food');
const User = require('../models/User');

const preferenceRoute = router.stack.find((layer) => layer.route?.path === '/preferences' && layer.route.methods.put)?.route;
const handler = preferenceRoute.stack.at(-1).handle;

const invoke = async (body, userId = 'current-user') => {
  let statusCode = 200;
  let response;
  const req = { body, user: { _id: userId } };
  const res = {
    status(code) { statusCode = code; return this; },
    json(value) { response = value; return this; },
  };
  await handler(req, res);
  return { statusCode, response };
};

test('preference API persists validated normalized values for the authenticated user only', async () => {
  const original = User.findByIdAndUpdate;
  let updatedId;
  let persisted;
  User.findByIdAndUpdate = (id, update) => {
    updatedId = String(id);
    persisted = update.$set.priorityPreferences;
    return { select: async () => ({ priorityPreferences: persisted }) };
  };
  try {
    const result = await invoke({ preferences: { waitingTime: 1, demandMatch: 1, distance: 1, quantity: 1, pickupAvailability: 1 } });
    assert.equal(result.statusCode, 200);
    assert.equal(updatedId, 'current-user');
    assert.deepEqual(persisted, { waitingTime: 20, demandMatch: 20, distance: 20, quantity: 20, pickupAvailability: 20 });
    assert.equal(result.response.data.preferences.waitingTime, 20);
  } finally {
    User.findByIdAndUpdate = original;
  }
});

test('invalid preference API updates return 400 without overwriting existing preferences', async () => {
  const original = User.findByIdAndUpdate;
  let calls = 0;
  User.findByIdAndUpdate = () => { calls += 1; throw new Error('should not save'); };
  try {
    for (const preferences of [
      { waitingTime: -1, demandMatch: 20, distance: 20, quantity: 20, pickupAvailability: 20 },
      { waitingTime: '10', demandMatch: 20, distance: 20, quantity: 20, pickupAvailability: 20 },
      { waitingTime: 0, demandMatch: 0, distance: 0, quantity: 0, pickupAvailability: 0 },
      { waitingTime: 20, demandMatch: 20, distance: 20, quantity: 20, pickupAvailability: 20, unknown: 1 },
    ]) {
      const result = await invoke({ preferences });
      assert.equal(result.statusCode, 400);
      assert.equal(result.response.success, false);
    }
    assert.equal(calls, 0);
  } finally {
    User.findByIdAndUpdate = original;
  }
});

test('preference API reset restores defaults and targets only the current user', async () => {
  const original = User.findByIdAndUpdate;
  let id;
  let saved;
  User.findByIdAndUpdate = (userId, update) => {
    id = String(userId);
    saved = update.$set.priorityPreferences;
    return { select: async () => ({ priorityPreferences: saved }) };
  };
  try {
    const result = await invoke({ reset: true }, 'ngo-owned-id');
    assert.equal(result.statusCode, 200);
    assert.equal(id, 'ngo-owned-id');
    assert.deepEqual(saved, { waitingTime: 35, demandMatch: 30, distance: 20, quantity: 10, pickupAvailability: 5 });
  } finally {
    User.findByIdAndUpdate = original;
  }
});
