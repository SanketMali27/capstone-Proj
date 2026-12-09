const ENDPOINT = 'https://photon.komoot.io/api/';
const CACHE_LIMIT = 500;
const addressCache = new Map();

let requestQueue = Promise.resolve();
let lastRequestAt = 0;

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const geocodeAddress = (address) => {
  const query = String(address || '').trim();
  if (!query) {
    return Promise.reject(new Error('Please enter an address.'));
  }

  const cacheKey = query.toLowerCase().replace(/\s+/g, ' ');
  if (addressCache.has(cacheKey)) {
    return Promise.resolve(addressCache.get(cacheKey));
  }

  const request = requestQueue.then(async () => {
    const waitMs = Math.max(0, 1000 - (Date.now() - lastRequestAt));
    if (waitMs > 0) await delay(waitMs);
    lastRequestAt = Date.now();

    const url = new URL(ENDPOINT);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '1');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/geo+json, application/json',
          'User-Agent': 'FoodBridge/1.0'
        },
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error('Address lookup is temporarily unavailable. Please try again.');
      }

      const result = await response.json();
      const coordinates = result?.features?.[0]?.geometry?.coordinates;
      if (
        !Array.isArray(coordinates) ||
        coordinates.length !== 2 ||
        !coordinates.every(Number.isFinite) ||
        coordinates[0] < -180 || coordinates[0] > 180 ||
        coordinates[1] < -90 || coordinates[1] > 90 ||
        (coordinates[0] === 0 && coordinates[1] === 0)
      ) {
        throw new Error('Address could not be found. Include the city, region, and country, then try again.');
      }

      const location = { type: 'Point', coordinates };
      if (addressCache.size >= CACHE_LIMIT) {
        addressCache.delete(addressCache.keys().next().value);
      }
      addressCache.set(cacheKey, location);
      return location;
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new Error('Address lookup timed out. Please try again.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  });

  requestQueue = request.catch(() => undefined);
  return request;
};

module.exports = geocodeAddress;
