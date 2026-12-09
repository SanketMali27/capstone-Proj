/** Shared scoring, eligibility and preference helpers for FoodBridge ranking. */

const WEIGHTS = Object.freeze({
  waitingTime: 0.35,
  demandMatch: 0.30,
  distance: 0.20,
  quantity: 0.10,
  pickupAvailability: 0.05,
});

const DEFAULT_PREFERENCES = Object.freeze({
  waitingTime: 35,
  demandMatch: 30,
  distance: 20,
  quantity: 10,
  pickupAvailability: 5,
});

const LIMITS = Object.freeze({ waitingHoursToMax: 24, distanceKmToMax: 50 });
const PREFERENCE_KEYS = Object.keys(DEFAULT_PREFERENCES);
const clamp = (value, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const toDate = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};
const finitePositive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const idOf = (value) => String(value?._id ?? value ?? '');

const isValidCoordinate = (point) => {
  if (!point || !Array.isArray(point.coordinates) || point.coordinates.length !== 2) return false;
  const [lon, lat] = point.coordinates;
  return Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90 && !(lon === 0 && lat === 0);
};

const haversineKm = (a, b) => {
  if (!isValidCoordinate(a) || !isValidCoordinate(b)) return null;
  const [lon1, lat1] = a.coordinates;
  const [lon2, lat2] = b.coordinates;
  const rad = (n) => (n * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const rawH = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  const h = clamp(rawH, 0, 1);
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

const normalizeFoodItem = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const requirementMatchesFoodItem = (requirement, listing) => {
  const requiredItem = normalizeFoodItem(requirement?.itemName);
  return !requiredItem || requiredItem === normalizeFoodItem(listing?.foodName);
};

const urgencyFor = (score) => {
  const numericScore = Number.isFinite(Number(score)) ? Number(score) : 0;
  if (numericScore >= 80) return 'URGENT';
  if (numericScore >= 60) return 'HIGH';
  if (numericScore >= 40) return 'MEDIUM';
  return 'NORMAL';
};

const validateAndNormalizePreferences = (prefs, { allowPartial = false } = {}) => {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
    return { valid: false, error: 'Preferences must be an object.' };
  }
  const unknown = Object.keys(prefs).filter((key) => !PREFERENCE_KEYS.includes(key));
  if (unknown.length) return { valid: false, error: `Unknown preference key(s): ${unknown.join(', ')}.` };
  if (!allowPartial && PREFERENCE_KEYS.some((key) => !Object.hasOwn(prefs, key))) {
    return { valid: false, error: 'All five preference values are required.' };
  }
  const values = {};
  for (const key of PREFERENCE_KEYS) {
    const value = Object.hasOwn(prefs, key) ? prefs[key] : DEFAULT_PREFERENCES[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
      return { valid: false, error: `${key} must be a finite number from 0 to 100.` };
    }
    values[key] = value;
  }
  const total = PREFERENCE_KEYS.reduce((sum, key) => sum + values[key], 0);
  if (!Number.isFinite(total) || total <= 0) return { valid: false, error: 'At least one preference must be greater than zero.' };
  const normalized = Object.fromEntries(PREFERENCE_KEYS.map((key) => [
    key,
    Number(((values[key] / total) * 100).toFixed(2)),
  ]));
  const roundedTotal = PREFERENCE_KEYS.reduce((sum, key) => sum + normalized[key], 0);
  const adjustmentKey = PREFERENCE_KEYS.reduce((largest, key) => normalized[key] > normalized[largest] ? key : largest, PREFERENCE_KEYS[0]);
  normalized[adjustmentKey] = Number((normalized[adjustmentKey] + 100 - roundedTotal).toFixed(2));
  return { valid: true, preferences: normalized };
};

// Legacy callers and existing stored profiles remain readable; API writes use the strict validator above.
const normalizePreferences = (prefs = {}) => {
  const values = Object.fromEntries(PREFERENCE_KEYS.map((key) => {
    const value = prefs?.[key] ?? DEFAULT_PREFERENCES[key];
    return [key, typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0];
  }));
  const total = PREFERENCE_KEYS.reduce((sum, key) => sum + values[key], 0);
  return total > 0 ? validateAndNormalizePreferences(values).preferences : { ...DEFAULT_PREFERENCES };
};

const getCompatibleDemand = (listing, recipient, requirements = []) => {
  const ownerId = idOf(recipient);
  const foodType = String(listing?.foodType || '').toLowerCase();
  const unit = listing?.quantityUnit;
  const matches = requirements.filter((item) => {
    if (idOf(item.ngo) !== ownerId || item.status !== 'active') return false;
    if (String(item.foodType || '').toLowerCase() !== foodType) return false;
    if (!unit || item.quantityUnit !== unit || !requirementMatchesFoodItem(item, listing)) return false;
    const required = Number(item.quantityRequired);
    const fulfilled = Number(item.quantityFulfilled ?? 0);
    return Number.isFinite(required) && Number.isFinite(fulfilled) && Math.max(0, required - fulfilled) > 0;
  });
  const outstandingDemand = matches.reduce((sum, item) => sum + Math.max(0, Number(item.quantityRequired) - Number(item.quantityFulfilled ?? 0)), 0);
  return { matches, outstandingDemand };
};

const calculateWaitingTimeScore = (createdAtValue, nowValue) => {
  const createdAt = toDate(createdAtValue);
  const now = toDate(nowValue);
  if (!createdAt || !now) return null;
  return clamp(((Math.max(0, now - createdAt) / 60000) / 1440) * 100);
};

const calculateQuantitySuitability = (donatedQuantity, outstandingDemand) => {
  if (!finitePositive(donatedQuantity) || !finitePositive(outstandingDemand)) return null;
  return 100 * Math.min(donatedQuantity, outstandingDemand) / Math.max(donatedQuantity, outstandingDemand);
};

const calculatePickupReadinessScore = (pickupAvailableFrom, nowValue) => {
  const from = toDate(pickupAvailableFrom);
  const now = toDate(nowValue);
  if (!from || !now) return null;
  return from <= now ? 100 : clamp(100 * (1 - (from - now) / 86400000));
};

const validateDonationNgoPair = ({ listing, ngo, requirements = [], now = new Date() }) => {
  const reject = (reason, message) => ({ eligible: false, reason, message });
  const current = toDate(now);
  if (!current) return reject('invalid_now', 'Ranking time is invalid.');
  if (!listing || listing.status !== 'available') return reject('not_available', 'Donation is not currently available.');
  if (listing.intendedRecipientType !== 'human' || ngo?.role !== 'ngo') return reject('recipient_type_mismatch', 'Donation is not intended for this recipient type.');
  if (listing.expiredAt != null) return reject('donation_expired', 'Donation is marked as expired.');
  const createdAt = toDate(listing.createdAt);
  if (!createdAt) return reject('invalid_created_at', 'Donation creation time is missing or invalid.');
  if (createdAt > current) return reject('invalid_created_at', 'Donation creation time is in the future.');
  if (current - createdAt >= LIMITS.waitingHoursToMax * 60 * 60 * 1000) return reject('donation_expired', 'Donation has expired.');
  if (!String(listing.foodType || '').trim() || !String(listing.quantityUnit || '').trim()) return reject('missing_food_compatibility', 'Donation food type or quantity unit is missing.');
  if (!finitePositive(listing.quantity)) return reject('invalid_donation_quantity', 'Donation quantity must be finite and positive.');
  const from = toDate(listing.pickupAvailableFrom);
  const until = listing.pickupAvailableUntil == null ? null : toDate(listing.pickupAvailableUntil);
  if (!from) return reject('invalid_pickup_start', 'Pickup start time is missing or invalid.');
  if (listing.pickupAvailableUntil != null && !until) return reject('invalid_pickup_end', 'Pickup end time is invalid.');
  if (until && until <= current) return reject('pickup_window_expired', 'Pickup window has expired.');
  if (until && until <= from) return reject('invalid_pickup_window', 'Pickup end must be after pickup start.');
  if (!isValidCoordinate(listing.restaurantLocation) || !isValidCoordinate(ngo.location)) return reject('invalid_coordinates', 'Donation and NGO locations must be valid.');
  const distanceKm = haversineKm(listing.restaurantLocation, ngo.location);
  if (distanceKm === null) return reject('invalid_coordinates', 'Donation and NGO locations must be valid.');
  if (distanceKm > LIMITS.distanceKmToMax) return reject('distance_exceeded', 'Donation is outside the 50 km eligibility radius.');
  const demand = getCompatibleDemand(listing, ngo, requirements);
  if (!demand.matches.length || !finitePositive(demand.outstandingDemand)) return reject('no_compatible_demand', 'No active compatible requirement has outstanding demand.');
  return { eligible: true, reason: null, message: null, distanceKm, ...demand };
};

const scoreDonationNgoPair = ({ listing, ngo, requirements = [], now = new Date() }) => {
  const eligibility = validateDonationNgoPair({ listing, ngo, requirements, now });
  if (!eligibility.eligible) return { ...eligibility, factors: null, score: null };
  const current = toDate(now);
  const createdAt = toDate(listing.createdAt);
  const pickupFrom = toDate(listing.pickupAvailableFrom);
  const waitingMinutes = Math.max(0, (current - createdAt) / 60000);
  const waitingTimeScore = calculateWaitingTimeScore(createdAt, current);
  const demandMatchScore = 100;
  const distanceScore = clamp(100 * (1 - eligibility.distanceKm / LIMITS.distanceKmToMax));
  const quantityScore = calculateQuantitySuitability(listing.quantity, eligibility.outstandingDemand);
  const pickupAvailabilityScore = calculatePickupReadinessScore(pickupFrom, current);
  const rawFactors = { waitingTimeScore, demandMatchScore, distanceScore, quantityScore, pickupAvailabilityScore };
  const factors = {
    waitingTimeScore: Number(waitingTimeScore.toFixed(2)),
    demandMatchScore,
    distanceScore: Number(distanceScore.toFixed(2)),
    quantityScore: Number(quantityScore.toFixed(2)),
    pickupAvailabilityScore: Number(pickupAvailabilityScore.toFixed(2)),
    waitingMinutes: Math.round(waitingMinutes),
    distanceKm: Number(eligibility.distanceKm.toFixed(2)),
    matchingRequirementCount: eligibility.matches.length,
    outstandingDemand: Number(eligibility.outstandingDemand.toFixed(2)),
  };
  const score = Number((rawFactors.waitingTimeScore * WEIGHTS.waitingTime + rawFactors.demandMatchScore * WEIGHTS.demandMatch + rawFactors.distanceScore * WEIGHTS.distance + rawFactors.quantityScore * WEIGHTS.quantity + rawFactors.pickupAvailabilityScore * WEIGHTS.pickupAvailability).toFixed(2));
  return { eligible: true, reason: null, message: null, factors, rawFactors, score };
};

const calculateRedistributionPriority = ({ listing, requirements = [], recipients = [], now = new Date() }) => {
  const pairs = recipients.filter((recipient) => recipient?.role === 'ngo').map((ngo) => ({ ngo, ...scoreDonationNgoPair({ listing, ngo, requirements, now }) })).filter((pair) => pair.eligible);
  pairs.sort((a, b) => b.score - a.score || idOf(a.ngo).localeCompare(idOf(b.ngo)));
  if (pairs.length) {
    const winner = pairs[0];
    return {
      priorityScore: winner.score,
      urgencyLevel: urgencyFor(winner.score),
      priorityFactors: { ...winner.factors, nearestDistanceKm: winner.factors.distanceKm, eligiblePairCount: pairs.length, hasEligibleNgo: true },
    };
  }
  // Preserve the legacy generic-recipient ranking for animal/industry listings.
  if (listing?.intendedRecipientType !== 'human' && Array.isArray(recipients) && recipients.length) {
    const validCreated = toDate(listing?.createdAt);
    const validFrom = toDate(listing?.pickupAvailableFrom);
    const distances = recipients.map((recipient) => haversineKm(listing?.restaurantLocation, recipient.location)).filter((distance) => distance !== null && distance <= LIMITS.distanceKmToMax);
    const quantity = Number(listing?.quantity);
    if (listing?.status === 'available' && validCreated && validCreated <= toDate(now) && validFrom && finitePositive(quantity) && distances.length) {
      const waitingTimeScore = clamp(((toDate(now) - validCreated) / 60000 / 1440) * 100);
      const distanceKm = Math.min(...distances);
      const distanceScore = clamp(100 * (1 - distanceKm / 50));
      const pickupAvailabilityScore = validFrom <= toDate(now) ? 100 : clamp(100 * (1 - (validFrom - toDate(now)) / 86400000));
      const quantityScore = clamp(quantity);
      const score = Number((waitingTimeScore * .35 + distanceScore * .2 + quantityScore * .1 + pickupAvailabilityScore * .05).toFixed(2));
      return { priorityScore: score, urgencyLevel: urgencyFor(score), priorityFactors: { waitingTimeScore, demandMatchScore: 0, distanceScore, quantityScore, pickupAvailabilityScore, waitingMinutes: Math.round((toDate(now) - validCreated) / 60000), nearestDistanceKm: Number(distanceKm.toFixed(2)), matchingRequirementCount: 0, eligiblePairCount: distances.length, hasEligibleNgo: false } };
    }
  }
  return { priorityScore: 0, urgencyLevel: 'NORMAL', priorityFactors: { waitingTimeScore: 0, demandMatchScore: 0, distanceScore: 0, quantityScore: 0, pickupAvailabilityScore: 0, waitingMinutes: 0, nearestDistanceKm: null, matchingRequirementCount: 0, eligiblePairCount: 0, hasEligibleNgo: false } };
};

const calculatePersonalizedScore = ({ listing, recipient, requirements = [], preferences = DEFAULT_PREFERENCES, now = new Date() }) => {
  const normalized = normalizePreferences(preferences);
  if (recipient?.role !== 'ngo') {
    const intendedRole = { animal: 'animal_husbandry', industry: 'industry' }[listing?.intendedRecipientType];
    const current = toDate(now);
    const createdAt = toDate(listing?.createdAt);
    const pickupFrom = toDate(listing?.pickupAvailableFrom);
    const distanceKm = haversineKm(listing?.restaurantLocation, recipient?.location);
    const pickupUntil = listing?.pickupAvailableUntil == null ? null : toDate(listing.pickupAvailableUntil);
    const eligible = listing?.status === 'available' && recipient?.role === intendedRole && createdAt && current && createdAt <= current && current - createdAt < 86400000 && pickupFrom && (!listing.pickupAvailableUntil || pickupUntil) && (!pickupUntil || pickupUntil > current) && finitePositive(listing.quantity) && distanceKm !== null && distanceKm <= 50;
    if (!eligible) return { eligible: false, eligibility: { reason: 'ineligible_listing', message: 'Donation is not eligible for this recipient.' }, personalScore: null, personalFactors: null, appliedWeights: normalized };
    const waitingTimeScore = calculateWaitingTimeScore(createdAt, current);
    const demandMatchScore = Number(listing?.priorityFactors?.demandMatchScore) || 0;
    const distanceScore = clamp(100 * (1 - distanceKm / 50));
    const quantityScore = clamp(Number(listing.quantity));
    const pickupAvailabilityScore = calculatePickupReadinessScore(pickupFrom, current);
    const factors = { waitingTimeScore, demandMatchScore, distanceScore, quantityScore, pickupAvailabilityScore, distanceKm: Number(distanceKm.toFixed(2)), waitingMinutes: Math.round((current - createdAt) / 60000), matchingRequirementCount: 0 };
    const keys = { waitingTime: 'waitingTimeScore', demandMatch: 'demandMatchScore', distance: 'distanceScore', quantity: 'quantityScore', pickupAvailability: 'pickupAvailabilityScore' };
    const personalScore = Number((PREFERENCE_KEYS.reduce((sum, key) => sum + normalized[key] / 100 * factors[keys[key]], 0)).toFixed(2));
    return { eligible: true, eligibility: null, personalScore, personalFactors: factors, appliedWeights: normalized };
  }
  const pair = scoreDonationNgoPair({ listing, ngo: recipient, requirements, now });
  if (!pair.eligible) return { eligible: false, eligibility: { reason: pair.reason, message: pair.message }, personalScore: null, personalFactors: null, appliedWeights: normalized };
  const f = pair.factors;
  const raw = pair.rawFactors;
  const personalScore = Number((PREFERENCE_KEYS.reduce((sum, key) => sum + (normalized[key] / 100) * raw[{ waitingTime: 'waitingTimeScore', demandMatch: 'demandMatchScore', distance: 'distanceScore', quantity: 'quantityScore', pickupAvailability: 'pickupAvailabilityScore' }[key]], 0)).toFixed(2));
  return { eligible: true, eligibility: null, personalScore, personalFactors: { ...f }, appliedWeights: normalized };
};

const compareByScoreAndId = (scoreKey) => (a, b) => {
  const av = Number.isFinite(a[scoreKey]) ? a[scoreKey] : -Infinity;
  const bv = Number.isFinite(b[scoreKey]) ? b[scoreKey] : -Infinity;
  const scoreOrder = bv - av;
  if (scoreOrder) return scoreOrder;
  const at = toDate(a.createdAt)?.getTime() ?? Infinity;
  const bt = toDate(b.createdAt)?.getTime() ?? Infinity;
  return at - bt || idOf(a._id).localeCompare(idOf(b._id));
};

module.exports = {
  WEIGHTS, DEFAULT_PREFERENCES, LIMITS, PREFERENCE_KEYS, isValidCoordinate, haversineKm,
  normalizeFoodItem, requirementMatchesFoodItem, urgencyFor, toDate, getCompatibleDemand,
  calculateWaitingTimeScore, calculateQuantitySuitability, calculatePickupReadinessScore,
  validateDonationNgoPair, scoreDonationNgoPair, calculateRedistributionPriority,
  normalizePreferences, validateAndNormalizePreferences, calculatePersonalizedScore, compareByScoreAndId,
};
