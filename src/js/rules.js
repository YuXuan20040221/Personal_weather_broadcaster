export const RULE_VERSION = 'initial-rules-v1';

export const thresholds = {
  rain: { low: 30, medium: 50, high: 70 },
  uv: { moderate: 3, high: 6, veryHigh: 8 },
  aqi: { sensitive: 51, unhealthyForSensitive: 101, unhealthy: 151 },
  temperature: { cool: 18, warm: 30, hot: 33 },
  humidity: { humid: 80 }
};

export function decideSegment(segment, snapshot, profile) {
  const alerts = [];
  const weather = snapshot?.weather || {};
  const air = snapshot?.airQuality || {};
  const quality = snapshot?.qualityFlags || [];

  if (Number.isFinite(weather.precipitationProbability)) {
    const probability = weather.precipitationProbability;
    const tolerance = profile.rainTolerance || 'medium';
    const rainThreshold = thresholds.rain[tolerance];
    const exposureFactor = segment.outdoorExposureLevel === 'high' ? 10 : segment.outdoorExposureLevel === 'medium' ? 0 : -10;
    if (probability >= rainThreshold - exposureFactor) {
      alerts.push({
        category: 'rain', priority: 'comfort', title: '降雨準備',
        action: '預報時段內降雨機率較高，建議攜帶雨具並留意天候更新。',
        evidence: { precipitationProbability: probability, ruleId: 'RAIN-001', profileFactor: tolerance, threshold: rainThreshold },
        limitations: quality.length ? quality : []
      });
    }
  }

  if (Number.isFinite(weather.uvIndex) && weather.uvIndex >= thresholds.uv.moderate) {
    const shouldAlert = weather.uvIndex >= thresholds.uv.high || segment.outdoorExposureLevel !== 'low' || profile.sunProtectionPriority !== 'low';
    if (shouldAlert) {
      alerts.push({
        category: 'sun', priority: weather.uvIndex >= thresholds.uv.veryHigh ? 'health' : 'comfort', title: '紫外線防護',
        action: '建議塗抹防曬用品、戴帽或帽沿、尋找遮蔭，並依時段降低直接曝曬。',
        evidence: { uvIndex: weather.uvIndex, ruleId: 'UV-001', profileFactor: profile.sunProtectionPriority, threshold: thresholds.uv.moderate },
        limitations: quality.length ? quality : []
      });
    }
  }

  if (Number.isFinite(air.aqi) && !quality.includes('missing') && !quality.includes('unavailable')) {
    const sensitivity = profile.airQualityAlertSensitivity || 'medium';
    let priority = 'comfort';
    let action = '空品普通；可留意主要污染物與更新資訊。';
    if (air.aqi >= thresholds.aqi.unhealthy) { priority = 'health'; action = 'AQI 已達不健康等級，建議減少戶外活動並配合官方族群指引。'; }
    else if (air.aqi >= thresholds.aqi.unhealthyForSensitive) { priority = 'health'; action = '易感族群應減少戶外活動；建議依症狀、活動情境及官方指引採取防護。'; }
    else if (air.aqi >= thresholds.aqi.sensitive && sensitivity !== 'low') { priority = 'health'; action = '若屬易感族群，可考慮降低長時間戶外曝露並留意主要污染物。'; }
    alerts.push({
      category: 'air', priority, title: '空氣品質提醒', action,
      evidence: { aqI: air.aqi, majorPollutant: air.majorPollutant || '未提供', ruleId: 'AQI-001', profileFactor: sensitivity },
      limitations: quality.length ? quality : []
    });
  }

  if (Number.isFinite(weather.temperature)) {
    const temp = weather.temperature;
    const humidity = weather.humidity;
    let action = null;
    let priority = 'comfort';
    if (temp >= thresholds.temperature.hot && profile.thermalPreference === 'hot-sensitive') {
      action = '高溫且偏熱傾向，建議多補充水分、選擇較涼場所並減少持續曝曬。';
    } else if (temp >= thresholds.temperature.warm && (profile.thermalPreference === 'hot-sensitive' || segment.outdoorExposureLevel === 'high')) {
      action = '氣溫偏高，建議多補充水分並留意悶熱與日照。';
    } else if (temp <= thresholds.temperature.cool && profile.thermalPreference === 'cold-sensitive') {
      action = '偏冷且怕冷傾向，建議攜帶薄外套並留意風寒變化。';
    }
    if (action) {
      alerts.push({
        category: 'thermal', priority, title: '冷熱舒適', action,
        evidence: { temperature: temp, humidity: Number.isFinite(humidity) ? humidity : null, ruleId: 'THERMAL-001', profileFactor: profile.thermalPreference },
        limitations: quality.length ? quality : []
      });
    }
  }

  if (quality.length) {
    alerts.push({
      category: 'quality', priority: 'info', title: '資料限制',
      action: '受資料品質旗標影響，對應面向僅能提供有限判斷；請參考官方最新資訊。',
      evidence: { ruleId: 'QUALITY-001', qualityFlags: quality }, limitations: quality
    });
  }

  return { segmentId: segment.segmentId, alerts, ruleVersion: RULE_VERSION };
}

export function priorityRank(priority) { return priority === 'health' ? 0 : priority === 'comfort' ? 1 : 2; }
