import test from 'node:test';
import assert from 'node:assert/strict';
import { decideSegment, thresholds } from '../src/js/rules.js';

const segment = {
  segmentId: 's1', placeName: '臺中市南區', startTime: '2026-12-02T09:00:00+08:00',
  endTime: '2026-12-02T11:00:00+08:00', outdoorExposureLevel: 'high'
};
const profile = { rainTolerance:'medium', sunProtectionPriority:'high', airQualityAlertSensitivity:'high', thermalPreference:'hot-sensitive' };

test('降雨機率超過門檻時產生提醒', () => {
  const decision = decideSegment(segment, { weather:{ precipitationProbability:55 }, qualityFlags:[] }, profile);
  assert.ok(decision.alerts.some(alert => alert.category === 'rain'));
});

test('健康層級優先於舒適提醒', () => {
  const decision = decideSegment(segment, { weather:{ temperature:34, uvIndex:9, precipitationProbability:20 }, airQuality:{ aqi:165, majorPollutant:'PM2.5' }, qualityFlags:[] }, profile);
  assert.ok(decision.alerts.some(alert => alert.priority === 'health'));
  assert.ok(decision.alerts.every(alert => thresholds.uv.veryHigh >= 8));
});

test('資料缺漏時不產生空品風險判定', () => {
  const decision = decideSegment(segment, { weather:{}, airQuality:null, qualityFlags:['missing','unavailable'] }, profile);
  assert.equal(decision.alerts.some(alert => alert.category === 'air'), false);
});
