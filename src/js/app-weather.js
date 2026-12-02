import { read, write } from './storage.js';
import { cities, districts, reverseGeocode } from './locations.js';
import { getStatus, getSnapshot } from './dataService.js';
import { decideSegment } from './rules.js';

const defaultProfile = {
  rainTolerance:'medium', sunProtectionPriority:'medium',
  airQualityAlertSensitivity:'medium', thermalPreference:'neutral'
};
const cityCoordinates = {
  '臺北市':[25.0330,121.5654],'新北市':[25.0120,121.4657],'桃園市':[24.9937,121.3010],
  '臺中市':[24.1477,120.6736],'臺南市':[22.9999,120.2270],'高雄市':[22.6273,120.3014],
  '基隆市':[25.1276,121.7392],'新竹市':[24.8017,120.9718],'新竹縣':[24.8394,121.0040],
  '苗栗縣':[24.5602,120.8214],'彰化縣':[24.0518,120.5161],'南投縣':[23.9609,120.9719],
  '雲林縣':[23.7092,120.5410],'嘉義市':[23.4801,120.4491],'嘉義縣':[23.4518,120.2558],
  '屏東縣':[22.5519,120.5487],'宜蘭縣':[24.7570,121.7530],'花蓮縣':[23.9872,121.6015],
  '臺東縣':[22.7583,121.1444],'澎湖縣':[23.5650,119.5660],'金門縣':[24.4491,118.3768],'連江縣':[26.1600,119.9490]
};

let profile = { ...defaultProfile, ...read('profile', {}) };
let location = read('location', null);
let itineraries = read('itineraries', []);
const $ = selector => document.querySelector(selector);

function init() {
  bindNavigation();
  bindManualLocation();
  bindProfile();
  bindFeedback();
  renderProfile();
  renderHistory();
  $('#use-location').addEventListener('click', requestLocation);
  $('#toggle-manual').addEventListener('click', () => {
    $('#manual-location').hidden = false;
  });
  loadStatus();

  if (location?.city) {
    showSavedLocation(location);
    analyzeLocation(location);
  } else {
    $('#location-title').textContent = '選擇你的所在地';
  }
}

function bindNavigation() {
  document.querySelectorAll('.nav-button').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('.nav-button').forEach(item => item.classList.remove('active'));
    document.querySelectorAll('.view').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    $(`#${button.dataset.view}-view`).classList.add('active');
  }));
}

function bindManualLocation() {
  $('#city-select').innerHTML = cities.map(city => `<option value="${escapeHtml(city)}">${escapeHtml(city)}</option>`).join('');
  $('#city-select').value = location?.city || '臺北市';
  renderDistricts();
  $('#city-select').addEventListener('change', renderDistricts);
  $('#manual-location').addEventListener('submit', event => {
    event.preventDefault();
    const city = $('#city-select').value;
    const district = $('#district-select').value;
    saveLocation({ city, district, source:'manual', latitude:null, longitude:null });
  });
}

function renderDistricts() {
  const city = $('#city-select').value;
  const options = districts[city] || ['市中心'];
  $('#district-select').innerHTML = options.map(district => `<option value="${escapeHtml(district)}">${escapeHtml(district)}</option>`).join('');
  if (location?.city === city && options.includes(location.district)) $('#district-select').value = location.district;
}

async function requestLocation() {
  if (!navigator.geolocation) return useLocationFallback('此瀏覽器不支援定位');
  $('#location-title').textContent = '正在取得定位…';
  navigator.geolocation.getCurrentPosition(async position => {
    const { latitude, longitude } = position.coords;
    try {
      const result = await reverseGeocode(latitude, longitude);
      if (!result?.city) throw new Error('無法辨識縣市');
      const city = normalizeTaiwanName(result.city);
      const district = result.district || '';
      saveLocation({ city, district, source:'geolocation', latitude, longitude });
      toast('已取得目前所在地定位');
    } catch (error) {
      useLocationFallback(error.message);
    }
  }, error => {
    const messages = { 1:'你已拒絕定位權限', 2:'目前無法取得定位', 3:'定位逾時' };
    useLocationFallback(messages[error.code] || '無法取得定位');
  }, { enableHighAccuracy:false, timeout:10000, maximumAge:600000 });
}

function useLocationFallback(message) {
  $('#location-title').textContent = '請手動選擇所在地';
  $('#location-subtitle').textContent = `${message}，可直接選擇縣市與鄉鎮市區。`;
  $('#manual-location').hidden = false;
}

function normalizeTaiwanName(name) {
  return String(name).replace(/台/g,'臺');
}

function saveLocation(value) {
  location = value;
  write('location', location);
  showSavedLocation(location);
  analyzeLocation(location);
}

function showSavedLocation(value) {
  $('#location-title').textContent = value.district ? `${value.city} ${value.district}` : value.city;
  $('#location-subtitle').textContent = value.source === 'geolocation' ? '依瀏覽器定位取得；不持續追蹤移動位置。' : '依手動選擇取得；更新頁面時會沿用此所在地。';
}

async function loadStatus() {
  const status = await getStatus();
  $('#data-status').textContent = status.unavailable
    ? '官方資料快取尚未更新'
    : `資料快取更新：${formatDateTime(status.updatedAt)} · 每 3 小時更新`;
}

async function analyzeLocation(selectedLocation) {
  $('#weather-content').hidden = true;
  $('#data-status').textContent = '正在從暫存資料分析目前所在地…';

  const now = new Date();
  const end = new Date(now.getTime()+2*60*60*1000);
  const coordinates = cityCoordinates[selectedLocation.city] || [null,null];
  const segment = {
    segmentId:`now-${Date.now()}`,
    itineraryId:`now-${Date.now()}`,
    placeName:`${selectedLocation.city}${selectedLocation.district ? ' '+selectedLocation.district : ''}`,
    city:selectedLocation.city,
    district:selectedLocation.district,
    township:selectedLocation.district,
    airQualityArea:inferAirQualityArea(selectedLocation.city),
    latitude:selectedLocation.latitude ?? coordinates[0],
    longitude:selectedLocation.longitude ?? coordinates[1],
    startTime:now.toISOString(),
    endTime:end.toISOString(),
    outdoorExposureLevel:'medium',
    activityType:'daily'
  };

  const snapshot = await getSnapshot(segment);
  snapshot.weather = snapshot.weather || {};
  snapshot.airQuality = snapshot.airQuality || {};
  const decision = decideSegment(segment, snapshot, profile);
  renderWeather(segment, snapshot, decision);
  saveCurrentHistory(segment, snapshot, decision);
}

function renderWeather(segment, snapshot, decision) {
  const weather = snapshot.weather || {};
  const air = snapshot.airQuality || {};
  $('#weather-content').hidden = false;
  $('#temperature').textContent = formatNumber(weather.temperature, '°C');
  $('#weather-description').textContent = weather.weatherDescription || '天氣狀況摘要暫無資料';

  const tags = decision.alerts.filter(alert => alert.priority !== 'info');
  $('#priority-tags').innerHTML = tags.slice(0,4).map(alert => `<span class="priority-tag ${alert.priority}">${escapeHtml(alert.title)}</span>`).join('') || '<span class="priority-tag info">暫無特別提醒</span>';
  $('#short-advice').textContent = makeShortAdvice(decision.alerts, weather, air);

  $('#rain-detail').textContent = Number.isFinite(weather.precipitationProbability) ? `${weather.precipitationProbability}%` : '暫無資料';
  $('#rain-time').textContent = weather.startTime ? `${formatDateTime(weather.startTime)} 起` : '官方預報時段';
  $('#aqi-detail').textContent = Number.isFinite(air.aqi) ? String(air.aqi) : '暫無資料';
  $('#aqi-detail-extra').textContent = air.majorPollutant ? `主要污染物：${air.majorPollutant}` : (snapshot.sourceType === 'forecast' ? '空品區預報' : '即時或預報資料');
  $('#uv-detail').textContent = Number.isFinite(weather.uvIndex) ? String(weather.uvIndex) : '暫無資料';
  $('#humidity-detail').textContent = Number.isFinite(weather.humidity) ? `${weather.humidity}%` : '暫無資料';
  $('#wind-detail').textContent = weather.windSpeed != null ? `${weather.windSpeed} m/s` : '暫無資料';
  $('#rainfall-detail').textContent = weather.rainfall != null ? `${weather.rainfall} mm` : '暫無資料';

  $('#alert-list').innerHTML = decision.alerts.map(alert => `<article class="alert-card ${alert.priority}"><h3>${escapeHtml(alert.title)}</h3><p>${escapeHtml(alert.action)}</p><small>${escapeHtml(`規則 ${alert.evidence?.ruleId || '無'} · ${alert.limitations?.length ? '資料限制：'+alert.limitations.join('、') : '資料品質未標記限制'}`)}</small></article>`).join('');

  const sourceText = snapshot.sourceType === 'observation'
    ? '空品採用附近環境部即時測站。'
    : snapshot.sourceType === 'forecast'
      ? '空品採用環境部官方隔日空品區預報，不表示特定鄉鎮的逐時數值。'
      : '目前快取中沒有可用空品資料，不會推測或補值。';
  $('#source-limits').textContent = `${sourceText} 天氣資料來源：中央氣象署；規則版本：${decision.ruleVersion}。資料更新：${snapshot.fetchedAt ? formatDateTime(snapshot.fetchedAt) : '未知'}。`;
}

function makeShortAdvice(alerts, weather, air) {
  const rain = alerts.find(alert => alert.category === 'rain');
  const sun = alerts.find(alert => alert.category === 'sun');
  const airAlert = alerts.find(alert => alert.category === 'air');
  const thermal = alerts.find(alert => alert.category === 'thermal');
  const parts=[];
  if (rain) parts.push('帶雨具或雨衣');
  if (sun) parts.push('做好防曬並尋找遮蔭');
  if (thermal) parts.push(thermal.action.includes('外套') ? '可準備薄外套' : '留意補充水分與降溫');
  if (airAlert?.priority === 'health') parts.push('依空品情況減少戶外曝露');
  if (!parts.length) {
    if (Number.isFinite(weather.temperature)) parts.push(`氣溫約 ${weather.temperature}°C，可依個人習慣調整穿著`);
    else parts.push('目前快取資料不足，請參考官方最新天氣資訊');
  }
  return `建議${parts.join('；')}。`;
}

function inferAirQualityArea(city) {
  if (['臺北市','新北市','基隆市','桃園市'].includes(city)) return '北部空品區';
  if (['新竹市','新竹縣','苗栗縣'].includes(city)) return '竹苗空品區';
  if (['臺中市','彰化縣','南投縣'].includes(city)) return '中部空品區';
  if (['雲林縣','嘉義市','嘉義縣','臺南市'].includes(city)) return '雲嘉南空品區';
  if (['高雄市','屏東縣'].includes(city)) return '高屏空品區';
  if (['宜蘭縣','花蓮縣','臺東縣'].includes(city)) return '其他';
  if (['澎湖縣','金門縣','連江縣'].includes(city)) return '離島';
  return '未判定';
}

function saveCurrentHistory(segment, snapshot, decision) {
  const record = {
    itineraryId:segment.itineraryId, createdAt:new Date().toISOString(),
    segments:[segment], snapshots:[snapshot], decisions:[decision], alerts:decision.alerts,
    profileVersion:read('profileVersion','v1')
  };
  const duplicate = itineraries.find(item => item.locationKey === `${segment.city}-${segment.district}` && Date.now()-new Date(item.createdAt).valueOf()<60*60*1000);
  if (!duplicate) {
    itineraries.unshift({ ...record, locationKey:`${segment.city}-${segment.district}` });
    itineraries = itineraries.slice(0,30);
    write('itineraries',itineraries);
  }
  renderHistory();
}

function bindProfile() {
  $('#profile-form').addEventListener('submit', event => {
    event.preventDefault();
    profile = Object.fromEntries([...new FormData(event.currentTarget).entries()]);
    write('profile',profile);
    const version=`v${Date.now()}`;
    write('profileVersion',version);
    toast(`偏好已儲存（${version}）；正在重新分析`);
    if (location) analyzeLocation(location);
  });
}

function renderProfile() {
  Object.entries(profile).forEach(([key,value]) => { if ($('#profile-form').elements[key]) $('#profile-form').elements[key].value=value; });
}

function bindFeedback() {
  $('#feedback-cancel').addEventListener('click', () => $('#feedback-dialog').close());
  $('#feedback-form').addEventListener('submit', event => {
    event.preventEvent?.();
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const records=read('feedback',[]);
    records.unshift({ itineraryId:form.get('itineraryId'), submittedAt:new Date().toISOString(), perceivedWeatherMatch:Number(form.get('weatherMatch')), perceivedAirQualityMatch:Number(form.get('airQualityMatch')), recommendationUsefulness:Number(form.get('usefulness')), freeText:form.get('freeText') });
    write('feedback',records);
    $('#feedback-dialog').close();
    renderHistory(); toast('回饋已儲存在本機瀏覽器');
  });
}

function openFeedback(itineraryId) {
  $('#feedback-form').elements.itineraryId.value=itineraryId;
  $('#feedback-dialog').showModal();
}

function renderHistory() {
  const container=$('#history-list');
  const feedback=read('feedback',[]);
  if (!itineraries.length) { container.innerHTML='<div class="panel" style="padding:24px"><p>尚未產生天氣分析紀錄。</p></div>'; return; }
  container.innerHTML=itineraries.map((item,index) => {
    const title=item.segments?.[0]?.placeName || '目前所在地';
    const hasFeedback=feedback.find(record=>record.itineraryId===item.itineraryId);
    return `<article class="history-card"><h3>${escapeHtml(title)}</h3><p>${formatDateTime(item.createdAt)} · ${item.alerts?.length || 0} 項提醒</p><div class="history-actions"><button data-view-history="${index}">查看</button><button data-delete-history="${index}">刪除</button>${hasFeedback?'':'<button data-feedback-history="'+item.itineraryId+'">回饋</button>'}</div></article>`;
  }).join('');
  container.querySelectorAll('[data-view-history]').forEach(button=>button.addEventListener('click',()=>{
    const item=itineraries[Number(button.dataset.viewHistory)];
    document.querySelectorAll('.nav-button').forEach(nav=>nav.classList.toggle('active',nav.dataset.view==='weather'));
    document.querySelectorAll('.view').forEach(view=>view.classList.remove('active')); $('#weather-view').classList.add('active');
    if (item?.segments?.[0] && item?.snapshots?.[0] && item?.decisions?.[0]) renderWeather(item.segments[0],item.snapshots[0],item.decisions[0]);
  }));
  container.querySelectorAll('[data-delete-history]').forEach(button=>button.addEventListener('click',()=>{
    itineraries.splice(Number(button.dataset.deleteHistory),1); write('itineraries',itineraries); renderHistory(); toast('紀錄已刪除');
  }));
  container.querySelectorAll('[data-feedback-history]').forEach(button=>button.addEventListener('click',()=>openFeedback(button.dataset.feedbackHistory)));
}

function formatNumber(value, suffix='') { return Number.isFinite(value) ? `${value}${suffix}` : '--'; }
function formatDateTime(value) { if(!value)return '未知'; const date=new Date(value); return Number.isNaN(date.valueOf())?value:date.toLocaleString('zh-TW',{dateStyle:'short',timeStyle:'short'}); }
function escapeHtml(value) { const div=document.createElement('div'); div.textContent=String(value); return div.innerHTML; }
function toast(message) { const el=$('#toast'); el.textContent=message; el.classList.add('show'); setTimeout(()=>el.classList.remove('show'),3000); }

init();
