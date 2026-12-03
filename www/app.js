const PAGE_SIZE = 40;
let currentAccount = null;
let currentTab = 'live';
let currentCat = 'all';
let rawItems = [];
let filteredItems = [];
let renderedCount = 0;
let hlsInstance = null;

const $ = (id) => document.getElementById(id);
const secLogin = $('login');
const secMain = $('main');
const secPlayer = $('player');
const secEpisodes = $('episodes');
const video = $('video');

window.addEventListener('DOMContentLoaded', () => {
  loadSavedAccounts();
  bindEvents();
});

function getAccounts() {
  try { return JSON.parse(localStorage.getItem('xtream_accounts') || '[]'); } catch { return []; }
}

function saveAccount(acc) {
  const list = getAccounts().filter(a => !(a.server === acc.server && a.user === acc.user));
  list.unshift(acc);
  localStorage.setItem('xtream_accounts', JSON.stringify(list));
  loadSavedAccounts();
}

function deleteAccount(i) {
  const list = getAccounts();
  list.splice(i, 1);
  localStorage.setItem('xtream_accounts', JSON.stringify(list));
  loadSavedAccounts();
}

function loadSavedAccounts() {
  const container = $('saved');
  const accounts = getAccounts();
  if (!accounts.length) { container.innerHTML = ''; return; }
  container.innerHTML = '<p class="muted small" style="margin-top:12px;">الحسابات:</p>' +
    accounts.map((a, i) => `
      <div class="acc" style="margin-bottom:6px;">
        <button type="button" onclick="loginWithAccount(${i})">${a.name || a.user}</button>
        <button type="button" class="ghost" onclick="deleteAccount(${i})">✕</button>
      </div>
    `).join('');
}

window.deleteAccount = deleteAccount;
window.loginWithAccount = (i) => {
  const acc = getAccounts()[i];
  if (acc) {
    $('server').value = acc.server;
    $('user').value = acc.user;
    $('pass').value = acc.pass;
    performLogin(acc);
  }
};

function cleanServerUrl(url) {
  let s = (url || '').trim();
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  return s.replace(/\/+$/, '');
}

async function apiCall(params) {
  const { server, user, pass } = currentAccount;
  const q = new URLSearchParams({ username: user, password: pass, ...params }).toString();
  const url = `${server}/player_api.php?${q}`;
  if (window.Capacitor?.Plugins?.CapacitorHttp) {
    const res = await window.Capacitor.Plugins.CapacitorHttp.get({ url });
    return res.data;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error('Error ' + res.status);
  return await res.json();
}

async function performLogin(accData) {
  const err = $('loginErr');
  const btn = $('btnLogin');
  err.textContent = '';
  btn.disabled = true;
  btn.textContent = 'جاري التحقق...';
  try {
    currentAccount = {
      server: cleanServerUrl(accData.server),
      user: (accData.user || '').trim(),
      pass: (accData.pass || '').trim(),
      name: (accData.name || '').trim()
    };
    const res = await apiCall({});
    if (res?.user_info?.auth === 1 && res.user_info.status === 'Active') {
      saveAccount(currentAccount);
      secLogin.classList.add('hidden');
      secMain.classList.remove('hidden');
      switchTab('live');
    } else {
      err.textContent = 'بيانات الاشتراك غير صحيحة.';
    }
  } catch {
    err.textContent = 'تعذر الاتصال بالسيرفر.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'تسجيل الدخول';
  }
}

function getFavs() {
  try { return JSON.parse(localStorage.getItem(`fav_${currentAccount.user}`) || '[]'); } catch { return []; }
}

function isFav(id, type) {
  return getFavs().some(f => f.id === id && f.type === type);
}

function toggleFav(item, type, e) {
  e.stopPropagation();
  let favs = getFavs();
  const idx = favs.findIndex(f => f.id === item.id && f.type === type);
  if (idx > -1) favs.splice(idx, 1);
  else favs.push({ ...item, type });
  localStorage.setItem(`fav_${currentAccount.user}`, JSON.stringify(favs));
  if (currentTab === 'fav') switchTab('fav');
  else e.target.textContent = idx > -1 ? '☆' : '★';
}
window.toggleFav = toggleFav;

async function switchTab(tab) {
  currentTab = tab;
  currentCat = 'all';
  $('search').value = '';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('grid').className = `grid ${tab}`;
  $('grid').innerHTML = '';
  $('cats').innerHTML = '';
  $('status').textContent = 'جاري التحميل...';

  if (tab === 'fav') { rawItems = getFavs(); filterItems(); return; }

  try {
    let catA = tab==='live'?'get_live_categories':(tab==='vod'?'get_vod_categories':'get_series_categories');
    let strA = tab==='live'?'get_live_streams':(tab==='vod'?'get_vod_streams':'get_series');
    const [cats, streams] = await Promise.all([apiCall({action:catA}).catch(()=>[]), apiCall({action:strA}).catch(()=>[])]);
    renderCats(cats || []);
    rawItems = (streams || []).map(s => ({
      id: s.stream_id || s.series_id,
      name: s.name || s.title,
      icon: s.stream_icon || s.cover || '',
      category_id: String(s.category_id || ''),
      type: tab,
      ext: s.container_extension || (tab === 'live' ? 'm3u8' : 'mp4')
    }));
    filterItems();
  } catch {
    $('status').textContent = 'خطأ في تحميل القنوات.';
  }
}

function renderCats(cats) {
  let html = `<button class="active" onclick="selectCat('all')">الكل</button>`;
  cats.forEach(c => { html += `<button onclick="selectCat('${c.category_id}')">${c.category_name}</button>`; });
  $('cats').innerHTML = html;
}

window.selectCat = (catId) => {
  currentCat = catId;
  document.querySelectorAll('#cats button').forEach(b => {
    b.classList.toggle('active', (catId === 'all' && b.textContent === 'الكل') || b.getAttribute('onclick')?.includes(`'${catId}'`));
  });
  filterItems();
};

function filterItems() {
  const q = $('search').value.trim().toLowerCase();
  filteredItems = rawItems.filter(item => (currentCat === 'all' || item.category_id === currentCat) && (!q || item.name.toLowerCase().includes(q)));
  renderedCount = 0;
  $('grid').innerHTML = '';
  $('status').textContent = filteredItems.length ? '' : 'لا توجد نتائج.';
  renderChunk();
}

function renderChunk() {
  const grid = $('grid');
  const old = $('btnMore');
  if (old) old.remove();
  const slice = filteredItems.slice(renderedCount, renderedCount + PAGE_SIZE);
  if (!slice.length) return;

  const frag = document.createDocumentFragment();
  slice.forEach(item => {
    const div = document.createElement('div');
    div.className = 'item';
    div.innerHTML = `
      <img loading="lazy" src="${item.icon || ''}" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'100\\' height=\\'100\\'><rect fill=\\'%231E293B\\' width=\\'100\\' height=\\'100\\'/></svg>'">
      <div class="t">${item.name}</div>
      <button class="fav">${isFav(item.id, item.type)?'★':'☆'}</button>
    `;
    div.querySelector('.fav').onclick = (e) => toggleFav(item, item.type, e);
    div.onclick = () => openMedia(item);
    frag.appendChild(div);
  });
  grid.appendChild(frag);
  renderedCount += slice.length;

  if (renderedCount < filteredItems.length) {
    const more = document.createElement('div');
    more.id = 'btnMore';
    more.className = 'more center';
    more.innerHTML = `<button class="primary">المزيد (${filteredItems.length - renderedCount})</button>`;
    more.querySelector('button').onclick = renderChunk;
    grid.appendChild(more);
  }
}

function openMedia(item) {
  if (item.type === 'series') {
    openSeries(item);
  } else {
    const { server, user, pass } = currentAccount;
    const kind = item.type === 'live' ? 'live' : 'movie';
    playVideo(item.name, `${server}/${kind}/${user}/${pass}/${item.id}.${item.ext}`);
  }
}

async function openSeries(series) {
  $('epTitle').textContent = series.name;
  $('epBody').innerHTML = '<div class="center muted">تحميل الحلقات...</div>';
  secEpisodes.classList.remove('hidden');
  try {
    const data = await apiCall({ action: 'get_series_info', series_id: series.id });
    const eps = data?.episodes || {};
    let html = '';
    Object.keys(eps).sort((a,b)=>a-b).forEach(s => {
      html += `<h4>الموسم ${s}</h4>`;
      eps[s].forEach(e => {
        const url = `${currentAccount.server}/series/${currentAccount.user}/${currentAccount.pass}/${e.id}.${e.container_extension||'mp4'}`;
        html += `<button onclick="playVideo('${series.name} - ${e.title||e.episode_num}', '${url}')">${e.title || 'الحلقة '+e.episode_num}</button>`;
      });
    });
    $('epBody').innerHTML = html || '<div class="center muted">لا توجد حلقات.</div>';
  } catch {
    $('epBody').innerHTML = '<div class="center err">تعذر التحميل.</div>';
  }
}

function playVideo(title, url) {
  $('plTitle').textContent = title;
  $('plErr').textContent = '';
  secPlayer.classList.remove('hidden');
  if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
  if (url.includes('.m3u8') && window.Hls && Hls.isSupported()) {
    hlsInstance = new Hls();
    hlsInstance.loadSource(url);
    hlsInstance.attachMedia(video);
  } else {
    video.src = url;
  }
  video.play().catch(()=>{});
}
window.playVideo = playVideo;

function closePlayer() {
  if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
  video.pause(); video.src = '';
  secPlayer.classList.add('hidden');
}

function bindEvents() {
  $('btnLogin').onclick = () => performLogin({ server: $('server').value, user: $('user').value, pass: $('pass').value, name: $('name').value });
  $('btnLogout').onclick = () => { secMain.classList.add('hidden'); secLogin.classList.remove('hidden'); currentAccount = null; };
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $('search').addEventListener('input', filterItems);
  $('plClose').onclick = closePlayer;
  $('epClose').onclick = () => secEpisodes.classList.add('hidden');
}
