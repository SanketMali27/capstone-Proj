// Isolated NGO-ranking demonstration data. Only records with these exact IDs/emails are touched.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('./models/User');
const FoodListing = require('./models/FoodListing');
const NGORequirement = require('./models/NGORequirement');
const { calculateRedistributionPriority, calculatePersonalizedScore } = require('./utils/redistributionPriority');
const { connectToDatabase } = require('./utils/db');

const point = (longitude, latitude) => ({ type: 'Point', coordinates: [longitude, latitude] });
const stableId = (number) => new mongoose.Types.ObjectId(number.toString(16).padStart(24, '0'));
const password = 'FoodBridgeDemoOnly!26';
const profiles = [
  { key: 'A', email: 'demo-ngo-a@foodbridge-demo.local', name: 'Demo NGO A — Distance', coordinates: [77.59, 12.97], priorityPreferences: { waitingTime: 10, demandMatch: 10, distance: 70, quantity: 5, pickupAvailability: 5 }, demand: 35 },
  { key: 'B', email: 'demo-ngo-b@foodbridge-demo.local', name: 'Demo NGO B — Demand', coordinates: [77.64, 13.0], priorityPreferences: { waitingTime: 10, demandMatch: 70, distance: 5, quantity: 10, pickupAvailability: 5 }, demand: 80 },
  { key: 'C', email: 'demo-ngo-c@foodbridge-demo.local', name: 'Demo NGO C — Waiting Time', coordinates: [77.61, 12.98], priorityPreferences: { waitingTime: 60, demandMatch: 15, distance: 10, quantity: 5, pickupAvailability: 10 }, demand: 55 },
];
const restaurants = [1, 2, 3].map((n) => ({ _id: stableId(100 + n), name: `Demo Restaurant ${n}`, email: `demo-restaurant-${n}@foodbridge-demo.local`, password, role: 'restaurant', organizationName: `FoodBridge Demo Kitchen ${n}`, phone: '', address: 'Development demonstration only', location: point(77.6 + n * .01, 12.97 + n * .005), isVerified: true }));
const listingSpecs = [
  { id: 201, restaurant: 0, foodName: 'Demo Rice Batch 20', quantity: 20, longitude: 77.59, latitude: 12.97, ageHours: 18, pickupHours: 0 },
  { id: 202, restaurant: 1, foodName: 'Demo Rice Batch 35', quantity: 35, longitude: 77.64, latitude: 13.0, ageHours: 10, pickupHours: 2 },
  { id: 203, restaurant: 2, foodName: 'Demo Rice Batch 55', quantity: 55, longitude: 77.9, latitude: 13.2, ageHours: 23, pickupHours: 0 },
  { id: 204, restaurant: 0, foodName: 'Demo Rice Batch 80', quantity: 80, longitude: 77.64, latitude: 13.0, ageHours: 20, pickupHours: 4 },
  { id: 205, restaurant: 1, foodName: 'Demo Rice Batch 110', quantity: 110, longitude: 77.605, latitude: 12.975, ageHours: 16, pickupHours: 1 },
  { id: 206, restaurant: 2, foodName: 'Demo Rice Batch 50', quantity: 50, longitude: 77.61, latitude: 12.98, ageHours: 4, pickupHours: 0 },
];
const FIXED_REFERENCE_TIME = new Date('2026-01-01T12:00:00Z');

function runFixedEvaluation() {
  const recipients = profiles.map((profile, index) => ({
    _id: stableId(10 + index), role: 'ngo', priorityPreferences: profile.priorityPreferences,
    location: point(...profile.coordinates),
  }));
  const requirements = profiles.map((profile, index) => ({
    _id: stableId(20 + index), ngo: recipients[index]._id, status: 'active', foodType: 'cooked', itemName: '',
    quantityRequired: profile.demand, quantityFulfilled: 0, quantityUnit: 'portions',
  }));
  const listings = listingSpecs.map((spec) => ({
    _id: stableId(spec.id), status: 'available', intendedRecipientType: 'human', foodType: 'cooked',
    foodName: spec.foodName, quantity: spec.quantity, quantityUnit: 'portions',
    restaurantLocation: point(spec.longitude, spec.latitude),
    createdAt: new Date(FIXED_REFERENCE_TIME.getTime() - spec.ageHours * 3600000),
    pickupAvailableFrom: new Date(FIXED_REFERENCE_TIME.getTime() + spec.pickupHours * 3600000),
    pickupAvailableUntil: new Date(FIXED_REFERENCE_TIME.getTime() + (spec.pickupHours + 8) * 3600000),
  }));
  console.log(`Fixed-reference evaluation at ${FIXED_REFERENCE_TIME.toISOString()} (no database writes):`);
  for (let index = 0; index < profiles.length; index += 1) {
    const ranked = listings.map((listing) => ({ listing, ...calculatePersonalizedScore({
      listing, recipient: recipients[index], requirements: [requirements[index]],
      preferences: profiles[index].priorityPreferences, now: FIXED_REFERENCE_TIME,
    }) })).filter((item) => item.eligible).sort((a, b) => b.personalScore - a.personalScore || a.listing.createdAt - b.listing.createdAt || String(a.listing._id).localeCompare(String(b.listing._id)));
    console.log(`NGO ${profiles[index].key}: ${ranked.map((item) => `${item.listing.foodName}=${item.personalScore.toFixed(2)}`).join(' | ')}`);
  }
  const global = listings.map((listing) => ({ listing, ...calculateRedistributionPriority({ listing, recipients, requirements, now: FIXED_REFERENCE_TIME }) })).sort((a, b) => b.priorityScore - a.priorityScore || a.listing.createdAt - b.listing.createdAt || String(a.listing._id).localeCompare(String(b.listing._id)));
  console.log(`Global: ${global.map((item) => `${item.listing.foodName}=${item.priorityScore.toFixed(2)}`).join(' | ')}`);
}

async function run() {
  if (process.argv.includes('--evaluate')) {
    runFixedEvaluation();
    return;
  }
  if (process.env.NODE_ENV === 'production' || process.env.FOODBRIDGE_ENABLE_DEMO_SEED !== '1') {
    throw new Error('Set FOODBRIDGE_ENABLE_DEMO_SEED=1 in a non-production environment to enable this isolated demo seed.');
  }
  await connectToDatabase(mongoose);
  if (process.argv.includes('--reset')) {
    await Promise.all([
      FoodListing.deleteMany({ _id: { $in: listingSpecs.map((item) => stableId(item.id)) } }),
      NGORequirement.deleteMany({ _id: { $in: profiles.map((_, index) => stableId(20 + index)) } }),
      User.deleteMany({ email: { $in: [...profiles.map((item) => item.email), ...restaurants.map((item) => item.email)] } }),
    ]);
    console.log('Removed only the isolated ranking demo records.');
    await mongoose.disconnect();
    return;
  }
  const hashedPassword = await bcrypt.hash(password, 10);
  const demoUsers = [];
  for (let index = 0; index < profiles.length; index += 1) {
    const profile = profiles[index];
    const user = await User.findOneAndUpdate({ email: profile.email }, { $set: {
      name: profile.name, email: profile.email, password: hashedPassword, role: 'ngo',
      organizationName: profile.name, address: 'Development demonstration only', location: point(...profile.coordinates),
      priorityPreferences: profile.priorityPreferences, isVerified: true,
    }, $setOnInsert: { _id: stableId(10 + index) } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    demoUsers.push(user);
  }
  const demoRestaurants = [];
  for (const restaurant of restaurants) {
    const { _id, ...fields } = restaurant;
    demoRestaurants.push(await User.findOneAndUpdate({ email: fields.email }, { $set: { ...fields, password: hashedPassword }, $setOnInsert: { _id } }, { upsert: true, new: true, setDefaultsOnInsert: true }));
  }
  for (let index = 0; index < profiles.length; index += 1) {
    await NGORequirement.findOneAndUpdate({ _id: stableId(20 + index) }, { $set: {
      ngo: demoUsers[index]._id, foodType: 'cooked', itemName: '', quantityRequired: profiles[index].demand,
      quantityFulfilled: 0, quantityUnit: 'portions', location: demoUsers[index].location, status: 'active',
    } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  }
  const now = new Date();
  const listings = [];
  for (const spec of listingSpecs) {
    const listing = await FoodListing.findOneAndUpdate({ _id: stableId(spec.id) }, { $set: {
      restaurantId: demoRestaurants[spec.restaurant]._id, restaurantName: demoRestaurants[spec.restaurant].organizationName,
      restaurantLocation: point(spec.longitude, spec.latitude), foodName: spec.foodName, foodType: 'cooked', foodCategory: 'veg',
      quantity: spec.quantity, quantityUnit: 'portions', description: 'Isolated development ranking demonstration record.',
      intendedRecipientType: 'human', status: 'available', claimedBy: null,
      createdAt: new Date(now.getTime() - spec.ageHours * 3600000), updatedAt: now,
      expiredAt: null, cancelledAt: null, requestedAt: null, claimedAt: null, pickedUpAt: null, completedAt: null,
      pickupAvailableFrom: new Date(now.getTime() + spec.pickupHours * 3600000),
      pickupAvailableUntil: new Date(now.getTime() + (spec.pickupHours + 8) * 3600000),
    } }, { upsert: true, new: true, setDefaultsOnInsert: true, timestamps: false });
    listings.push(listing.toObject());
  }
  const requirements = await NGORequirement.find({ _id: { $in: profiles.map((_, index) => stableId(20 + index)) } }).lean();
  const globals = listings.map((listing) => ({ _id: listing._id, ...calculateRedistributionPriority({ listing, recipients: demoUsers, requirements, now }) }));
  for (const global of globals) await FoodListing.updateOne({ _id: global._id }, { $set: { priorityScore: global.priorityScore, urgencyLevel: global.urgencyLevel, priorityFactors: global.priorityFactors } });
  console.log('Development-only demo dataset upserted. Credentials for all six accounts:', password);
  for (let index = 0; index < profiles.length; index += 1) {
    const ranked = listings.map((listing) => ({ listing, ...calculatePersonalizedScore({ listing, recipient: demoUsers[index], requirements: requirements.filter((item) => String(item.ngo) === String(demoUsers[index]._id)), preferences: profiles[index].priorityPreferences, now }) })).filter((item) => item.eligible).sort((a, b) => b.personalScore - a.personalScore || new Date(a.listing.createdAt) - new Date(b.listing.createdAt) || String(a.listing._id).localeCompare(String(b.listing._id)));
    console.log(`NGO ${profiles[index].key}:`, ranked.map((item) => `${item.listing.foodName}=${item.personalScore}`).join(' | '));
  }
  console.log('Global order:', globals.sort((a, b) => b.priorityScore - a.priorityScore || new Date(a.createdAt) - new Date(b.createdAt) || String(a._id).localeCompare(String(b._id))).map((item) => `${listings.find((listing) => String(listing._id) === String(item._id)).foodName}=${item.priorityScore}`).join(' | '));
  await mongoose.disconnect();
}

run().catch(async (error) => { console.error('Demo seed failed:', error.message); await mongoose.disconnect(); process.exitCode = 1; });
