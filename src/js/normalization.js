const cityPattern = /(台北市|新北市|桃園市|臺中市|台中市|臺南市|台南市|高雄市|基隆市|新竹市|新竹縣|苗栗縣|彰化縣|南投縣|雲林縣|嘉義市|嘉義縣|屏東縣|宜蘭縣|花蓮縣|臺東縣|台東縣|澎湖縣|金門縣|連江縣)/;

export function normalizePlace(placeName) {
  const clean = placeName.trim().replace(/\s+/g, '');
  const match = clean.match(cityPattern);
  const city = match?.[1].replace('台', '臺') || '';
  let district = clean.slice(city.length).replace(/市|區|鄉|鎮/g, '') || '中心';
  return { placeName: clean, township: clean, city, district, airQualityArea: inferAirQualityArea(city) };
}

export function inferAirQualityArea(city) {
  if (['新北市','臺北市','基隆市','桃園市'].includes(city)) return '北部空品區';
  if (['新竹市','新竹縣','苗栗縣'].includes(city)) return '竹苗空品區';
  if (['臺中市','彰化縣','南投縣'].includes(city)) return '中部空品區';
  if (['雲林縣','嘉義市','嘉義縣','臺南市'].includes(city)) return '雲嘉南空品區';
  if (['高雄市','屏東縣'].includes(city)) return '高屏空品區';
  if (['宜蘭縣','花蓮縣','臺東縣'].includes(city)) return '其他';
  if (['澎湖縣','金門縣','連江縣'].includes(city)) return '離島';
  return '未判定';
}

export function segmentId() { return `segment-${Date.now()}-${Math.random().toString(16).slice(2)}`; }
