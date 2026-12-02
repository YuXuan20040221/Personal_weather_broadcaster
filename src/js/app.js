import { read, write } from './storage.js';
import { normalizePlace, segmentId } from './normalization.js';
import { getStatus, getSnapshot } from './dataService.js';
import { decideSegment, priorityRank } from './rules.js';

const defaultProfile = { rainTolerance:'medium', sunProtectionPriority:'medium', airQualityAlertSensitivity:'medium', thermalPreference:'neutral' };
let profile = { ...defaultProfile, ...read('profile', {}) };
let segments = read('segments', []);
let itineraries = read('itineraries', []);

const cityCoordinates = {
  '臺北市':[25.0330,121.5654],'新北市':[25.0120,121.4657],'桃園市':[24.9937,121.3010],
  '臺中市':[24.1477,120.6736],'臺南市':[22.9999,120.2270],'高雄市':[22.6273,120.3014],
  '基隆市':[25.1276,121.7392],'新竹市':[24.8017,120.9718],'新竹縣':[24.8394,121.0040],
  '苗栗縣':[24.5602,120.8214],'彰化縣':[24.0518,120.5161],'南投縣':[23.9609,120.9719],
  '雲林縣':[23.7092,120.5410],'嘉義市':[23.4801,120.4491],'嘉義縣':[23.4518,120.2558],
  '屏東縣':[22.5519,120.5487],'宜蘭縣':[24.7570,121.7530],'花蓮縣':[23.9872,121.6015],
  '臺東縣':[22.7583,121.1444],'澎湖縣':[23.5650,119.5660],'金門縣':[24.4491,118.3768],'連江縣':[26.1600,119.9490]
};

const $ = selector => document.querySelector(selector);

function init() {
  bindNavigation();
  bindSegmentForm();
  bindProfile();
  bindFeedback();
  setDefaultTimes();
  renderSegments();
  renderProfile();
  renderHistory();
  loadStatus();
}

function bindNavigation() {
  document.querySelectorAll('.nav-button').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('.nav-button').forEach(item => item.classList.remove('active'));
    document.querySelectorAll('.view').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    $(`#${button.dataset.view}-view`).classList.add('active');
  }));
}

function setDefaultTimes() {
  const now = new Date();
  now.setMinutes(0,0,0);
  const end = new Date(now.getTime()+2*60*60*1000);
  $('#start-time').value = toLocalInput(now);
  $('#end-time').value = toLocalInput(end);
}

function toLocalInput(date) {
  const pad = value => String(value).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function bindSegmentForm() {
  $('#add-segment').addEventListener('click', () => $('#place-name').focus());
  $('#segment-form').addEventListener('submit', event => {
    event.preventEvent?.();
    event.preventDefault();
    const placeName = $('#place-name').value;
    const startTime = $('#start-time').value;
    const endTime = $('#end-time').value;
    if (!placeName || !startTime || !endTime || new Date(endTime)<=new Date(startTime)) return toast('請確認地點及有效時間。');
    const normalized = normalizePlace(placeName);
    const coordinates = cityCoordinates[normalized.city];
    segments.push({
      segmentId: segmentId(), itineraryId: null,
      placeName, ...normalized,
      latitude: coordinates?.[0] ?? null, longitude: coordinates?.[1] ?? null,
      startTime: new Date(startTime).toISOString(), endTime: new Date(endTime).toISOString(),
      activityType: $('#activity-type').value,
      outdoorExposureLevel: $('#exposure').value
    });
    write('segments', segments);
    $('#place-name').value='';
    renderSegments();
  });
  $('#generate').addEventListener('click', generateRecommendation);
}

function renderSegments() {
  const list = $('#segment-list');
  list.innerHTML = segments.map((segment,index) => `<article class="segment-card"><div><strong>${escapeHtml(segment.placeName)}</strong><small>${formatDateTime(segment.startTime)}－${formatDateTime(segment.endTime)}</small></div><button class="remove-button" data-index="${index}" aria-label="移除">×</button></article>`).join('');
  list.querySelectorAll('.remove-button').forEach(button => button.addEventListener('click', () => {
    segments.splice(Number(button.dataset.index),1); write('segments',segments); renderSegments();
  }));
  $('#generate').disabled = segments.length===0;
}

async function generateRecommendation() {
  $('#generate').disabled=true;
  $('#generate').textContent='正在分析…';
  const itineraryId=`trip-${Date.now()}`;
  const decisions=[];
  const snapshots=[];
  for (const segment of segments) {
    const snapshot=await getSnapshot({...segment,itineraryId});
    snapshots.push(snapshot);
    decisions.push(decideSegment(segment,snapshot,profile));
  }
  const ranked = decisions.flatMap(decision=>decision.alerts.map(alert=>({...alert,segmentId:decision.segmentId,ruleVersion:decision.ruleVersion})))
    .sort((a,b)=>priorityRank(a.priority)-priorityRank(b.priority));
  const result={itineraryId,createdAt:new Date().toISOString(),segments:[...segments],decisions,snapshots,alerts:ranked,profileVersion:read('profileVersion','v1')};
  itineraries.unshift(result);
  write('itineraries',itineraries);
  renderTripResult(result);
  renderHistory();
  $('#generate').disabled=false;
  $('#generate').textContent='產生行程建議';
  toast('行程建議已產生並儲存。');
}

function renderTripResult(result) {
  $('#empty-result').hidden=true;
  const container=$('#trip-result'); container.hidden=false;
  const healthCount=result.alerts.filter(alert=>alert.priority==='health').length;
  container.innerHTML=`<div class="trip-summary"><p class="eyebrow">行程摘要</p><h2>${healthCount?'建議優先處理健康防護':'目前未觸發高優先健康規則'}</h2><p>共 ${result.segments.length} 站，已有 ${result.alerts.length} 項提醒；所有提醒皆保存規則版本與資料限制。</p></div>
    <div class="alert-list">${result.alerts.map(alert=>renderAlert(alert,result)).join('')}</div>
    <div class="source-card"><strong>資料與方法限制</strong><p>天氣資料來自 CWA 官方預報快取；空品優先使用環境部即時站或隔日空品區預報。位置資訊會標準化為縣市／空品區；無可用快取時不會補造數值。</p></div>
    <button class="primary-button" data-feedback="${result.itineraryId}" style="margin-top:14px">填寫行後回饋</button>`;
  container.querySelector('[data-feedback]').addEventListener('click',()=>openFeedback(result.itineraryId));
}

function renderAlert(alert,result) {
  const segment=result.segments.find(item=>item.segmentId===alert.segmentId);
  const evidence=Object.entries(alert.evidence||{}).map(([key,value])=>`${key}: ${escapeHtml(String(value))}`).join('；');
  const limitations=(alert.limitations||[]).length?`資料限制：${alert.limitations.join('、')}`:'目前資料未標記品質限制';
  return `<article class="alert-card ${alert.priority==='health'?'health':alert.priority==='comfort'?'comfort':'info'}"><h3>${escapeHtml(alert.title)}</h3><p><strong>${segment?escapeHtml(segment.placeName):''}</strong>｜${segment?formatDateTime(segment.startTime):''}</p><p>${escapeHtml(alert.action)}</p><p class="evidence">證據：${evidence}<br>${limitations}<br>規則：${escapeHtml(alert.ruleVersion||'initial-rules-v1')}</p></article>`;
}

function bindProfile() {
  $('#profile-form').addEventListener('submit',event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    profile=Object.fromEntries([...form.entries()]);
    write('profile',profile);
    const version=`v${Date.now()}`; write('profileVersion',version);
    toast(`偏好已儲存（版本 ${version}）。`);
  });
}

function renderProfile() {
  const form=$('#profile-form');
  Object.entries(profile).forEach(([key,value])=>{ if(form.elements[key]) form.elements[key].value=value; });
}

async function loadStatus() {
  const status=await getStatus();
  $('#data-status').textContent=status.unavailable?'官方資料快取尚未更新':`資料快取更新：${formatDateTime(status.updatedAt)}`;
}

function bindFeedback() {
  $('#feedback-form').addEventListener('submit',event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const feedback={ itineraryId:form.get('itineraryId'), submittedAt:new Date().toISOString(), perceivedWeatherMatch:Number(form.get('weatherMatch')), perceivedAirQualityMatch:Number(form.get('airQualityMatch')), recommendationUsefulness:Number(form.get('usefulness')), freeText:form.get('freeText') };
    const records=read('feedback',[]); records.unshift(feedback); write('feedback',records);
    $('#feedback-dialog').close();
    renderHistory(); toast('回饋已儲存在本機瀏覽器。');
  });
}

function openFeedback(itineraryId) {
  $('#feedback-form').elements.itineraryId.value=itineraryId;
  $('#feedback-dialog').showModal();
}

function renderHistory() {
  const container=$('#history-list');
  const feedback=read('feedback',[]);
  if(!itineraries.length){container.innerHTML='<div class="panel" style="padding:24px"><p>尚未產生任何行程紀錄。</p></div>';return;}
  container.innerHTML=itineraries.map((item,index)=>{
    const hasFeedback=feedback.find(record=>record.itineraryId===item.itineraryId);
    return `<article class="history-card"><h3>${formatDateTime(item.createdAt)}</h3><p>${item.segments.map(segment=>escapeHtml(segment.placeName)).join(' → ')}</p><p>${item.alerts.length} 項提醒</p><div class="history-actions"><button data-view-result="${index}">查看</button><button data-delete="${index}">刪除</button>${hasFeedback?'':'<button data-feedback-history="'+item.itineraryId+'">回饋</button>'}</div></article>`;
  }).join('');
  container.querySelectorAll('[data-view-result]').forEach(button=>button.addEventListener('click',()=>{showHistoryView(Number(button.dataset.viewResult));}));
  container.querySelectorAll('[data-delete]').forEach(button=>button.addEventListener('click',()=>{itineraries.splice(Number(button.dataset.delete),1);write('itineraries',itineraries);renderHistory();toast('紀錄已刪除。');}));
  container.querySelectorAll('[data-feedback-history]').forEach(button=>button.addEventListener('click',()=>openFeedback(button.dataset.feedbackHistory)));
}

function showHistoryView(index) {
  document.querySelectorAll('.nav-button').forEach(button=>button.classList.toggle('active',button.dataset.view==='planner'));
  document.querySelectorAll('.view').forEach(view=>view.classList.remove('active')); $('#planner-view').classList.add('active');
  renderTripResult(itineraries[index]);
}

function formatDateTime(value) { if(!value)return '未提供'; const date=new Date(value); return Number.isNaN(date.valueOf())?value:date.toLocaleString('zh-TW',{dateStyle:'short',timeStyle:'short'}); }
function escapeHtml(value) { const div=document.createElement('div'); div.textContent=value; return div.innerHTML; }
function toast(message) { const el=$('#toast'); el.textContent=message; el.classList.add('show'); setTimeout(()=>el.classList.remove('show'),3000); }

init();
