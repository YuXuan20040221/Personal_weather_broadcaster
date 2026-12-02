let cachePromise;

async function loadCache() {
  if (!cachePromise) {
    cachePromise = fetch('./data/environment.json', { cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error(`資料快取讀取失敗：${response.status}`);
      return response.json();
    }).catch(() => ({ meta: { unavailable: true }, weather: {}, airQuality: { stations: [] }, forecasts: [] }));
  }
  return cachePromise;
}

export async function getStatus() {
  const cache = await loadCache();
  return cache.meta || { unavailable: true };
}

export async function getSnapshot(segment) {
  const cache = await loadCache();
  const cityKey = segment.city;
  const cityWeather = cache.weather?.[cityKey] || cache.weather?.[cityKey.replace('臺','台')];
  const qualityFlags = [];
  if (!cityWeather) qualityFlags.push('missing', 'unavailable');

  const now = new Date();
  const start = new Date(segment.startTime);
  const active = start <= now && now <= new Date(segment.endTime);
  const stations = cache.airQuality?.stations || [];
  let airQuality = null;
  let sourceType = 'unavailable';
  let sourceName = '環境部官方資料';

  if (active && stations.length) {
    airQuality = nearestStation(stations, segment.latitude, segment.longitude);
    sourceType = 'observation';
  } else {
    const forecast = (cache.forecasts || []).find(item => item.airQualityArea === segment.airQualityArea);
    if (forecast) { airQuality = { aqi: forecast.aqi, majorPollutant: forecast.majorPollutant }; sourceType = 'forecast'; }
  }
  if (!airQuality) qualityFlags.push('unavailable');

  const weather = cityWeather ? findWeatherPeriod(cityWeather, new Date(segment.startTime), new Date(segment.endTime)) : {};
  if (!weather.temperature && !weather.precipitationProbability && !weather.uvIndex) qualityFlags.push('missing');

  return {
    segmentId: segment.segmentId,
    sourceType,
    sourceName,
    spatialReference: cityWeather?.spatialReference || 'township',
    observedOrForecastTime: weather.startTime || segment.startTime,
    publishedAt: cityWeather?.publishedAt || cache.meta?.updatedAt || null,
    fetchedAt: cache.meta?.updatedAt || null,
    weather,
    airQuality,
    qualityFlags: [...new Set(qualityFlags)]
  };
}

function findWeatherPeriod(cityWeather, start, end) {
  const periods = cityWeather.periods || [];
  const matching = periods.find(period => {
    const periodStart = new Date(period.startTime);
    const periodEnd = new Date(period.endTime);
    return periodStart <= end && periodEnd >= start;
  }) || periods[0];
  return matching || {};
}

function nearestStation(stations, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return stations[0] || null;
  return stations.map(station => ({
    station,
    distance: haversine(lat, lon, Number(station.latitude), Number(station.longitude))
  })).filter(item => Number.isFinite(item.distance)).sort((a,b) => a.distance-b.distance)[0]?.station || stations[0] || null;
}

function haversine(lat1, lon1, lat2, lon2) {
  const toRad = value => value * Math.PI / 180;
  const dLat = toRad(lat2-lat1), dLon = toRad(lon2-lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}
