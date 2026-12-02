import fs from 'node:fs/promises';

const CWA_KEY = process.env.CWA_API_KEY;
const MOENV_KEY = process.env.MOENV_API_KEY;
const CWA_BASE = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore';
const MOENV_BASE = 'https://data.moenv.gov.tw/api/v2';

async function fetchJson(url, label) {
  const response = await fetch(url, { headers: { 'Accept': 'application/json', 'User-Agent': 'Personal-Weather-Broadcaster/1.0' } });
  if (!response.ok) throw new Error(`${label} HTTP ${response.status}`);
  return response.json();
}

async function fetchCwaWeather() {
  if (!CWA_KEY) throw new Error('未設定 CWA_API_KEY');
  const url = `${CWA_BASE}/F-C0032-001?Authorization=${encodeURIComponent(CWA_KEY)}&format=JSON`;
  const json = await fetchJson(url, 'CWA 一般天氣預報');
  const locations = json?.records?.location || json?.records?.Locations?.[0]?.Location || [];
  const weather = {};
  for (const location of locations) {
    const city = (location.locationName || location.LocationName || '').replace('台','臺');
    if (!city) continue;
    const elements = location.weatherElement || location.WeatherElement || [];
    const findElement = name => elements.find(element => (element.elementName || element.ElementName) === name);
    const wx = findElement('Wx');
    const pop = findElement('PoP');
    const minT = findElement('MinT');
    const maxT = findElement('MaxT');
    const ci = findElement('CI');
    const values = wx?.time || wx?.Time || [];
    const popValues = pop?.time || pop?.Time || [];
    const minValues = minT?.time || minT?.Time || [];
    const maxValues = maxT?.time || maxT?.Time || [];
    const ciValues = ci?.time || ci?.Time || [];
    const periods = values.map((period,index) => ({
      startTime: period.startTime || period.StartTime,
      endTime: period.endTime || period.EndTime,
      temperature: parseNumber((maxValues[index]?.elementValue || maxValues[index]?.ElementValue)?.[0]?.value || maxValues[index]?.ElementValue?.[0]?.MaxTemperature || maxValues[index]?.parameter?.[0]?.parameterValue),
      precipitationProbability: parseNumber((popValues[index]?.elementValue || popValues[index]?.ElementValue)?.[0]?.value || popValues[index]?.elementValue?.[0]?.value),
      uvIndex: null,
      weatherDescription: (period.elementValue || period.ElementValue)?.[0]?.value || (period.parameter?.[0]?.parameterName) || null,
      humidity: null,
      comfort: (ciValues[index]?.elementValue || ciValues[index]?.ElementValue)?.[0]?.value || null
    }));
    weather[city] = {
      spatialReference: 'township',
      publishedAt: json.records?.datasetDescription ? json.records?.datasetDescription : null,
      periods
    };
  }
  return weather;
}

async function fetchAirQuality() {
  if (!MOENV_KEY) throw new Error('未設定 MOENV_API_KEY');
  const realtimeUrl = `${MOENV_BASE}/aqx_p_432?format=JSON&limit=1000&api_key=${encodeURIComponent(MOENV_KEY)}&sort=publishtime desc`;
  const realtime = await fetchJson(realtimeUrl, '環境部即時空品');
  const records = realtime.records || realtime.data || [];
  const stations = records.map(record => ({
    stationName: record.sitename || record.SiteName || record.station,
    county: record.county || record.County,
    township: record.township || record.Township || '',
    latitude: parseNumber(record.latitude || record.Latitude),
    longitude: parseNumber(record.longitude || record.Longitude),
    aqi: parseNumber(record.aqi),
    majorPollutant: record['pollutant'] || record.pollutant || record.major_pollutant || record.Pollutant || null,
    publishedAt: record.publishtime || record.PublishTime || record.datacreationdate || null
  })).filter(record => Number.isFinite(record.aqi));

  let forecasts = [];
  try {
    const forecastUrl = `${MOENV_BASE}/aqf_p_01?format=JSON&limit=1000&api_key=${encodeURIComponent(MOENV_KEY)}&sort=forecast_date desc`;
    const forecastJson = await fetchJson(forecastUrl, '環境部隔日空品預報');
    forecasts = (forecastJson.records || forecastJson.data || []).map(record => ({
      airQualityArea: normalizeArea(record.area || record.area_name || record.Area || record.forecast_area),
      forecastDate: record.forecast_date || record.date || record.ForecastDate,
      publishedAt: record.publishtime || record.publish_time || record.PublishTime || null,
      aqi: parseNumber(record.aqi),
      majorPollutant: record.major_pollutant || record.pollutant || record.MajorPollutant || null,
      description: record.forecast || record.description || record.ForecastContent || null
    })).filter(record => record.airQualityArea);
  } catch (error) {
    console.warn(`空品預報取得失敗，保留即時資料：${error.message}`);
  }
  return { stations, forecasts };
}

async function fetchCwaObservationDetails() {
  if (!CWA_KEY) return { observations: [], uv: [] };
  let observations = [];
  let uv = [];
  try {
    const observationJson = await fetchJson(`${CWA_BASE}/O-A0003-001?Authorization=${encodeURIComponent(CWA_KEY)}&format=JSON`, 'CWA 自動氣象站觀測');
    observations = observationJson?.records?.location || observationJson?.records?.Station || [];
  } catch (error) {
    console.warn(`氣象觀測資料取得失敗：${error.message}`);
  }
  try {
    const uvJson = await fetchJson(`${CWA_BASE}/O-A0005-001?Authorization=${encodeURIComponent(CWA_KEY)}&format=JSON`, 'CWA 紫外線觀測');
    uv = uvJson?.records?.location || uvJson?.records?.Locations?.[0]?.Location || [];
  } catch (error) {
    console.warn(`紫外線觀測資料取得失敗：${error.message}`);
  }
  return { observations, uv };
}

function normalizeArea(value) {
  if (!value) return null;
  if (/北/.test(value)) return '北部空品區';
  if (/竹苗/.test(value)) return '竹苗空品區';
  if (/中/.test(value)) return '中部空品區';
  if (/雲嘉南/.test(value)) return '雲嘉南空品區';
  if (/高屏/.test(value)) return '高屏空品區';
  return '未判定';
}

function parseNumber(value) {
  if (value === null || value === undefined || value === '' || value === '-') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

const cityCoordinates = {
  '臺北市':[25.0330,121.5654],'新北市':[25.0120,121.4657],'桃園市':[24.9937,121.3010],
  '臺中市':[24.1477,120.6736],'臺南市':[22.9999,120.2270],'高雄市':[22.6273,120.3014],
  '基隆市':[25.1276,121.7392],'新竹市':[24.8017,120.9718],'新竹縣':[24.8394,121.0040],
  '苗栗縣':[24.5602,120.8214],'彰化縣':[24.0518,120.5161],'南投縣':[23.9609,120.9719],
  '雲林縣':[23.7092,120.5410],'嘉義市':[23.4801,120.4491],'嘉義縣':[23.4518,120.2558],
  '屏東縣':[22.5519,120.5487],'宜蘭縣':[24.7570,121.7530],'花蓮縣':[23.9872,121.6015],
  '臺東縣':[22.7583,121.1444],'澎湖縣':[23.5650,119.5660],'金門縣':[24.4491,118.3768],'連江縣':[26.1600,119.9490]
};

try {
  const weather = await fetchCwaWeather();
  const air = await fetchAirQuality();
  const observations = await fetchCwaObservationDetails();
  for (const [city, cityData] of Object.entries(weather)) {
    const coordinate = cityCoordinates[city];
    const station = nearestObservation(observations.observations, coordinate);
    const uvStation = nearestObservation(observations.uv, coordinate);
    for (const period of cityData.periods || []) {
      if (station) {
        period.humidity = elementValue(station,['HUMD','RH','濕度']);
        period.windSpeed = elementValue(station,['WDSD','WD','風速']);
        period.rainfall = elementValue(station,['H_24R','RAIN','24R','Rainfall','降雨量']);
      }
      if (uvStation) period.uvIndex = elementValue(uvStation,['UVI','UV','紫外線指數']);
    }
  }
  const output = {
    meta: { updatedAt: new Date().toISOString(), unavailable: false, cwaDataset: 'F-C0032-001', moenvRealtime: 'aqx_p_432', moenvForecast: 'aqf_p_01' },
    weather,
    airQuality: { stations: air.stations },
    forecasts: air.forecasts
  };
  await fs.mkdir('data', { recursive: true });
  await fs.writeFile('data/environment.json', JSON.stringify(output, null, 2));
  console.log(`已更新快取：${Object.keys(weather).length} 個縣市、${air.stations.length} 個空品測站、${air.forecasts.length} 筆空品預報`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
