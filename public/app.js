import {
  analyzeNameProsody,
  buildFreeZiCandidates,
  createCorpusIndex,
  deriveZiCandidates,
  eraFromRuleSetId,
  filterCandidates,
  formatAgeLabel,
  formatClanTreeMarkdown,
  formatRoleCardMarkdown,
  formatRoleCardText,
  getEra,
  getEras,
  getRuleSet,
  inspectChar,
  inspectSurnameText,
  inspectText,
  isSlotEnabled,
  resolveRuleSetForEra,
  searchClassics,
  slotEnableKey,
  wuxingForGeneration,
} from './engine.js';
import { createStorage, loadPrefs, makeId, savePrefs } from './store.js';
import { buildClanTreeForest, computeFamilyGraphLayout } from './tree-layout.js';

const $ = (sel) => document.querySelector(sel);

const DEFAULT_STATES = {
  zhou_male: { xing: '姬', shi: '晋', rank: '仲', ming1: '渊', ming2: '', zi: '子默', honorific: '' },
  zhou_female: { stateOrShi: '齐', rank: '孟', xing: '姜', ming1: '', zi: '' },
  shang: { shi: '殷', preTitle: '武', stem: '丁', ming1: '' },
  han_wei: { xing: '司马', ming1: '迁', ming2: '', zi: '子长' },
  tang_qing: { xing: '沈', zibei: '景', ming1: '渊', ming2: '', zi: '子默', hao: '', zibeiPos: 'before' },
  custom_ancient: { xing: '谢', zibei: '', ming1: '清', ming2: '衡', zi: '景平', hao: '沧浪客', zibeiPos: 'before' },
};

const LOCK_ICON_SVG = `<svg class="ic-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
const UNLOCK_ICON_SVG = `<svg class="ic-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/></svg>`;

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

let toastTimer = null;
function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-999px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

// ── 应用运行时状态 ──

let rawCorpus = null;
let index = null;
let storage = null;
let dbData = { worldviews: [], clans: [], characters: [], customEntries: [] };
let wvAutoSaveTimer = null;

const prefs = loadPrefs();
const initialEra = prefs.activeEraId || eraFromRuleSetId(prefs.activeRuleSetId || 'zhou_male');
const initialCharGender = (prefs.charGender === '女' || prefs.ritualGender === 'female' || prefs.activeRuleSetId === 'zhou_female') ? '女' : '男';

const appState = {
  theme: prefs.theme === 'paper' ? 'paper' : 'ink',
  workMode: prefs.workMode === 'family' ? 'family' : 'personal', // 'personal' | 'family'
  activeWorldviewId: prefs.activeWorldviewId ?? '',
  activeEraId: initialEra,
  charGender: initialCharGender, // '男' | '女'（人物自身性别属性）
  activeRuleSetId: resolveRuleSetForEra(initialEra, initialCharGender),
  activeClanId: prefs.activeClanId || '',
  activeSlotId: prefs.activeSlotId || 'ming1',
  filtersCollapsed: false,
  pickerMode: 'pool', // 'pool' | 'classics'
  surnameType: 'all', // 'all' | 'single' | 'compound' | 'ancient'
  ziPrefix: prefs.ziPrefix ?? (initialCharGender === '女' ? '' : '子'),
  ziSuffix: prefs.ziSuffix ?? '',
  ziAffixByGender: prefs.ziAffixByGender || {
    男: { prefix: initialCharGender === '男' ? (prefs.ziPrefix ?? '子') : '子', suffix: initialCharGender === '男' ? (prefs.ziSuffix ?? '') : '' },
    女: { prefix: initialCharGender === '女' ? (prefs.ziPrefix ?? '') : '', suffix: initialCharGender === '女' ? (prefs.ziSuffix ?? '') : '' },
  },
  classicBook: 'all',
  searchQuery: '',
  inspectedChar: '',
  originNote: '',
  rosterFilter: '',
  familyViewMode: ['list', 'tree_tb', 'tree_lr'].includes(prefs.familyViewMode) ? prefs.familyViewMode : 'list',
  treeZoom: 1,
  spouseDialogTargetId: '',
  spouseDialogTab: 'standalone',
  selectedTreeCharId: '',
  inlinePhTarget: null, // { parentId, generation } when adding quick placeholder on tree
  pendingTask: null,    // { type: 'add_child'|'add_gen'|'edit_char'|'add_spouse', ... }
  ziExpanded: false,
  limits: { char: 180, zibei: 120, surname: 200, ziFree: 90 },
  stateByRuleSet: prefs.stateByRuleSet || structuredClone(DEFAULT_STATES),
  locksByRuleSet: prefs.locksByRuleSet || {},
  basket: Array.isArray(prefs.basket) ? prefs.basket : [],
  filters: {
    gender: 'all',
    era: 'all',
    wuxing: '',
    pingze: '',
    imagery: '',
    style: '',
    radical: '',
    maxRarity: '2',
    tabooChars: '',
    ...(prefs.filters || {}),
  },
};

function persistPrefs() {
  savePrefs({
    theme: appState.theme,
    workMode: appState.workMode,
    activeWorldviewId: appState.activeWorldviewId,
    activeEraId: appState.activeEraId,
    charGender: appState.charGender,
    activeRuleSetId: appState.activeRuleSetId,
    activeClanId: appState.activeClanId,
    familyViewMode: appState.familyViewMode,
    activeSlotId: appState.activeSlotId,
    ziPrefix: appState.ziPrefix,
    ziSuffix: appState.ziSuffix,
    ziAffixByGender: appState.ziAffixByGender,
    stateByRuleSet: appState.stateByRuleSet,
    locksByRuleSet: appState.locksByRuleSet,
    basket: appState.basket,
    filters: appState.filters,
  });
}

function getCurrentRuleSet() {
  return getRuleSet(appState.activeRuleSetId);
}

function getCurrentSlotState() {
  const id = appState.activeRuleSetId;
  if (!appState.stateByRuleSet[id]) {
    appState.stateByRuleSet[id] = structuredClone(DEFAULT_STATES[id] || {});
  }
  return appState.stateByRuleSet[id];
}

function getCurrentLocks() {
  const id = appState.activeRuleSetId;
  if (!appState.locksByRuleSet[id]) appState.locksByRuleSet[id] = {};
  return appState.locksByRuleSet[id];
}

function getActiveWorldview() {
  return dbData.worldviews.find((w) => w.id === appState.activeWorldviewId) || null;
}

function getScopedClans() {
  if (appState.activeWorldviewId) {
    return dbData.clans.filter((c) => c.worldviewId === appState.activeWorldviewId);
  }
  return dbData.clans.filter((c) => !c.worldviewId);
}

function getActiveClan() {
  const scoped = getScopedClans();
  return scoped.find((c) => c.id === appState.activeClanId) || null;
}

function getScopedCharacters(clanId = null) {
  return dbData.characters.filter((c) => {
    if (clanId !== null) return c.clanId === clanId;
    if (appState.activeWorldviewId) return c.worldviewId === appState.activeWorldviewId;
    return !c.worldviewId;
  });
}

function getMergedTabooChars() {
  const wv = getActiveWorldview();
  const clan = getActiveClan();
  return `${appState.filters.tabooChars || ''}${wv?.tabooChars || ''}${clan?.tabooChars || ''}`;
}

function getUsedNamesSet() {
  const clan = getActiveClan();
  const editingId = appState.pendingTask?.type === 'edit_char' ? appState.pendingTask.charId : '';
  const set = new Set();
  for (const ch of dbData.characters) {
    if (editingId && ch.id === editingId) continue;
    if (clan && ch.clanId !== clan.id) continue;
    if (!clan && appState.activeWorldviewId && ch.worldviewId !== appState.activeWorldviewId) continue;
    if (ch.displayName) set.add(ch.displayName);
    if (ch.ming) set.add(ch.ming);
  }
  return set;
}

function rebuildIndexWithCustom() {
  const customChars = dbData.customEntries.filter((e) => e.kind === 'char').map((e) => e.data);
  const customSurnames = dbData.customEntries.filter((e) => e.kind === 'surname').map((e) => e.data);
  index = createCorpusIndex({
    ...rawCorpus,
    customChars,
    customSurnames,
  });
}

function resetRenderLimits() {
  appState.ziExpanded = false;
  appState.limits = { char: 180, zibei: 120, surname: 200, ziFree: 90 };
}

function syncZiAffixesForGender(prevGender, nextGender) {
  if (prevGender && prevGender !== nextGender) {
    appState.ziAffixByGender[prevGender] = { prefix: appState.ziPrefix, suffix: appState.ziSuffix };
    const saved = appState.ziAffixByGender[nextGender];
    if (saved) {
      appState.ziPrefix = saved.prefix ?? (nextGender === '男' ? '子' : '');
      appState.ziSuffix = saved.suffix ?? '';
    }
  }
  if (!index?.ziRelations) return;
  const gKey = nextGender === '女' ? 'female' : 'male';
  const prefixes = index.ziRelations.prefixes?.[gKey] || [];
  const suffixes = index.ziRelations.suffixes?.[gKey] || [];
  if (prefixes.length && !prefixes.some((p) => p.prefix === appState.ziPrefix)) {
    appState.ziPrefix = prefixes.some((p) => p.prefix === '子') ? '子' : (prefixes[0]?.prefix || '');
  }
  if (suffixes.length && !suffixes.some((s) => s.suffix === appState.ziSuffix)) {
    appState.ziSuffix = '';
  }
}

function syncShangDefaultsForGender(nextGender) {
  if (appState.activeEraId !== 'shang') return;
  const st = appState.stateByRuleSet.shang;
  const locks = appState.locksByRuleSet.shang || {};
  if (!st) return;
  if (nextGender === '女') {
    if (!locks.preTitle && (!st.preTitle || st.preTitle === '武')) st.preTitle = '妇';
    if (!locks.stem && (!st.stem || st.stem === '丁')) st.stem = '好';
  } else {
    if (!locks.preTitle && (!st.preTitle || st.preTitle === '妇')) st.preTitle = '武';
    if (!locks.stem && (!st.stem || st.stem === '好')) st.stem = '丁';
  }
}

function applyEraAndCharGender(eraId, charGender = appState.charGender) {
  const prevGender = appState.charGender;
  const nextGender = (charGender === '女' || charGender === 'female') ? '女' : '男';
  appState.activeEraId = eraId;
  appState.charGender = nextGender;
  appState.activeRuleSetId = resolveRuleSetForEra(appState.activeEraId, nextGender);
  syncShangDefaultsForGender(nextGender);
  syncZiAffixesForGender(prevGender, nextGender);
  const rs = getCurrentRuleSet();
  if (!rs.slots.some((s) => s.id === appState.activeSlotId)) {
    appState.activeSlotId = rs.slots.find((s) => s.kind === 'char')?.id || rs.slots[0].id;
  }
}

function renderCharGenderControls() {
  const g = appState.charGender;
  $('#char-gender-seg')?.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cgender === g);
  });
  const previewBadge = $('#btn-preview-gender');
  if (previewBadge) previewBadge.textContent = g;

  const hintEl = $('#slot-ritual-hint');
  if (hintEl) {
    if (appState.activeEraId === 'zhou') {
      hintEl.textContent = g === '女'
        ? '女名槽位：行第 / 国氏谥 + 古姓（称姓不称氏）'
        : '男名槽位：古姓 + 氏 + 名与表字（称氏不称姓）';
    } else if (appState.activeEraId === 'shang') {
      hintEl.textContent = g === '女'
        ? '商代女名：前辞自动优先「妇 / 母 / 妣」'
        : '商代男名：前辞与十天干日名';
    } else {
      hintEl.textContent = `${getEra(appState.activeEraId).shortName} · 表字前缀随人物性别自动切换`;
    }
  }
}

function applyClanBindingToSlots(clan, generationOverride = null) {
  if (!clan) return;
  const st = getCurrentSlotState();
  const locks = getCurrentLocks();
  if (clan.xing) {
    st.xing = clan.xing;
    locks.xing = true;
  }
  if (clan.shi) {
    st.shi = clan.shi;
    locks.shi = true;
  }
  if (clan.zibeiPos) {
    st.zibeiPos = clan.zibeiPos;
    $('#sel-zibei-pos').value = clan.zibeiPos;
  }
  const gen = generationOverride || Number($('#input-gen').value) || 1;
  if (clan.zibeiPoem) {
    const seq = Array.from(clan.zibeiPoem.replace(/[\s，。、；！？]/g, ''));
    if (seq[gen - 1]) {
      st.zibei = seq[gen - 1];
      st[slotEnableKey('zibei')] = true;
      locks.zibei = true;
    }
  }
}

function generationRuleHint(clan, gen) {
  if (!clan) return '';
  const bits = [];
  if (clan.zibeiPoem) {
    const seq = Array.from(clan.zibeiPoem.replace(/[\s，。、；！？]/g, ''));
    if (seq[gen - 1]) bits.push(`「${seq[gen - 1]}」字辈`);
  }
  if (clan.implicitRule?.type === 'radical' && clan.implicitRule.value) {
    bits.push(`同${clan.implicitRule.value}旁`);
  } else if (clan.implicitRule?.type === 'wuxing_cycle') {
    const wx = wuxingForGeneration(clan.implicitRule.startWx || '木', gen);
    if (wx) bits.push(`属${wx}行`);
  }
  return bits.join(' · ');
}

// ── 主题与工作模式切换 ──

function applyTheme() {
  document.documentElement.setAttribute('data-theme', appState.theme);
  $('#btn-theme').textContent = appState.theme === 'ink' ? '宣纸' : '墨夜';
}

function setWorkMode(mode) {
  appState.workMode = mode === 'family' ? 'family' : 'personal';
  appState.filtersCollapsed = appState.workMode === 'family';
  persistPrefs();
  renderAll();
}

function renderModeVisibility() {
  const isPersonal = appState.workMode === 'personal';
  $('#mode-tabs').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.wmode === appState.workMode);
  });
  $('#center-personal').hidden = !isPersonal;
  $('#right-personal').hidden = !isPersonal;
  $('#center-family').hidden = isPersonal;
  $('#right-family').hidden = isPersonal;
  $('#filter-card-body').hidden = appState.filtersCollapsed;
  $('#btn-toggle-filters').textContent = appState.filtersCollapsed ? '展开' : '收起';
}

// ── 渲染：顶栏世界观 + 左栏描述 & 书签时代 ──

function renderWorldviewScopeAndLeftRail() {
  const wvSel = $('#sel-worldview');
  wvSel.innerHTML = `<option value="">自由模式（不绑定世界观）</option>` + dbData.worldviews
    .map((w) => {
      const eraObj = getEra(w.era);
      return `<option value="${w.id}" ${w.id === appState.activeWorldviewId ? 'selected' : ''}>${escapeHtml(w.name)} · ${escapeHtml(eraObj.shortName)}</option>`;
    })
    .join('');

  const wv = getActiveWorldview();
  if (wv) {
    $('#wv-card-title').textContent = wv.name;
    $('#btn-edit-wv').hidden = false;
    $('#wv-bound-body').hidden = false;
    $('#wv-free-body').hidden = true;
    if (document.activeElement !== $('#wv-inline-desc')) {
      $('#wv-inline-desc').value = wv.desc || '';
    }
    if (document.activeElement !== $('#wv-inline-taboo')) {
      $('#wv-inline-taboo').value = wv.tabooChars || '';
    }
  } else {
    $('#wv-card-title').textContent = '自由散名模式';
    $('#btn-edit-wv').hidden = true;
    $('#wv-bound-body').hidden = true;
    $('#wv-free-body').hidden = false;
  }

  // 时代标签页
  const eras = getEras();
  const activeEra = getEra(appState.activeEraId);
  $('#era-active-name').textContent = activeEra.name;
  $('#era-badge').textContent = activeEra.eraTag;
  $('#era-summary').textContent = activeEra.summary;

  $('#era-bookmarks').innerHTML = eras.map((e) => {
    const isActive = e.id === appState.activeEraId;
    const isPrimary = wv && wv.era === e.id;
    return `
      <button type="button" role="tab" aria-selected="${isActive}" class="era-tab ${isActive ? 'active' : ''}" data-era="${e.id}" title="${isPrimary ? '当前世界观主时代 · ' : ''}${escapeHtml(e.summary)}">
        ${isPrimary ? '<span class="era-primary-dot" title="世界观主时代"></span>' : ''}
        <span>${escapeHtml(e.shortName)}</span>
      </button>
    `;
  }).join('');

  $('#era-bookmarks').querySelectorAll('.era-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyEraAndCharGender(btn.dataset.era, appState.charGender);
      const clan = getActiveClan();
      if (clan) applyClanBindingToSlots(clan);
      resetRenderLimits();
      persistPrefs();
      renderAll();
    });
  });

  // 临时跨时代提示
  const mismatch = Boolean(wv && wv.era !== appState.activeEraId);
  $('#era-mismatch-bar').hidden = !mismatch;
}

// ── 渲染：个人模式右侧宗族选择 & 规则提示 ──

function renderPersonalClanSelector() {
  const scopedClans = getScopedClans();
  if (appState.activeClanId && !scopedClans.some((c) => c.id === appState.activeClanId)) {
    appState.activeClanId = scopedClans[0]?.id || '';
  }

  const clanSel = $('#sel-clan');
  clanSel.innerHTML = `<option value="">（无宗族 / 独立散人）</option>` + scopedClans
    .map((c) => `<option value="${c.id}" ${c.id === appState.activeClanId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
    .join('');

  renderClanRuleBox();
  renderParentOptions();
}

function renderClanRuleBox() {
  const clan = getActiveClan();
  const wv = getActiveWorldview();
  const box = $('#clan-rule-box');
  if (!clan && !wv?.tabooChars) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const parts = [];
  if (wv?.tabooChars) {
    parts.push(`<div>全域避讳：<span class="badge">${escapeHtml(wv.tabooChars)}</span></div>`);
  }
  if (clan) {
    if (clan.xing || clan.shi) {
      parts.push(`<div>宗族标识：${clan.xing ? `姓「${escapeHtml(clan.xing)}」` : ''} ${clan.shi ? `氏「${escapeHtml(clan.shi)}」` : ''}</div>`);
    }
    if (clan.tabooChars) {
      parts.push(`<div>本族祖讳：<span class="badge">${escapeHtml(clan.tabooChars)}</span></div>`);
    }
    if (clan.implicitRule?.type === 'radical' && clan.implicitRule.value) {
      parts.push(`<div>隐性辈分：同偏旁 <span class="badge">${escapeHtml(clan.implicitRule.value)}</span>（选字池自动锁定）</div>`);
    } else if (clan.implicitRule?.type === 'wuxing_cycle') {
      const gen = Number($('#input-gen').value) || 1;
      const wx = wuxingForGeneration(clan.implicitRule.startWx || '木', gen);
      parts.push(`<div>五行轮转：第 ${gen} 代属 <span class="badge wx-${wx}">${wx}</span>（始于${clan.implicitRule.startWx}相生）</div>`);
    }
    if (clan.zibeiPoem) {
      const seq = Array.from(clan.zibeiPoem.replace(/[\s，。、；！？]/g, ''));
      const curZibei = getCurrentSlotState().zibei || '';
      parts.push(`<div>点选代次字辈：</div><div class="zibei-seq">${seq.map((ch, i) => `
        <button type="button" class="zibei-chip ${curZibei === ch ? 'active' : ''}" data-zb="${escapeHtml(ch)}" data-gen="${i + 1}" title="第 ${i + 1} 代">${i + 1}.${escapeHtml(ch)}</button>
      `).join('')}</div>`);
    }
  }
  box.innerHTML = parts.join('');
  box.querySelectorAll('.zibei-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const st = getCurrentSlotState();
      st.zibei = btn.dataset.zb;
      st[slotEnableKey('zibei')] = true;
      $('#input-gen').value = btn.dataset.gen;
      persistPrefs();
      renderSlotStrip();
      renderClanRuleBox();
      syncPickerSelectionState('zibei', st.zibei);
      renderPreviewAndArchive();
    });
  });
}

function renderTaskBanner() {
  const banner = $('#personal-task-banner');
  const task = appState.pendingTask;
  const saveBtn = $('#btn-save-roster');

  if (!task) {
    banner.hidden = true;
    saveBtn.textContent = '存入家族名录';
    return;
  }
  banner.hidden = false;
  const clan = dbData.clans.find((c) => c.id === task.clanId);
  const clanTag = clan ? `（${clan.name}）` : '';

  if (task.type === 'add_child') {
    $('#task-banner-badge').textContent = '添子女';
    $('#task-banner-msg').textContent = `正在为「${task.parentName}」选字添第 ${task.generation} 代子女${clanTag}`;
    saveBtn.textContent = '存入该父辈名下并回族谱';
  } else if (task.type === 'add_gen') {
    $('#task-banner-badge').textContent = `添第 ${task.generation} 代`;
    $('#task-banner-msg').textContent = `正在为${clan ? `「${clan.name}」` : '当前宗族'}选字添第 ${task.generation} 代人物`;
    saveBtn.textContent = '存入族谱并返回';
  } else if (task.type === 'edit_char') {
    $('#task-banner-badge').textContent = '修改人物';
    $('#task-banner-msg').textContent = `正在精细修改「${task.originalName}」的名与字（保存将直接更新原节点）`;
    saveBtn.textContent = '保存修改并回族谱';
  } else if (task.type === 'add_spouse') {
    $('#task-banner-badge').textContent = '添独立配偶';
    $('#task-banner-msg').textContent = `正在为「${task.partnerName}」选字起名并添为独立配偶（日后可随时归入新家族）`;
    saveBtn.textContent = '保存并关联配偶后回族谱';
  }
}

// ── 筛选控件同步 ──

function populateRadicalDropdown() {
  const sel = $('#flt-radical-pick');
  sel.innerHTML = `<option value="">快捷部首（${index.sortedRadicals.length}）…</option>` + index.sortedRadicals
    .slice(0, 50)
    .map((x) => `<option value="${escapeHtml(x.radical)}">${escapeHtml(x.radical)} (${x.count})</option>`)
    .join('');
}

function syncFilterInputs() {
  $('#flt-gender').value = appState.filters.gender || 'all';
  $('#flt-era').value = appState.filters.era || 'all';
  $('#flt-wuxing').value = appState.filters.wuxing || '';
  $('#flt-pingze').value = appState.filters.pingze || '';
  $('#flt-imagery').value = appState.filters.imagery || '';
  $('#flt-style').value = appState.filters.style || '';
  $('#flt-radical').value = appState.filters.radical || '';
  $('#flt-rarity').value = appState.filters.maxRarity || '2';
  $('#flt-taboo').value = appState.filters.tabooChars || '';
  const st = getCurrentSlotState();
  $('#sel-zibei-pos').value = st.zibeiPos === 'after' ? 'after' : 'before';
}

// ── 渲染：个人模式中间槽位卡条 ──

function inspectSlotChars(slot, val) {
  if (!val) return [];
  if (['xing', 'shi', 'surname', 'surnameOrClan'].includes(slot.kind)) {
    return inspectSurnameText(index, val, slot.kind);
  }
  return inspectText(index, val);
}

function renderSlotStrip() {
  renderCharGenderControls();
  const rs = getCurrentRuleSet();
  const st = getCurrentSlotState();
  const locks = getCurrentLocks();
  const container = $('#slot-strip');

  container.innerHTML = rs.slots.map((slot) => {
    const enabled = isSlotEnabled(rs, slot.id, st);
    const locked = Boolean(locks[slot.id]);
    const active = appState.activeSlotId === slot.id;
    const val = st[slot.id] || '';
    const info = inspectSlotChars(slot, val);
    const metaText = info.length
      ? info.map((x) => `${x.p[0]}${x.wx ? '·' + x.wx : ''}`).join(' ')
      : slot.help;

    return `
      <div class="slot-card ${active ? 'active' : ''} ${enabled ? '' : 'disabled'}" data-slot="${slot.id}" title="${escapeHtml(slot.help)}">
        <div class="slot-card-top">
          <span>${escapeHtml(slot.label)}</span>
          <div class="slot-card-actions">
            ${slot.optionalToggle ? `<button type="button" class="slot-btn ${enabled ? 'on' : ''}" data-act="toggle" title="${enabled ? '停用此槽位' : '启用此槽位'}">${enabled ? '启' : '关'}</button>` : ''}
            <button type="button" class="slot-btn ${locked ? 'on' : ''}" data-act="lock" title="${locked ? '取消锁定' : '锁定槽位'}">${locked ? LOCK_ICON_SVG : UNLOCK_ICON_SVG}</button>
          </div>
        </div>
        <input class="slot-input" data-slot-input="${slot.id}" value="${escapeHtml(val)}" placeholder="—" ${enabled ? '' : 'disabled'}>
        <div class="slot-meta">${escapeHtml(metaText)}</div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.slot-card').forEach((card) => {
    const sid = card.dataset.slot;
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (appState.activeSlotId !== sid) {
        appState.activeSlotId = sid;
        appState.searchQuery = '';
        $('#picker-search').value = '';
        resetRenderLimits();
        persistPrefs();
        renderSlotStrip();
        renderPicker();
      }
    });
  });

  container.querySelectorAll('[data-act="lock"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const sid = btn.closest('.slot-card').dataset.slot;
      locks[sid] = !locks[sid];
      persistPrefs();
      renderSlotStrip();
    });
  });

  container.querySelectorAll('[data-act="toggle"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const sid = btn.closest('.slot-card').dataset.slot;
      const cur = isSlotEnabled(rs, sid, st);
      st[slotEnableKey(sid)] = !cur;
      persistPrefs();
      renderSlotStrip();
      renderPicker();
      renderPreviewAndArchive();
    });
  });

  container.querySelectorAll('[data-slot-input]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const sid = inp.dataset.slotInput;
      st[sid] = inp.value;
      persistPrefs();
      const metaEl = inp.closest('.slot-card').querySelector('.slot-meta');
      const slotDef = rs.slots.find((s) => s.id === sid);
      const info = slotDef ? inspectSlotChars(slotDef, inp.value) : inspectText(index, inp.value);
      metaEl.textContent = info.length ? info.map((x) => `${x.p[0]}${x.wx ? '·' + x.wx : ''}`).join(' ') : '';
      if (inp.value.length === 1) inspectCharInFooter(inp.value);
      renderPreviewAndArchive();
      if (appState.activeSlotId === 'zi' && (sid === 'ming1' || sid === 'ming2')) {
        renderPicker({ preserveScroll: true });
      } else if (sid === appState.activeSlotId) {
        syncPickerSelectionState(sid, inp.value);
      }
    });
  });
}

function syncPickerSelectionState(slotId, value) {
  if (appState.workMode !== 'personal' || slotId !== appState.activeSlotId) return;
  const body = $('#picker-body');
  if (!body) return;
  const target = String(value || '').trim();
  body.querySelectorAll('.char-tile[data-char]').forEach((el) => {
    el.classList.toggle('selected', Boolean(target && el.dataset.char === target));
  });
  body.querySelectorAll('.zi-card[data-zi]').forEach((el) => {
    el.classList.toggle('selected', Boolean(target && el.dataset.zi === target));
  });
  body.querySelectorAll('.zi-card[data-val]').forEach((el) => {
    el.classList.toggle('selected', Boolean(target && el.dataset.val === target));
  });
}

function getCardBadgeClass(item) {
  if (item.wxBadge) return `badge badge-wx-${escapeHtml(item.wxBadge)}`;
  if (item.badgeTone) return `badge badge-tone-${escapeHtml(item.badgeTone)}`;
  return 'badge';
}

function renderCardMetaHtml(item) {
  const parts = [];
  if (item.pinyin) parts.push(`<span class="mono">${escapeHtml(item.pinyin)}</span>`);
  if (item.subTag) parts.push(`<span class="zi-sub-pill">${escapeHtml(item.subTag)}</span>`);
  if (item.wx) parts.push(`<span class="wx-tag wx-${escapeHtml(item.wx)}">${escapeHtml(item.wx)}</span>`);
  if (item.radical) parts.push(`<span>${escapeHtml(item.radical)}部</span>`);
  if (item.pz) parts.push(`<span>${escapeHtml(item.pz)}</span>`);
  if (parts.length) return `<div class="zi-meta">${parts.join('<span class="muted">·</span>')}</div>`;
  if (item.sub) return `<div class="zi-meta">${escapeHtml(item.sub)}</div>`;
  return '';
}

function renderZiCardList(items, { selectedVal = '', useZiData = false } = {}) {
  const target = String(selectedVal || '').trim();
  return `<div class="zi-list">${items.map((item) => {
    const val = useZiData ? item.zi : item.value;
    const title = useZiData ? item.zi : item.title;
    const badgeText = useZiData ? item.typeLabel : (item.badge || '');
    const reasonText = useZiData ? (item.reason || '') : (item.detail || '');
    const selected = Boolean(target && target === val);
    const dataAttrs = useZiData
      ? `data-zi="${escapeHtml(val)}" data-reason="${escapeHtml(`${badgeText}：${reasonText}`)}"`
      : `data-val="${escapeHtml(val)}"`;
    return `
      <button type="button" class="zi-card ${item.featured ? 'featured' : ''} ${selected ? 'selected' : ''}" ${dataAttrs}>
        <div class="zi-card-head">
          <span class="zi-word">${escapeHtml(title)}</span>
          ${badgeText ? `<span class="${getCardBadgeClass(item)}">${escapeHtml(badgeText)}</span>` : ''}
        </div>
        ${renderCardMetaHtml(item)}
        ${reasonText ? `<div class="zi-reason">${escapeHtml(reasonText)}</div>` : ''}
      </button>
    `;
  }).join('')}</div>`;
}

// ── 分页展开辅助 ──

function renderExpandBar(shownCount, totalCount, key, step = 240) {
  if (shownCount >= totalCount) return '';
  return `
    <div class="load-more-bar">
      <span class="muted tabular">已显示 ${shownCount} / ${totalCount} 项</span>
      <div class="toolbar-btns">
        <button type="button" class="btn-chip" data-more="${key}" data-step="${step}">再加载 ${Math.min(step, totalCount - shownCount)} 项</button>
        <button type="button" class="btn btn-tonal btn-sm" data-more-all="${key}" data-total="${totalCount}">展开全部</button>
      </div>
    </div>
  `;
}

function bindExpandBar(container) {
  container.querySelectorAll('[data-more]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.more;
      const step = Number(btn.dataset.step) || 240;
      appState.limits[k] = (appState.limits[k] || 180) + step;
      renderPicker({ preserveScroll: true });
    });
  });
  container.querySelectorAll('[data-more-all]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.moreAll;
      appState.limits[k] = Number(btn.dataset.total) || 99999;
      renderPicker({ preserveScroll: true });
    });
  });
}

// ── 渲染：个人模式智能选取面板 ──

function renderPicker({ preserveScroll = false } = {}) {
  if (appState.workMode !== 'personal') return;
  const bodyEl = $('#picker-body');
  const savedScrollTop = preserveScroll && bodyEl ? bodyEl.scrollTop : 0;
  const finishRender = () => {
    if (preserveScroll && bodyEl) bodyEl.scrollTop = savedScrollTop;
  };
  const rs = getCurrentRuleSet();
  const slot = rs.slots.find((s) => s.id === appState.activeSlotId) || rs.slots[0];
  const st = getCurrentSlotState();
  const clan = getActiveClan();
  const tabooChars = getMergedTabooChars();
  const gender = appState.charGender;

  $('#picker-title').textContent = `当前槽位：${slot.label}（${slot.help}）`;

  const isCharSlot = slot.kind === 'char';
  const isZiSlot = slot.kind === 'zi';
  const isSurnameSlot = slot.kind === 'surname' || slot.kind === 'surnameOrClan';

  $('#picker-mode-tabs').hidden = !isCharSlot;
  $('#surname-type-tabs').hidden = !isSurnameSlot;
  $('#zi-affix-bar').hidden = !isZiSlot;
  $('#classics-filter-bar').hidden = !(isCharSlot && appState.pickerMode === 'classics');

  const body = $('#picker-body');

  // 1. 古籍名句挑字视图
  if (isCharSlot && appState.pickerMode === 'classics') {
    const verses = searchClassics(index, {
      query: appState.searchQuery,
      book: appState.classicBook,
      limit: 60,
    });
    $('#picker-count').textContent = `检索到 ${verses.length} 句典籍名言`;
    if (!verses.length) {
      body.innerHTML = `<div class="muted">未检索到匹配的经典句子，请换个关键字或切换典籍范围。</div>`;
      return;
    }
    body.innerHTML = `<div class="verse-list">${verses.map((v) => `
      <div class="verse-item">
        <div class="verse-src">
          <span>《${escapeHtml(v.book)}》· ${escapeHtml(v.title)}</span>
          <button type="button" class="btn-mini" data-cite="${escapeHtml(`取自《${v.book}·${v.title}》：“${v.line}”`)}">记入考据</button>
        </div>
        <div class="verse-chars">${Array.from(v.line).map((ch) => {
          const code = ch.charCodeAt(0);
          if (code >= 0x4e00 && code <= 0x9fff) {
            return `<span class="verse-ch" data-vchar="${escapeHtml(ch)}" data-cite="${escapeHtml(`取自《${v.book}·${v.title}》：“${v.line}”`)}">${escapeHtml(ch)}</span>`;
          }
          return `<span class="verse-punct">${escapeHtml(ch)}</span>`;
        }).join('')}</div>
      </div>
    `).join('')}</div>`;

    body.querySelectorAll('.verse-ch').forEach((el) => {
      el.addEventListener('mouseenter', () => inspectCharInFooter(el.dataset.vchar));
      el.addEventListener('click', () => {
        const ch = el.dataset.vchar;
        st[slot.id] = ch;
        st[slotEnableKey(slot.id)] = true;
        if (el.dataset.cite && !appState.originNote.includes(el.dataset.cite)) {
          appState.originNote = appState.originNote ? `${appState.originNote}\n${el.dataset.cite}` : el.dataset.cite;
          $('#input-origin-note').value = appState.originNote;
        }
        persistPrefs();
        inspectCharInFooter(ch);
        renderSlotStrip();
        renderPreviewAndArchive();
      });
    });

    body.querySelectorAll('[data-cite]').forEach((btn) => {
      if (!btn.classList.contains('btn-mini')) return;
      btn.addEventListener('click', () => {
        const c = btn.dataset.cite;
        appState.originNote = appState.originNote ? `${appState.originNote}\n${c}` : c;
        $('#input-origin-note').value = appState.originNote;
        showToast('已将该古籍出处填入右侧考据草稿');
      });
    });
    return;
  }

  // 2. 「取字」联动面板
  if (isZiSlot) {
    renderZiAffixPills(gender);
    const res = deriveZiCandidates(index, st, {
      ruleSet: rs,
      gender,
      prefix: appState.ziPrefix,
      suffix: appState.ziSuffix,
      expanded: appState.ziExpanded,
      tabooChars,
    });
    const q = appState.searchQuery.trim().toLowerCase();
    const filterList = (arr) => q ? arr.filter((x) => `${x.zi}${x.reason}${x.pinyin}`.toLowerCase().includes(q)) : arr;
    const sections = [
      { title: '典故与词句对举', items: filterList(res.allusion) },
      { title: '同义互训', items: filterList(res.synonym) },
      { title: '反义相成（谦退自警）', items: filterList(res.antonym) },
      { title: '先秦诗文同句共现', items: filterList(res.fromClassics || res.classics) },
    ];
    const derivedTotal = sections.reduce((acc, s) => acc + s.items.length, 0);

    const genNum = Number($('#input-gen').value) || 1;
    const freeAll = buildFreeZiCandidates(index, st, {
      ...appState.filters,
      generationNum: genNum,
    }, {
      ruleSet: rs,
      boundClan: clan,
      prefix: appState.ziPrefix,
      suffix: appState.ziSuffix,
      tabooChars,
      search: appState.searchQuery,
    });
    const freeShown = freeAll.slice(0, appState.limits.ziFree);

    const mingStr = (st.ming1 || '') + (isSlotEnabled(rs, 'ming2', st) ? (st.ming2 || '') : '');
    $('#picker-count').textContent = `关联推导 ${derivedTotal} 项 · 全字库可缀字 ${freeAll.length} 项（名：${mingStr || '未定'}）`;

    const curZiVal = st.zi || '';
    const renderZiCards = (items) => renderZiCardList(items, { selectedVal: curZiVal, useZiData: true });

    const derivedHtml = derivedTotal
      ? sections.filter((s) => s.items.length).map((sec) => `
          <div class="picker-section-title"><span>${sec.title}</span><span class="muted tabular">${sec.items.length}</span></div>
          ${renderZiCards(sec.items)}
        `).join('')
      : `<div class="muted">先在「名」槽位填入汉字，上方将按典故/同义/反义自动推导表字；也可直接在下方全字库中自由缀字。</div>`;

    const expandDerivedBtn = !appState.ziExpanded && mingStr
      ? `<div class="load-more-bar"><span class="muted">希望查看更多同义、反义或典籍共现配字？</span><button type="button" id="btn-expand-zi" class="btn btn-tonal btn-sm">展开全部关联推导</button></div>`
      : '';

    const freeHtml = `
      <div class="picker-section-title"><span>全字库自由缀字（随前缀「${escapeHtml(appState.ziPrefix || '无')}」/后缀及左侧筛选实时拼合）</span><span class="muted tabular">${freeShown.length} / ${freeAll.length}</span></div>
      ${freeShown.length ? renderZiCards(freeShown) : `<div class="muted">无匹配汉字，可调整左侧筛选或搜索单字。</div>`}
      ${renderExpandBar(freeShown.length, freeAll.length, 'ziFree', 180)}
    `;

    body.innerHTML = derivedHtml + expandDerivedBtn + freeHtml;
    bindExpandBar(body);
    $('#btn-expand-zi')?.addEventListener('click', () => {
      appState.ziExpanded = true;
      renderPicker({ preserveScroll: true });
    });

    body.querySelectorAll('.zi-card').forEach((card) => {
      card.addEventListener('click', () => {
        st.zi = card.dataset.zi;
        appState.originNote = card.dataset.reason;
        $('#input-origin-note').value = appState.originNote;
        persistPrefs();
        inspectCharInFooter(Array.from(card.dataset.zi).pop());
        renderSlotStrip();
        syncPickerSelectionState('zi', st.zi);
        renderPreviewAndArchive();
      });
    });
    finishRender();
    return;
  }

  // 3. 汉字网格视图（名1 / 名2）
  if (isCharSlot) {
    const genNum = Number($('#input-gen').value) || 1;
    const list = filterCandidates(index, slot.id, slot.kind, st, {
      ...appState.filters,
      tabooChars,
      search: appState.searchQuery,
      generationNum: genNum,
    }, clan);

    const shown = list.slice(0, appState.limits.char);
    $('#picker-count').textContent = `符合条件 ${list.length} 字${list.length > shown.length ? `（已展示 ${shown.length} 字，下方可展开）` : ''}`;

    if (!shown.length) {
      body.innerHTML = `<div class="muted">当前过滤条件过严（或触及避讳字），未命中候选字。请尝试放宽五行/部首/生僻度条件。</div>`;
      finishRender();
      return;
    }

    const curVal = st[slot.id] || '';
    body.innerHTML = `<div class="char-grid">${shown.map((ch) => `
      <button type="button" class="char-tile ${curVal === ch.c ? 'selected' : ''}" data-char="${escapeHtml(ch.c)}">
        <div class="tile-top">
          <span class="tile-glyph">${escapeHtml(ch.c)}</span>
          <span class="tile-py">${escapeHtml(ch.p[0])}</span>
        </div>
        <div class="tile-meta">
          <span class="wx-tag wx-${escapeHtml(ch.wx)}">${escapeHtml(ch.wx)}</span>
          <span>${escapeHtml(ch.r || '—')}部</span>
          <span>${escapeHtml(ch.pz)}${ch.rs ? '·入' : ''}</span>
        </div>
        <div class="tile-gloss" title="${escapeHtml(ch.g)}">${escapeHtml(ch.g)}</div>
      </button>
    `).join('')}</div>${renderExpandBar(shown.length, list.length, 'char', 240)}`;
    bindExpandBar(body);

    body.querySelectorAll('.char-tile').forEach((tile) => {
      tile.addEventListener('mouseenter', () => inspectCharInFooter(tile.dataset.char));
      tile.addEventListener('click', () => {
        const c = tile.dataset.char;
        st[slot.id] = c;
        st[slotEnableKey(slot.id)] = true;
        persistPrefs();
        inspectCharInFooter(c);
        renderSlotStrip();
        syncPickerSelectionState(slot.id, c);
        renderPreviewAndArchive();
      });
    });
    finishRender();
    return;
  }

  // 4. 姓 / 氏 / 商周构件 / 字辈 / 行第 / 别号
  const candidates = filterCandidates(index, slot.id, slot.kind, st, {
    ...appState.filters,
    gender: (slot.kind === 'shangPre' || slot.kind === 'stem') ? appState.charGender : appState.filters.gender,
    tabooChars,
    search: appState.searchQuery,
    surnameType: appState.surnameType,
    generationNum: Number($('#input-gen').value) || 1,
  }, clan);

  const curSlotVal = st[slot.id] || '';
  const renderGroupTiles = (items) => renderZiCardList(items, { selectedVal: curSlotVal, useZiData: false });

  if (slot.kind === 'text') {
    $('#picker-count').textContent = '点击体例快速填入，或上方自拟';
    body.innerHTML = candidates.length
      ? `<div class="picker-section-title"><span>常见文人 / 隐逸别号体例参考</span><span class="muted tabular">${candidates.length}</span></div>${renderGroupTiles(candidates)}`
      : `<div class="muted">没有匹配预设体例，请于上方槽位直接输入别号或调整搜索词。</div>`;
  } else if (slot.kind === 'zibei') {
    const featured = candidates.filter((x) => x.featured);
    const pool = candidates.filter((x) => !x.featured);
    const poolShown = pool.slice(0, appState.limits.zibei);
    $('#picker-count').textContent = `推荐字辈 ${featured.length} 字 · 全字库可用 ${pool.length} 字`;
    body.innerHTML = `
      ${featured.length ? `<div class="picker-section-title"><span>${clan?.zibeiPoem ? '绑定宗族字辈诗' : '名门常用字辈推荐'}</span><span class="muted tabular">${featured.length}</span></div>${renderGroupTiles(featured)}` : ''}
      <div class="picker-section-title"><span>自选全部字池（已受左侧筛选与避讳约束，支持搜 8,188 单字）</span><span class="muted tabular">${poolShown.length} / ${pool.length}</span></div>
      ${poolShown.length ? renderGroupTiles(poolShown) : `<div class="muted">当前过滤下无额外单字。</div>`}
      ${renderExpandBar(poolShown.length, pool.length, 'zibei', 240)}
    `;
    bindExpandBar(body);
  } else if (slot.kind === 'shi' && st.xing) {
    const featured = candidates.filter((x) => x.featured);
    const others = candidates.filter((x) => !x.featured);
    $('#picker-count').textContent = `共 ${candidates.length} 项可选`;
    body.innerHTML = `
      ${featured.length ? `<div class="picker-section-title"><span>「${escapeHtml(st.xing)}姓」传统衍生氏族</span><span class="muted tabular">${featured.length}</span></div>${renderGroupTiles(featured)}` : ''}
      <div class="picker-section-title"><span>其他先秦氏族</span><span class="muted tabular">${others.length}</span></div>
      ${renderGroupTiles(others)}
    `;
  } else {
    const limitKey = isSurnameSlot ? 'surname' : null;
    const shown = limitKey ? candidates.slice(0, appState.limits[limitKey]) : candidates;
    $('#picker-count').textContent = `共 ${candidates.length} 项可选`;
    body.innerHTML = (shown.length
      ? renderGroupTiles(shown)
      : `<div class="muted">没有匹配项目，请调整搜索词或直接于上方槽位手输。</div>`)
      + (limitKey ? renderExpandBar(shown.length, candidates.length, limitKey, 240) : '');
    if (limitKey) bindExpandBar(body);
  }

  body.querySelectorAll('.zi-card').forEach((card) => {
    const val = card.dataset.val;
    if (val && val.length === 1) {
      card.addEventListener('mouseenter', () => inspectCharInFooter(val));
    }
    card.addEventListener('click', () => {
      st[slot.id] = val;
      st[slotEnableKey(slot.id)] = true;
      persistPrefs();
      if (val && val.length === 1) inspectCharInFooter(val);
      renderSlotStrip();
      syncPickerSelectionState(slot.id, val);
      renderClanRuleBox();
      renderPreviewAndArchive();
    });
  });
  finishRender();
}

function renderZiAffixPills(gender) {
  const key = gender === '女' ? 'female' : 'male';
  const prefixes = index.ziRelations.prefixes?.[key] || [];
  const suffixes = index.ziRelations.suffixes?.[key] || [];

  $('#zi-prefix-pills').innerHTML = prefixes.map((p) => `
    <button type="button" class="pill ${appState.ziPrefix === p.prefix ? 'active' : ''}" data-pfx="${escapeHtml(p.prefix)}" title="${escapeHtml(p.note)}">${escapeHtml(p.prefix || '无')}</button>
  `).join('');
  $('#zi-prefix-pills').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.ziPrefix = btn.dataset.pfx;
      persistPrefs();
      renderPicker();
    });
  });

  $('#zi-suffix-pills').innerHTML = suffixes.map((s) => `
    <button type="button" class="pill ${appState.ziSuffix === s.suffix ? 'active' : ''}" data-sfx="${escapeHtml(s.suffix)}" title="${escapeHtml(s.label)}">${escapeHtml(s.suffix || '无')}</button>
  `).join('');
  $('#zi-suffix-pills').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.ziSuffix = btn.dataset.sfx;
      persistPrefs();
      renderPicker();
    });
  });
}

function clearCharInspector() {
  appState.inspectedChar = '';
  const el = $('#char-inspector');
  if (el) {
    el.innerHTML = `<div class="inspector-empty muted">点击或悬停任意候选汉字，在此查看完整释义、音韵平仄与先秦古籍出处。</div>`;
  }
}

function inspectCharInFooter(ch) {
  if (!ch || ch.length !== 1) return;
  appState.inspectedChar = ch;
  const info = inspectChar(index, ch);
  const quotes = searchClassics(index, { char: ch, limit: 3 });

  $('#char-inspector').innerHTML = `
    <div class="insp-head">
      <span class="insp-glyph">${escapeHtml(info.c)}</span>
      <span class="mono">${escapeHtml(info.p.join(' / '))}</span>
      <span class="badge wx-${escapeHtml(info.wx)}">${escapeHtml(info.wx || '—')}行</span>
      <span class="badge">${escapeHtml(info.r || '—')}部 · ${info.s || '?'}画</span>
      <span class="badge">${escapeHtml(info.pz)}${info.rs ? ' · 古入声' : ''}</span>
      <span>${escapeHtml(info.g)}</span>
    </div>
    ${quotes.length ? `<div class="insp-quotes">${quotes.map((q) => `
      <div class="insp-quote">《${escapeHtml(q.book)}·${escapeHtml(q.title)}》：“${escapeHtml(q.line)}”</div>
    `).join('')}</div>` : ''}
  `;
}

// ── 渲染：个人模式右侧名片与归档速览 ──

function buildCurrentRecord() {
  const rs = getCurrentRuleSet();
  const st = getCurrentSlotState();
  const composed = rs.compose(st, index);
  const tabooChars = getMergedTabooChars();
  const usedNames = getUsedNamesSet();
  const diag = analyzeNameProsody(index, rs.id, st, composed, { tabooChars, usedNames });
  const clan = getActiveClan();
  const wv = getActiveWorldview();

  return {
    ruleSetId: rs.id,
    ruleSetName: rs.name,
    worldviewId: wv?.id || '',
    clanId: clan?.id || '',
    clanName: clan?.name || '',
    gender: appState.charGender,
    age: $('#input-char-age')?.value.trim() || '',
    generation: Number($('#input-gen').value) || 1,
    parentId: $('#sel-parent-char').value || '',
    displayName: composed.displayName,
    ming: composed.ming,
    formalRecord: composed.formalRecord,
    forms: composed.forms,
    ritualNotes: composed.ritualNotes,
    pinyinLine: diag.pinyinLine,
    pingzePattern: diag.pingzePattern,
    tonePattern: diag.tonePattern,
    diag,
    originNote: $('#input-origin-note').value.trim(),
    notes: $('#input-char-notes').value.trim(),
    state: structuredClone(st),
  };
}

function renderPreviewAndArchive() {
  const rec = buildCurrentRecord();
  $('#preview-name').textContent = rec.displayName || '待选取';
  const previewAgeEl = $('#preview-age');
  const ageText = formatAgeLabel(rec.age);
  if (previewAgeEl) {
    previewAgeEl.textContent = ageText;
    previewAgeEl.hidden = !ageText;
  }
  $('#preview-formal').textContent = rec.formalRecord || '';
  $('#preview-pinyin').textContent = rec.diag.pinyinLine || '—';
  $('#preview-pz').textContent = rec.diag.pingzePattern ? `${rec.diag.pingzePattern} (${rec.diag.tonePattern})` : '—';

  $('#preview-forms').innerHTML = rec.forms.map((f) => `
    <div class="form-line" title="${escapeHtml(f.note)}">
      <span class="muted">${escapeHtml(f.label)}</span>
      <strong>${escapeHtml(f.value)}</strong>
    </div>
  `).join('');

  const diags = [
    ...rec.diag.warnings.map((w) => ({ cls: w.level === 'error' ? 'diag-error' : 'diag-warn', msg: w.message })),
    ...rec.ritualNotes.map((n) => ({ cls: 'diag-tip', msg: n })),
    ...rec.diag.tips.map((t) => ({ cls: 'diag-tip', msg: t })),
  ];
  $('#preview-diagnostics').innerHTML = diags.map((d) => `<div class="diag ${d.cls}">${escapeHtml(d.msg)}</div>`).join('');

  renderTaskBanner();
  renderRosterMini();
  renderBasket();
}

function renderParentOptions() {
  const sel = $('#sel-parent-char');
  const prev = sel.value;
  const clan = getActiveClan();
  const pool = clan ? getScopedCharacters(clan.id) : getScopedCharacters(null);
  sel.innerHTML = `<option value="">（始祖/无）</option>` + pool
    .map((c) => `<option value="${c.id}" ${c.id === prev ? 'selected' : ''}>第${c.generation || 1}代 · ${escapeHtml(c.displayName)}</option>`)
    .join('');
}

function renderRosterMini() {
  const clan = getActiveClan();
  const q = appState.rosterFilter.trim().toLowerCase();
  let list = clan ? getScopedCharacters(clan.id) : getScopedCharacters(null);
  if (q) {
    list = list.filter((c) => `${c.displayName}${c.formalRecord}${c.notes}${c.originNote}`.toLowerCase().includes(q));
  }
  $('#roster-count').textContent = String(list.length);

  const el = $('#roster-list');
  if (!list.length) {
    el.innerHTML = `<div class="muted">当前范围暂无已存人物。配好名与字后点「存入家族名录」，或切到顶部「家族谱系」直接建族谱。</div>`;
    return;
  }

  el.innerHTML = list.map((c) => {
    const ageText = formatAgeLabel(c.age);
    return `
    <div class="roster-item">
      <div class="roster-item-head">
        <span class="roster-name" data-load-char="${c.id}" title="点击回填到槽位编辑">${escapeHtml(c.displayName)}</span>
        <div class="toolbar-btns">
          <span class="badge">第${c.generation || 1}代</span>
          <span class="badge">${escapeHtml(c.gender || '男')}${ageText ? '·' + escapeHtml(ageText) : ''}</span>
          <button type="button" class="btn-mini" data-copy-char="${c.id}">复制</button>
          <button type="button" class="btn-mini" data-del-char="${c.id}">删</button>
        </div>
      </div>
      <div class="muted">${escapeHtml(c.formalRecord || '')}${c.notes ? ' · ' + escapeHtml(c.notes) : ''}</div>
    </div>
  `;
  }).join('');

  el.querySelectorAll('[data-load-char]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = dbData.characters.find((x) => x.id === btn.dataset.loadChar);
      if (c) launchPersonalEditForCharacter(c);
    });
  });

  el.querySelectorAll('[data-copy-char]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const c = dbData.characters.find((x) => x.id === btn.dataset.copyChar);
      if (c && await copyText(formatRoleCardMarkdown(c))) showToast(`已复制「${c.displayName}」Markdown`);
    });
  });

  el.querySelectorAll('[data-del-char]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await storage.deleteCharacter(btn.dataset.delChar);
      dbData = await storage.listAll();
      renderAll();
      showToast('已从名录移除');
    });
  });
}

function renderBasket() {
  $('#basket-count').textContent = String(appState.basket.length);
  const el = $('#basket-list');
  if (!appState.basket.length) {
    el.innerHTML = `<div class="muted">草稿篮为空。锁定姓/氏/字辈后，连续挑字并点「加入草稿篮」，即可并列对比同辈兄弟姐妹。</div>`;
    return;
  }
  el.innerHTML = appState.basket.map((b, i) => {
    const bAge = formatAgeLabel(b.age);
    return `
    <div class="basket-item">
      <div class="roster-item-head">
        <span class="roster-name" data-b-load="${i}">${escapeHtml(b.displayName)}</span>
        <div class="toolbar-btns">
          ${bAge ? `<span class="badge">${escapeHtml(bAge)}</span>` : ''}
          <span class="mono muted">${escapeHtml(b.pingzePattern || '')}</span>
          <button type="button" class="btn-mini" data-b-del="${i}">移除</button>
        </div>
      </div>
      <div class="muted">${escapeHtml(b.formalRecord)} · ${escapeHtml(b.pinyinLine)}</div>
    </div>
  `;
  }).join('');

  el.querySelectorAll('[data-b-load]').forEach((sp) => {
    sp.addEventListener('click', () => {
      const item = appState.basket[Number(sp.dataset.bLoad)];
      if (!item) return;
      const eraId = eraFromRuleSetId(item.ruleSetId);
      const charGender = item.gender ? (item.gender === '女' ? '女' : '男') : (item.ruleSetId === 'zhou_female' ? '女' : '男');
      applyEraAndCharGender(eraId, charGender);
      appState.stateByRuleSet[appState.activeRuleSetId] = structuredClone(item.state || {});
      appState.originNote = item.originNote || '';
      $('#input-origin-note').value = appState.originNote;
      $('#input-char-age').value = item.age || '';
      persistPrefs();
      renderAll();
    });
  });

  el.querySelectorAll('[data-b-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.basket.splice(Number(btn.dataset.bDel), 1);
      persistPrefs();
      renderBasket();
    });
  });
}

// ── 家族谱系模式：互动树 + 原地宗族编辑 + 跳个人模式起名（方式 A 主 + 占位辅） ──

function launchPersonalAddForFamily({ clan, parent = null, generation = 1, gender = appState.charGender }) {
  const wv = getActiveWorldview();
  const targetEra = wv ? wv.era : appState.activeEraId;
  const charGender = gender === '女' ? '女' : '男';
  applyEraAndCharGender(targetEra, charGender);

  appState.activeClanId = clan?.id || '';
  appState.pendingTask = parent
    ? {
        type: 'add_child',
        clanId: clan?.id || '',
        parentId: parent.id,
        parentName: parent.displayName,
        generation,
        gender: charGender,
      }
    : {
        type: 'add_gen',
        clanId: clan?.id || '',
        parentId: '',
        parentName: '',
        generation,
        gender: charGender,
      };

  // 清空未锁定姓名位并自动带入家族姓氏/字辈
  const rs = getCurrentRuleSet();
  const st = getCurrentSlotState();
  const locks = getCurrentLocks();
  for (const s of rs.slots) {
    if (!locks[s.id]) st[s.id] = '';
  }
  if (clan) applyClanBindingToSlots(clan, generation);

  appState.originNote = '';
  $('#input-origin-note').value = '';
  $('#input-char-notes').value = '';
  $('#input-char-age').value = '';
  $('#input-gen').value = String(generation);

  appState.activeSlotId = rs.slots.find((s) => s.kind === 'char')?.id || rs.slots[0].id;
  appState.workMode = 'personal';
  appState.filtersCollapsed = false;
  clearCharInspector();
  resetRenderLimits();
  persistPrefs();
  renderAll();
  // 在 renderParentOptions 刷新后绑定 parentId
  $('#sel-parent-char').value = parent?.id || '';
}

function launchPersonalAddForSpouse({ partner, role = '配偶', gender = '女', age = '' }) {
  const wv = getActiveWorldview();
  const targetEra = wv ? wv.era : appState.activeEraId;
  const charGender = gender === '女' ? '女' : '男';
  applyEraAndCharGender(targetEra, charGender);

  const returnClanId = appState.activeClanId;
  appState.activeClanId = '';
  appState.pendingTask = {
    type: 'add_spouse',
    partnerId: partner.id,
    partnerName: partner.displayName,
    returnClanId,
    role: role || '配偶',
    clanId: '',
    generation: partner.generation || 1,
    gender: charGender,
  };

  const rs = getCurrentRuleSet();
  const st = getCurrentSlotState();
  const locks = getCurrentLocks();
  for (const s of rs.slots) {
    if (!locks[s.id]) st[s.id] = '';
  }

  appState.originNote = `${partner.displayName}之${role || '配偶'}`;
  $('#input-origin-note').value = appState.originNote;
  $('#input-char-notes').value = `${role || '配偶'}`;
  $('#input-char-age').value = age || '';
  $('#input-gen').value = String(partner.generation || 1);

  appState.activeSlotId = rs.slots.find((s) => s.kind === 'char')?.id || rs.slots[0].id;
  appState.workMode = 'personal';
  appState.filtersCollapsed = false;
  clearCharInspector();
  resetRenderLimits();
  persistPrefs();
  renderAll();
  $('#sel-parent-char').value = '';
}

function launchPersonalEditForCharacter(charRec) {
  const eraId = eraFromRuleSetId(charRec.ruleSetId || resolveRuleSetForEra(appState.activeEraId));
  const charGender = charRec.gender ? (charRec.gender === '女' ? '女' : '男') : (charRec.ruleSetId === 'zhou_female' ? '女' : '男');
  const returnClanId = appState.activeClanId;
  applyEraAndCharGender(eraId, charGender);

  appState.activeClanId = charRec.clanId || '';
  appState.pendingTask = {
    type: 'edit_char',
    charId: charRec.id,
    clanId: charRec.clanId || '',
    returnClanId,
    originalName: charRec.displayName,
  };

  if (!charRec.isPlaceholder && charRec.state && Object.keys(charRec.state).length) {
    appState.stateByRuleSet[appState.activeRuleSetId] = structuredClone(charRec.state);
  } else {
    const rsNow = getCurrentRuleSet();
    const stNow = getCurrentSlotState();
    for (const s of rsNow.slots) stNow[s.id] = '';
    const clan = dbData.clans.find((c) => c.id === charRec.clanId);
    if (clan) applyClanBindingToSlots(clan, charRec.generation || 1);
  }

  appState.originNote = charRec.originNote || '';
  $('#input-origin-note').value = appState.originNote;
  $('#input-char-notes').value = charRec.notes || '';
  $('#input-char-age').value = charRec.age || '';
  $('#input-gen').value = String(charRec.generation || 1);

  appState.activeSlotId = getCurrentRuleSet().slots.find((s) => s.kind === 'char')?.id || 'ming1';
  appState.workMode = 'personal';
  appState.filtersCollapsed = false;
  const stNow = getCurrentSlotState();
  if (stNow[appState.activeSlotId]?.length === 1) inspectCharInFooter(stNow[appState.activeSlotId]);
  else clearCharInspector();
  resetRenderLimits();
  persistPrefs();
  renderAll();
  $('#sel-parent-char').value = charRec.parentId || '';
}

function renderFamilyMode() {
  if (appState.workMode !== 'family') return;

  const wv = getActiveWorldview();
  const scopedClans = getScopedClans();
  if (appState.activeClanId && !scopedClans.some((c) => c.id === appState.activeClanId)) {
    appState.activeClanId = scopedClans[0]?.id || '';
  }
  const clan = getActiveClan();

  // 1. 右侧：宗族切换列表
  $('#family-list-heading').textContent = wv ? `「${wv.name}」下属宗族 (${scopedClans.length})` : `未归属世界观的通用宗族 (${scopedClans.length})`;
  const clanListEl = $('#family-clan-list');
  if (!scopedClans.length) {
    clanListEl.innerHTML = `<div class="muted">当前世界观下尚无宗族。点击右上角「＋ 新建宗族」，或在下方直接填写保存。</div>`;
  } else {
    clanListEl.innerHTML = scopedClans.map((c) => {
      const cnt = dbData.characters.filter((ch) => ch.clanId === c.id).length;
      const ident = [c.xing ? `姓${c.xing}` : '', c.shi ? `氏${c.shi}` : ''].filter(Boolean).join('·') || '未设姓氏';
      return `
        <button type="button" class="clan-switcher-item ${clan && c.id === clan.id ? 'active' : ''}" data-fclan="${c.id}">
          <div>
            <strong>${escapeHtml(c.name)}</strong>
            <div class="muted">${escapeHtml(ident)}${c.zibeiPoem ? ' · 字辈诗' : (c.implicitRule?.type === 'radical' ? ` · 同${c.implicitRule.value}旁` : (c.implicitRule?.type === 'wuxing_cycle' ? ' · 五行轮转' : ''))}</div>
          </div>
          <span class="badge">${cnt} 人</span>
        </button>
      `;
    }).join('');

    clanListEl.querySelectorAll('[data-fclan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.activeClanId = btn.dataset.fclan;
        appState.selectedTreeCharId = '';
        appState.inlinePhTarget = null;
        persistPrefs();
        renderFamilyMode();
      });
    });
  }

  // 2. 右侧：当前宗族规则表单填充
  populateClanEditorForm(clan);

  // 3. 中间：交互式族谱（列表 / 竖向树 / 横向树 三视图共用）
  const treeTitle = $('#family-tree-title');
  const treeStats = $('#family-tree-stats');
  const treeMeta = $('#family-tree-meta');
  const ribbon = $('#family-gen-ribbon');
  const toolbar = $('#tree-view-toolbar');
  const canvas = $('#family-tree-canvas');

  $('#family-view-tabs')?.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.fview === appState.familyViewMode);
  });

  if (!clan) {
    treeTitle.textContent = '尚未选定宗族';
    treeStats.textContent = '0 代 · 0 人';
    treeMeta.textContent = '请在右侧「新建宗族」设定姓氏、字辈诗或隐性辈分，再开始编排世系树。';
    ribbon.hidden = true;
    toolbar.hidden = true;
    canvas.classList.remove('is-graph');
    $('#btn-tree-add-root-pick').disabled = true;
    $('#btn-tree-add-root-ph').disabled = true;
    $('#btn-tree-export-md').disabled = true;
    canvas.innerHTML = `<div class="muted" style="padding:14px;">建立宗族后，可在此用「列表 / 竖向树 / 横向树」编排完整世系与夫妻联姻。</div>`;
    renderQuickCharEditor(null, null);
    return;
  }

  $('#btn-tree-add-root-pick').disabled = false;
  $('#btn-tree-add-root-ph').disabled = false;
  $('#btn-tree-export-md').disabled = false;

  const members = getScopedCharacters(clan.id);
  const forest = buildClanTreeForest(members, dbData.characters, dbData.clans, clan);
  const maxGen = members.reduce((m, c) => Math.max(m, c.generation || 1), 0);
  const spouseTotal = forest.inTreeSpouseIds.size;
  treeTitle.textContent = clan.name;
  treeStats.textContent = `${maxGen || 0} 代 · ${members.length} 人${spouseTotal ? ` (+${spouseTotal} 配偶)` : ''}`;
  const metaBits = [
    clan.xing ? `姓「${clan.xing}」` : '',
    clan.shi ? `氏「${clan.shi}」` : '',
    clan.zibeiPoem ? `字辈诗：${clan.zibeiPoem}` : '',
    clan.implicitRule?.type === 'radical' && clan.implicitRule.value ? `隐性辈分：同「${clan.implicitRule.value}」旁` : '',
    clan.implicitRule?.type === 'wuxing_cycle' ? `隐性辈分：五行相生（始于${clan.implicitRule.startWx || '木'}）` : '',
    clan.tabooChars ? `祖讳：${clan.tabooChars}` : '',
  ].filter(Boolean);
  treeMeta.textContent = metaBits.join('  ·  ') || '可在右侧补充本族姓氏、字辈诗或祖讳规则。';

  // 代次快捷横条
  const zibeiSeq = clan.zibeiPoem ? Array.from(clan.zibeiPoem.replace(/[\s，。、；！？]/g, '')) : [];
  const ribbonCount = Math.max(maxGen + 1, zibeiSeq.length, 4);
  ribbon.hidden = false;
  ribbon.innerHTML = `<span class="muted" style="white-space:nowrap;">按代次直添：</span>` + Array.from({ length: Math.min(ribbonCount, 10) }, (_, i) => {
    const g = i + 1;
    const fullHint = generationRuleHint(clan, g);
    const shortHint = zibeiSeq[i]
      ? zibeiSeq[i]
      : (clan.implicitRule?.type === 'wuxing_cycle' ? wuxingForGeneration(clan.implicitRule.startWx || '木', g) : '');
    return `<button type="button" class="gen-ribbon-chip" data-add-gen="${g}" title="带第 ${g} 代${fullHint ? '（' + escapeHtml(fullHint) + '）' : ''}约束跳个人模式选字">＋ 第${g}代${shortHint ? '·' + escapeHtml(shortHint) : ''}</button>`;
  }).join('');

  ribbon.querySelectorAll('[data-add-gen]').forEach((btn) => {
    btn.addEventListener('click', () => {
      launchPersonalAddForFamily({
        clan,
        parent: null,
        generation: Number(btn.dataset.addGen) || 1,
        gender: appState.charGender,
      });
    });
  });

  const isGraph = appState.familyViewMode === 'tree_tb' || appState.familyViewMode === 'tree_lr';
  toolbar.hidden = !isGraph;
  canvas.classList.toggle('is-graph', isGraph);

  const phHtml = renderInlinePlaceholderHTML(appState.inlinePhTarget?.parentId ?? null, appState.inlinePhTarget?.generation ?? null);
  const backfillHtml = renderBackfillSectionHTML(clan, forest, members);

  if (isGraph) {
    renderFamilyGraphView(canvas, clan, members, forest, appState.familyViewMode, phHtml, backfillHtml);
  } else {
    renderFamilyListView(canvas, clan, members, forest, backfillHtml);
  }

  bindFamilyCanvasEvents(canvas, clan, members, forest);

  // 工具栏选中节点快捷条（图谱模式下替代悬浮条，避免遮挡配偶卡或连线）
  const selBar = $('#tree-selection-actions');
  if (selBar) {
    const selObj = dbData.characters.find((c) => c.id === appState.selectedTreeCharId);
    if (!selObj) {
      selBar.innerHTML = `<span class="muted">拖拽空白处平移 · 点击人物或配偶节点编辑</span>`;
    } else {
      const canAddChild = selObj.clanId === clan.id;
      const otherClanBtn = selObj.clanId && selObj.clanId !== clan.id
        ? `<button type="button" class="btn-chip" data-tb-jump="${selObj.clanId}">查看母族</button>`
        : '';
      selBar.innerHTML = `
        <span class="badge badge-primary">${escapeHtml(selObj.displayName)}</span>
        ${canAddChild ? `<button type="button" class="btn btn-primary btn-sm" data-tb-addchild="${selObj.id}">＋ 选字添子女</button>` : ''}
        <button type="button" class="btn-chip" data-tb-spouse="${selObj.id}">＋ 配偶</button>
        ${canAddChild ? `<button type="button" class="btn-chip" data-tb-ph="${selObj.id}">＋ 占位</button>` : ''}
        <button type="button" class="btn-chip" data-tb-edit="${selObj.id}">去起名/改字</button>
        ${otherClanBtn}
      `;
      selBar.querySelector('[data-tb-addchild]')?.addEventListener('click', () => {
        launchPersonalAddForFamily({ clan, parent: selObj, generation: (selObj.generation || 1) + 1, gender: appState.charGender });
      });
      selBar.querySelector('[data-tb-spouse]')?.addEventListener('click', () => openSpouseDialog(selObj));
      selBar.querySelector('[data-tb-ph]')?.addEventListener('click', () => {
        appState.inlinePhTarget = { parentId: selObj.id, generation: (selObj.generation || 1) + 1 };
        renderFamilyMode();
        $('#iph-name')?.focus();
      });
      selBar.querySelector('[data-tb-edit]')?.addEventListener('click', () => launchPersonalEditForCharacter(selObj));
      selBar.querySelector('[data-tb-jump]')?.addEventListener('click', (e) => {
        appState.activeClanId = e.currentTarget.dataset.tbJump;
        persistPrefs();
        renderFamilyMode();
      });
    }
  }

  // 4. 右侧：选中人物快捷编辑卡（支持本族人物及画布上点选的独立/联姻配偶）
  const selectedChar = dbData.characters.find((c) => c.id === appState.selectedTreeCharId) || null;
  renderQuickCharEditor(selectedChar, clan);
}

function renderInlinePlaceholderHTML(parentId, generation) {
  const t = appState.inlinePhTarget;
  if (!t || t.parentId !== parentId || t.generation !== generation) return '';
  return `
    <form class="inline-ph-form" id="form-inline-ph">
      <span class="badge">第${generation}代占位</span>
      <input id="iph-name" placeholder="暂定称呼（如：嫡次子）" required autofocus>
      <select id="iph-gender">
        <option value="男">男</option>
        <option value="女">女</option>
      </select>
      <input id="iph-age" placeholder="年龄(选填)" style="width:88px;">
      <input id="iph-note" placeholder="简短备注（选填）">
      <button type="submit" class="btn btn-primary btn-sm">确定占位</button>
      <button type="button" id="btn-iph-cancel" class="btn-chip">取消</button>
    </form>
  `;
}

function renderBackfillSectionHTML(clan, forest, members) {
  // 排除已在本族树上作为独立配偶呈现的人物；把其它家族的独立配偶或散人暴露出来以便后建宗族“引用归宗”
  const candidates = getScopedCharacters('').filter((u) => !forest.inTreeSpouseIds.has(u.id));
  if (!candidates.length) return '';

  const maxG = Math.max(members.reduce((m, c) => Math.max(m, c.generation || 1), 1) + 1, 5);
  return `
    <div class="backfill-panel">
      <div class="tree-gen-banner" style="background:var(--md-surface-container);">
        <div class="tree-gen-banner-left">
          <span>可引用归入本族的同世界观独立人物 / 他族独立配偶 (${candidates.length})</span>
        </div>
        <span class="muted">先填的独立配偶，在新建母族后可点此归入世系（原婚姻关系自动保留）</span>
      </div>
      ${candidates.map((u) => {
        const spContext = (u.spouseLinks || []).map((l) => {
          const p = forest.allById.get(l.charId);
          if (!p) return '';
          const pClan = p.clanId ? forest.clanById.get(p.clanId)?.name : '';
          return `${pClan ? pClan + '·' : ''}${p.displayName}`;
        }).filter(Boolean).join('、');
        return `
          <div class="backfill-row">
            <div>
              <strong>${escapeHtml(u.displayName)}</strong>
              <span class="badge">${escapeHtml(u.gender)}${formatAgeLabel(u.age) ? ' · ' + escapeHtml(formatAgeLabel(u.age)) : ''}</span>
              ${spContext ? `<span class="badge badge-primary">现为「${escapeHtml(spContext)}」之独立配偶</span>` : `<span class="badge">独立散人</span>`}
              ${u.notes ? `<span class="muted"> · ${escapeHtml(u.notes)}</span>` : ''}
            </div>
            <div class="backfill-controls">
              <select data-bf-gen="${u.id}" title="归入后所在代次">
                ${Array.from({ length: maxG }, (_, i) => i + 1).map((g) => `<option value="${g}" ${(u.generation || 1) === g ? 'selected' : ''}>第 ${g} 代</option>`).join('')}
              </select>
              <select data-bf-parent="${u.id}" title="归入后所承父/母节点">
                <option value="">（设为始祖 / 无父母）</option>
                ${members.map((m) => `<option value="${m.id}">父/母：第${m.generation || 1}代 · ${escapeHtml(m.displayName)}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-primary btn-sm" data-t-assign="${u.id}">引用归入「${escapeHtml(clan.name)}」</button>
              <button type="button" class="btn-mini" data-t-del="${u.id}" title="彻底删除该人物">删</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderFamilyListView(canvas, clan, members, forest, backfillHtml) {
  const { roots, childrenMap, pairedSpousesMap, crossRefsMap } = forest;

  const renderSpouseChips = (nodeId) => {
    const items = [...(pairedSpousesMap.get(nodeId) || []), ...(crossRefsMap.get(nodeId) || [])];
    if (!items.length) return '';
    return `<div class="spouse-chip-row">${items.map((it) => {
      const cls = it.originType === 'cross_clan' ? 'is-cross' : (it.originType === 'standalone' ? 'is-standalone' : '');
      const ageText = formatAgeLabel(it.char.age);
      return `
        <button type="button" class="spouse-chip ${cls}" data-t-select="${it.char.id}" title="点击查看或编辑此配偶（可为其归宗或跳往所属家族）">
          <span class="spouse-chip-tag">${escapeHtml(it.role || '配偶')}</span>
          <strong>${escapeHtml(it.char.displayName)}</strong>
          ${ageText ? `<span class="muted">${escapeHtml(ageText)}</span>` : ''}
          <span class="muted">${escapeHtml(it.originLabel)}</span>
        </button>
      `;
    }).join('')}</div>`;
  };

  const renderNode = (node, visited = new Set()) => {
    if (visited.has(node.id)) return '';
    visited.add(node.id);
    const kids = (childrenMap.get(node.id) || []).filter((k) => !forest.absorbedSameClanSpouseIds.has(k.id));
    const selected = appState.selectedTreeCharId === node.id;
    const zi = node.state?.zi ? `字 ${node.state.zi}` : '';
    const nextGen = (node.generation || 1) + 1;
    const gHint = generationRuleHint(clan, node.generation || 1);
    const ageText = formatAgeLabel(node.age);

    return `
      <div class="tree-node-wrap">
        <div class="tree-node-card ${selected ? 'selected' : ''} ${node.isPlaceholder ? 'placeholder' : ''}" data-tnode="${node.id}">
          <div class="tree-node-main">
            <div class="tree-node-title">
              <span class="tree-node-name">${escapeHtml(node.displayName)}</span>
              ${zi ? `<span class="tree-node-zi">${escapeHtml(zi)}</span>` : ''}
              <span class="badge">第${node.generation || 1}代${gHint ? ' · ' + escapeHtml(gHint) : ''}</span>
              <span class="badge">${escapeHtml(node.gender || '男')}${ageText ? ' · ' + escapeHtml(ageText) : ''}</span>
              ${node.isPlaceholder ? `<span class="badge badge-primary">占位草稿</span>` : ''}
            </div>
            <div class="muted">${escapeHtml(node.formalRecord || '')}${node.notes ? ' · ' + escapeHtml(node.notes) : ''}</div>
            ${renderSpouseChips(node.id)}
          </div>
          <div class="tree-node-actions">
            <button type="button" class="btn btn-primary btn-sm" data-t-addchild="${node.id}" title="带父节点与第 ${nextGen} 代字辈/五行约束，跳个人模式选字">＋ 选字添子女</button>
            <button type="button" class="btn-chip" data-t-spouse="${node.id}" title="添加独立配偶或引用同世界观其他家族成员">＋ 配偶</button>
            <button type="button" class="btn-chip" data-t-ph="${node.id}" title="先在树上快速添一个占位子节点">＋ 占位</button>
            <button type="button" class="btn-chip" data-t-edit="${node.id}">去起名/改字</button>
            <button type="button" class="btn-mini" data-t-del="${node.id}" title="删除此人物">删</button>
          </div>
        </div>
        ${renderInlinePlaceholderHTML(node.id, nextGen)}
        ${kids.length ? `<div class="tree-children">${kids.map((k) => renderNode(k, visited)).join('')}</div>` : ''}
      </div>
    `;
  };

  let html = '';
  if (!members.length) {
    html += renderInlinePlaceholderHTML('', 1);
    html += `<div class="muted">「${escapeHtml(clan.name)}」尚无世系人物。点击上方「＋ 选字添人物」或「＋ 快速占位」立下第一代始祖，或直接从下方引入已有独立配偶！</div>`;
  } else {
    html += renderInlinePlaceholderHTML('', 1);
    const rootGens = Array.from(new Set(roots.map((r) => r.generation || 1))).sort((a, b) => a - b);
    html += rootGens.map((g) => {
      const hint = generationRuleHint(clan, g);
      const genRoots = roots.filter((r) => (r.generation || 1) === g);
      return `
        <div class="tree-gen-section">
          <div class="tree-gen-banner">
            <div class="tree-gen-banner-left">
              <span>第 ${g} 代</span>
              ${hint ? `<span class="badge badge-primary">${escapeHtml(hint)}</span>` : ''}
            </div>
            <button type="button" class="btn-chip" data-banner-add="${g}">＋ 选字添第${g}代</button>
          </div>
          ${genRoots.map((r) => renderNode(r)).join('')}
        </div>
      `;
    }).join('');
  }

  canvas.innerHTML = html + backfillHtml;
}

function renderFamilyGraphView(canvas, clan, members, forest, mode, phHtml, backfillHtml) {
  const layout = computeFamilyGraphLayout(members, dbData.characters, dbData.clans, clan, mode);
  const zoom = appState.treeZoom || 1;
  $('#tree-zoom-pct').textContent = `${Math.round(zoom * 100)}%`;

  if (!layout.cards.length) {
    canvas.innerHTML = `<div style="padding:16px;">${phHtml}<div class="muted">「${escapeHtml(clan.name)}」尚无世系人物。点击上方「＋ 选字添人物」或「＋ 快速占位」立下第一代始祖，树形分支将自动生成。</div>${backfillHtml}</div>`;
    return;
  }

  const guidesSvg = layout.guides.map((g) => mode === 'tree_tb'
    ? `<line class="tree-guide-line" x1="0" y1="${g.lineY}" x2="${layout.width}" y2="${g.lineY}"/><text class="tree-guide-label" x="${g.x}" y="${g.y}" dominant-baseline="middle">${escapeHtml(g.label)}</text>`
    : `<line class="tree-guide-line" x1="${g.lineX}" y1="0" x2="${g.lineX}" y2="${layout.height}"/><text class="tree-guide-label" x="${g.x}" y="18" text-anchor="middle">${escapeHtml(g.label)}</text>`
  ).join('');

  const lineageSvg = layout.lineageEdges.map((e) => `<path class="lineage-edge" d="${e.d}"/>`).join('');
  const marriageSvg = layout.marriageEdges.map((m) => `
    <line class="marriage-edge ${m.crossClan ? 'cross-clan' : ''}" x1="${m.x1}" y1="${m.y1}" x2="${m.x2}" y2="${m.y2}"/>
    <circle class="marriage-knot ${m.crossClan ? 'cross-clan' : ''}" cx="${m.midX}" cy="${m.midY}" r="3.5"/>
  `).join('');

  const cardsHtml = layout.cards.map((item) => {
    const ch = item.char;
    const b = item.box;
    const isSel = appState.selectedTreeCharId === ch.id;
    const cls = [
      'graph-node-card',
      isSel ? 'selected' : '',
      item.isSpouse ? 'is-spouse' : '',
      item.originType === 'standalone' ? 'is-standalone' : '',
      item.originType === 'cross_clan' ? 'is-cross-clan' : '',
      ch.isPlaceholder ? 'is-placeholder' : '',
    ].filter(Boolean).join(' ');

    const zi = ch.state?.zi ? `字 ${ch.state.zi}` : '';
    const ageText = formatAgeLabel(ch.age);
    const genAge = `${escapeHtml(ch.gender || '男')}${ageText ? '·' + escapeHtml(ageText) : ''}`;
    const subBadges = item.isSpouse
      ? `<span class="badge">${escapeHtml(item.role || '配偶')}</span><span class="badge ${item.originType === 'cross_clan' ? 'badge-primary' : ''}" title="${escapeHtml(item.originLabel)}">${escapeHtml(item.originLabel)}</span>`
      : `<span class="badge">第${ch.generation || 1}代</span><span class="badge">${genAge}</span>${ch.isPlaceholder ? '<span class="badge badge-primary">占位</span>' : ''}`;

    const crossChips = (item.crossRefs || []).map((cr) => `<span class="badge" title="${escapeHtml(cr.char.displayName)}">偶:${escapeHtml(cr.char.displayName)}</span>`).join('');

    return `
      <div class="${cls}" data-tnode="${ch.id}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;">
        <div class="graph-node-top">
          <span class="graph-node-name">${escapeHtml(ch.displayName)}</span>
          ${zi ? `<span class="tree-node-zi">${escapeHtml(zi)}${item.isSpouse && ageText ? ' · ' + escapeHtml(ageText) : ''}</span>` : `<span class="muted" style="font-size:10.5px;">${genAge}</span>`}
        </div>
        <div class="graph-node-sub">${subBadges}${crossChips}</div>
        ${ch.notes ? `<div class="graph-node-note">${escapeHtml(ch.notes)}</div>` : ''}
      </div>
    `;
  }).join('');

  const scaledW = Math.ceil(layout.width * zoom);
  const scaledH = Math.ceil(layout.height * zoom);
  canvas.innerHTML = `
    ${phHtml ? `<div style="padding:10px 14px 0;">${phHtml}</div>` : ''}
    <div style="position:relative;width:${scaledW}px;height:${scaledH}px;flex-shrink:0;">
      <div class="tree-graph-zoom-wrap" style="width:${layout.width}px;height:${layout.height}px;transform:scale(${zoom});">
        <svg class="tree-svg-layer" viewBox="0 0 ${layout.width} ${layout.height}">${guidesSvg}${lineageSvg}${marriageSvg}</svg>
        ${cardsHtml}
      </div>
    </div>
    ${backfillHtml ? `<div class="graph-backfill-footer">${backfillHtml}</div>` : ''}
  `;
}

function bindFamilyCanvasEvents(canvas, clan, members, forest) {
  const byId = forest.memberById;

  canvas.querySelectorAll('[data-tnode]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      appState.selectedTreeCharId = card.dataset.tnode;
      renderFamilyMode();
    });
  });

  canvas.querySelectorAll('[data-t-select]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      appState.selectedTreeCharId = btn.dataset.tSelect;
      renderFamilyMode();
    });
  });

  canvas.querySelectorAll('[data-jump-clan]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      appState.activeClanId = btn.dataset.jumpClan;
      persistPrefs();
      renderFamilyMode();
    });
  });

  canvas.querySelectorAll('[data-t-addchild]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const parent = byId.get(btn.dataset.tAddchild);
      if (!parent) return;
      launchPersonalAddForFamily({
        clan,
        parent,
        generation: (parent.generation || 1) + 1,
        gender: appState.charGender,
      });
    });
  });

  canvas.querySelectorAll('[data-t-spouse]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ch = dbData.characters.find((x) => x.id === btn.dataset.tSpouse);
      if (ch) openSpouseDialog(ch);
    });
  });

  canvas.querySelectorAll('[data-t-unlink]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const [idA, idB] = btn.dataset.tUnlink.split(',');
      await storage.unlinkSpouses(idA, idB);
      dbData = await storage.listAll();
      renderFamilyMode();
      showToast('已解除配偶关联');
    });
  });

  canvas.querySelectorAll('[data-t-ph]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const parent = byId.get(btn.dataset.tPh);
      if (!parent) return;
      appState.inlinePhTarget = { parentId: parent.id, generation: (parent.generation || 1) + 1 };
      renderFamilyMode();
      $('#iph-name')?.focus();
    });
  });

  canvas.querySelectorAll('[data-t-edit]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ch = dbData.characters.find((x) => x.id === btn.dataset.tEdit);
      if (ch) launchPersonalEditForCharacter(ch);
    });
  });

  canvas.querySelectorAll('[data-t-assign]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.tAssign;
      const ch = dbData.characters.find((x) => x.id === id);
      if (!ch) return;
      const bfGen = Number(canvas.querySelector(`[data-bf-gen="${id}"]`)?.value) || ch.generation || 1;
      const bfParent = canvas.querySelector(`[data-bf-parent="${id}"]`)?.value || '';
      await storage.saveCharacter({
        ...ch,
        clanId: clan.id,
        clanName: clan.name,
        generation: bfGen,
        parentId: bfParent,
      });
      dbData = await storage.listAll();
      appState.selectedTreeCharId = id;
      renderFamilyMode();
      showToast(`已将「${ch.displayName}」引用归入「${clan.name}」`);
    });
  });

  canvas.querySelectorAll('[data-t-del]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.tDel;
      await storage.deleteCharacter(id);
      if (appState.selectedTreeCharId === id) appState.selectedTreeCharId = '';
      dbData = await storage.listAll();
      renderFamilyMode();
      showToast('已删除该人物');
    });
  });

  canvas.querySelectorAll('[data-banner-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      launchPersonalAddForFamily({
        clan,
        parent: null,
        generation: Number(btn.dataset.bannerAdd) || 1,
        gender: appState.charGender,
      });
    });
  });

  // 内联快速占位表单提交
  $('#form-inline-ph')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = appState.inlinePhTarget;
    if (!t) return;
    const rawName = $('#iph-name').value.trim();
    const gender = $('#iph-gender').value || '男';
    const age = $('#iph-age').value.trim();
    const note = $('#iph-note').value.trim();
    const rsId = resolveRuleSetForEra(appState.activeEraId, gender);
    const saved = await storage.saveCharacter({
      id: makeId('char'),
      worldviewId: appState.activeWorldviewId,
      clanId: clan.id,
      clanName: clan.name,
      parentId: t.parentId || '',
      generation: t.generation || 1,
      gender,
      age,
      ruleSetId: rsId,
      ruleSetName: getRuleSet(rsId).name,
      displayName: rawName,
      ming: '',
      formalRecord: '快速占位节点（点「去起名/改字」精细挑选）',
      pinyinLine: '',
      pingzePattern: '',
      state: { xing: clan.xing || '', shi: clan.shi || '' },
      originNote: '',
      notes: note,
      isPlaceholder: true,
    });
    appState.inlinePhTarget = null;
    appState.selectedTreeCharId = saved.id;
    dbData = await storage.listAll();
    renderFamilyMode();
    showToast(`已添第 ${t.generation} 代占位「${rawName}」`);
  });

  $('#btn-iph-cancel')?.addEventListener('click', () => {
    appState.inlinePhTarget = null;
    renderFamilyMode();
  });
}

function populateClanEditorForm(clan) {
  $('#clan-editor-heading').textContent = clan ? `编辑宗族规则 · ${clan.name}` : '新建宗族（归属当前世界观）';
  $('#btn-family-del-clan').hidden = !clan;
  $('#fc-id').value = clan?.id || '';
  $('#fc-name').value = clan?.name || '';
  $('#fc-xing').value = clan?.xing || '';
  $('#fc-shi').value = clan?.shi || '';
  $('#fc-zibei').value = clan?.zibeiPoem || '';
  $('#fc-zibei-pos').value = clan?.zibeiPos || 'before';
  $('#fc-implicit-type').value = clan?.implicitRule?.type || 'none';
  $('#fc-implicit-val').value = clan?.implicitRule?.type === 'wuxing_cycle'
    ? (clan.implicitRule.startWx || '木')
    : (clan?.implicitRule?.value || '');
  $('#fc-taboo').value = clan?.tabooChars || '';
  $('#fc-notes').value = clan?.notes || '';
  renderZibeiPreviewInForm();
}

function renderZibeiPreviewInForm() {
  const poem = $('#fc-zibei').value.trim();
  const box = $('#fc-zibei-preview');
  if (!poem) {
    box.hidden = true;
    return;
  }
  const seq = Array.from(poem.replace(/[\s，。、；！？]/g, ''));
  box.hidden = false;
  box.innerHTML = seq.map((ch, i) => `<span class="badge">${i + 1}.${escapeHtml(ch)}</span>`).join('');
}

function refreshQuickCoParentSelect(parentId, selectedCoParentId) {
  const coSel = $('#qc-coparent');
  if (!parentId) {
    coSel.innerHTML = `<option value="">（无 / 自动）</option>`;
    return;
  }
  const parent = dbData.characters.find((c) => c.id === parentId);
  const links = parent?.spouseLinks || [];
  const opts = links.map((l) => {
    const sp = dbData.characters.find((c) => c.id === l.charId);
    if (!sp) return '';
    return `<option value="${sp.id}" ${sp.id === selectedCoParentId ? 'selected' : ''}>${escapeHtml(sp.displayName)}（${escapeHtml(l.role || '配偶')}）</option>`;
  }).join('');
  coSel.innerHTML = `<option value="">（未指定 / 共育）</option>${opts}`;
}

function refreshQuickParentAndCoParentSelects(charRec, targetClanId, selectedParentId, selectedCoParentId) {
  const parentSel = $('#qc-parent');
  const pool = targetClanId
    ? dbData.characters.filter((c) => c.clanId === targetClanId && c.id !== charRec.id)
    : [];
  parentSel.innerHTML = `<option value="">（无 / 始祖代）</option>` + pool
    .map((m) => `<option value="${m.id}" ${m.id === selectedParentId ? 'selected' : ''}>第${m.generation || 1}代 · ${escapeHtml(m.displayName)}</option>`)
    .join('');
  refreshQuickCoParentSelect(parentSel.value, selectedCoParentId);
}

function renderQuickCharEditor(charRec, activeClan) {
  const card = $('#family-char-editor');
  if (!charRec) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('#qc-id').value = charRec.id;
  $('#qc-name').value = charRec.displayName || '';
  $('#qc-gender').value = charRec.gender || '男';
  $('#qc-age').value = charRec.age || '';
  $('#qc-gen').value = String(charRec.generation || 1);
  $('#qc-notes').value = charRec.notes || '';
  $('#qc-origin').value = charRec.originNote || '';

  const scopedClans = getScopedClans();
  const clanSel = $('#qc-clan');
  clanSel.innerHTML = `<option value="">（独立人物 / 暂不入宗族）</option>` + scopedClans
    .map((c) => `<option value="${c.id}" ${c.id === charRec.clanId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
    .join('');

  const originBanner = $('#qc-origin-banner');
  const jumpBtn = $('#btn-qc-jump-clan');
  if (!charRec.clanId) {
    originBanner.hidden = false;
    $('#qc-origin-text').textContent = '独立人物/配偶（暂未入族；可在「所属宗族」随时归入新建家族）';
    jumpBtn.hidden = true;
  } else if (activeClan && charRec.clanId !== activeClan.id) {
    const ownerClan = dbData.clans.find((c) => c.id === charRec.clanId);
    originBanner.hidden = false;
    $('#qc-origin-text').textContent = `此人物隶属他族「${ownerClan?.name || '未知宗族'}」`;
    jumpBtn.hidden = false;
    jumpBtn.dataset.jumpTarget = charRec.clanId;
  } else {
    originBanner.hidden = true;
  }

  refreshQuickParentAndCoParentSelects(charRec, charRec.clanId || '', charRec.parentId || '', charRec.coParentId || '');

  // 配偶列表
  const spListEl = $('#qc-spouses-list');
  const links = charRec.spouseLinks || [];
  if (!links.length) {
    spListEl.innerHTML = `<div class="muted" style="font-size:11.5px;">暂无配偶关联。点右上角「＋ 配偶」可添独立配偶或引用同世界观其他家族成员。</div>`;
  } else {
    spListEl.innerHTML = links.map((l) => {
      const sp = dbData.characters.find((c) => c.id === l.charId);
      if (!sp) return '';
      const spClan = sp.clanId ? dbData.clans.find((c) => c.id === sp.clanId) : null;
      const origin = !sp.clanId ? '独立人物' : (charRec.clanId && sp.clanId === charRec.clanId ? '同族' : spClan?.name || '他族');
      const spAge = formatAgeLabel(sp.age);
      return `
        <div class="qc-spouse-row">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="badge">${escapeHtml(l.role || '配偶')}</span>
            <button type="button" class="qc-spouse-link" data-qc-select="${sp.id}">${escapeHtml(sp.displayName)}</button>
            ${spAge ? `<span class="muted" style="font-size:11px;">${escapeHtml(spAge)}</span>` : ''}
            <span class="muted" style="font-size:11px;">${escapeHtml(origin)}</span>
          </div>
          <button type="button" class="btn-mini" data-qc-unlink="${sp.id}">解绑</button>
        </div>
      `;
    }).join('');

    spListEl.querySelectorAll('[data-qc-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.selectedTreeCharId = btn.dataset.qcSelect;
        renderFamilyMode();
      });
    });

    spListEl.querySelectorAll('[data-qc-unlink]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await storage.unlinkSpouses(charRec.id, btn.dataset.qcUnlink);
        dbData = await storage.listAll();
        renderFamilyMode();
        showToast('已解除配偶关联');
      });
    });
  }
}

function openSpouseDialog(partnerChar) {
  appState.spouseDialogTargetId = partnerChar.id;
  appState.spouseDialogTab = 'standalone';
  $('#dlg-spouse-title').textContent = `为「${partnerChar.displayName}」添加或引用配偶`;
  const defGender = partnerChar.gender === '男' ? '女' : '男';
  $('#sp-name').value = '';
  $('#sp-gender').value = defGender;
  $('#sp-age').value = '';
  $('#sp-role').value = defGender === '女' ? '正室' : '夫君';
  $('#sp-note').value = '';
  $('#sp-pick-search').value = '';
  $('#sp-pick-role').value = defGender === '女' ? '正室' : '夫君';

  $('#sp-mode-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.sptab === 'standalone'));
  $('#sp-pane-standalone').hidden = false;
  $('#sp-pane-existing').hidden = true;

  renderSpouseCandidateList();
  $('#dlg-spouse').showModal();
  $('#sp-name').focus();
}

function renderSpouseCandidateList() {
  const partner = dbData.characters.find((c) => c.id === appState.spouseDialogTargetId);
  const el = $('#sp-pick-list');
  if (!partner || !el) return;

  const alreadyIds = new Set((partner.spouseLinks || []).map((l) => l.charId));
  alreadyIds.add(partner.id);
  const q = $('#sp-pick-search').value.trim().toLowerCase();

  const wvChars = dbData.characters.filter((c) => {
    if (alreadyIds.has(c.id)) return false;
    if (appState.activeWorldviewId) return c.worldviewId === appState.activeWorldviewId;
    return !c.worldviewId;
  });

  const clanMap = new Map(dbData.clans.map((c) => [c.id, c.name]));
  const filtered = wvChars.filter((c) => {
    if (!q) return true;
    const cName = clanMap.get(c.clanId) || '独立散人';
    return `${c.displayName}${cName}${c.notes || ''}`.toLowerCase().includes(q);
  });

  if (!filtered.length) {
    el.innerHTML = `<div class="muted">当前世界观下暂无可关联的其他角色（可切换到「新增独立配偶」先添加，之后新家族建成即可关联）。</div>`;
    return;
  }

  el.innerHTML = filtered.map((c) => {
    const ownerName = c.clanId ? (clanMap.get(c.clanId) || '他族') : '独立人物 / 待归族';
    const cAge = formatAgeLabel(c.age);
    return `
      <div class="modal-list-item">
        <div>
          <strong>${escapeHtml(c.displayName)}</strong>
          <span class="badge">${escapeHtml(c.gender)}${cAge ? ' · ' + escapeHtml(cAge) : ''}</span>
          <span class="badge">${escapeHtml(ownerName)}</span>
          <span class="muted" style="font-size:11px;">第${c.generation || 1}代</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-link-existing="${c.id}">关联为配偶</button>
      </div>
    `;
  }).join('');

  el.querySelectorAll('[data-link-existing]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const role = $('#sp-pick-role').value || '配偶';
      await storage.linkSpouses(partner.id, btn.dataset.linkExisting, role);
      dbData = await storage.listAll();
      $('#dlg-spouse').close();
      renderFamilyMode();
      showToast('已建立跨族/角色配偶关联');
    });
  });
}

// ── 自定义词条列表 ──

function renderCustomEntriesList() {
  const el = $('#custom-entry-list');
  if (!dbData.customEntries.length) {
    el.innerHTML = `<div class="muted">尚无自定义词条。可在此添加架空古姓、自创氏族或罕见汉字。</div>`;
    return;
  }
  el.innerHTML = dbData.customEntries.map((item) => `
    <div class="modal-list-item">
      <span>${item.kind === 'char' ? `【字】${escapeHtml(item.data.c)} (${escapeHtml(item.data.p?.[0] || '')}) — ${escapeHtml(item.data.g)}` : `【${escapeHtml(item.data.kind)}】${escapeHtml(item.data.name)} (${escapeHtml(item.data.pinyin || '')})`}</span>
      <button type="button" class="btn-mini" data-del-custom="${item.id}">删</button>
    </div>
  `).join('');
  el.querySelectorAll('[data-del-custom]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await storage.deleteCustomEntry(btn.dataset.delCustom);
      dbData = await storage.listAll();
      rebuildIndexWithCustom();
      renderCustomEntriesList();
      renderAll();
    });
  });
}

function openWorldviewDialog(wv = null) {
  $('#dlg-wv-title').textContent = wv ? '编辑世界观' : '新建世界观';
  $('#wv-id').value = wv?.id || '';
  $('#wv-name').value = wv?.name || '';
  $('#wv-era').value = wv?.era || appState.activeEraId || 'tang_qing';
  $('#wv-taboo').value = wv?.tabooChars || '';
  $('#wv-desc').value = wv?.desc || '';
  $('#btn-del-wv').hidden = !wv;
  $('#dlg-wv').showModal();
}

function renderAll() {
  applyTheme();
  renderModeVisibility();
  renderWorldviewScopeAndLeftRail();
  syncFilterInputs();

  if (appState.workMode === 'personal') {
    renderPersonalClanSelector();
    renderSlotStrip();
    renderPicker();
    renderPreviewAndArchive();
  } else {
    renderFamilyMode();
  }
}

// ── 事件绑定 ──

function bindEvents() {
  // 主题切换
  $('#btn-theme').addEventListener('click', () => {
    appState.theme = appState.theme === 'ink' ? 'paper' : 'ink';
    persistPrefs();
    applyTheme();
  });

  // 顶栏模式切换
  $('#mode-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => setWorkMode(btn.dataset.wmode));
  });

  // 顶栏世界观切换（切换世界观 → 自动同步其主时代与下属宗族作用域）
  $('#sel-worldview').addEventListener('change', (e) => {
    appState.activeWorldviewId = e.target.value;
    appState.pendingTask = null;
    appState.selectedTreeCharId = '';
    appState.inlinePhTarget = null;
    const wv = getActiveWorldview();
    if (wv) {
      applyEraAndCharGender(wv.era, appState.charGender);
    }
    const scopedClans = getScopedClans();
    appState.activeClanId = scopedClans[0]?.id || '';
    const activeClan = getActiveClan();
    if (activeClan) applyClanBindingToSlots(activeClan);
    clearCharInspector();
    resetRenderLimits();
    persistPrefs();
    renderAll();
  });

  $('#btn-new-worldview').addEventListener('click', () => openWorldviewDialog(null));
  $('#btn-free-new-wv').addEventListener('click', () => openWorldviewDialog(null));
  $('#btn-edit-wv').addEventListener('click', () => {
    const wv = getActiveWorldview();
    if (wv) openWorldviewDialog(wv);
  });

  // 左栏世界观描述 & 全域避讳自动防抖保存
  const scheduleWvAutoSave = () => {
    const wv = getActiveWorldview();
    if (!wv) return;
    $('#wv-save-hint').textContent = '保存中…';
    clearTimeout(wvAutoSaveTimer);
    wvAutoSaveTimer = setTimeout(async () => {
      await storage.saveWorldview({
        ...wv,
        desc: $('#wv-inline-desc').value,
        tabooChars: $('#wv-inline-taboo').value.trim(),
      });
      dbData = await storage.listAll();
      $('#wv-save-hint').textContent = '已自动保存';
      if (appState.workMode === 'personal') {
        renderClanRuleBox();
        renderPicker();
        renderPreviewAndArchive();
      }
      setTimeout(() => {
        if ($('#wv-save-hint').textContent === '已自动保存') $('#wv-save-hint').textContent = '';
      }, 1500);
    }, 380);
  };
  $('#wv-inline-desc').addEventListener('input', scheduleWvAutoSave);
  $('#wv-inline-taboo').addEventListener('input', scheduleWvAutoSave);

  // 人物性别切换（个人模式槽位头部 + 右侧名片徽标共用）
  const handleCharGenderChange = (nextGender) => {
    const norm = nextGender === '女' ? '女' : '男';
    if (appState.charGender === norm) return;
    applyEraAndCharGender(appState.activeEraId, norm);
    const clan = getActiveClan();
    if (clan) applyClanBindingToSlots(clan);
    resetRenderLimits();
    persistPrefs();
    renderAll();
  };

  $('#char-gender-seg').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => handleCharGenderChange(btn.dataset.cgender));
  });
  $('#btn-preview-gender').addEventListener('click', () => {
    handleCharGenderChange(appState.charGender === '男' ? '女' : '男');
  });

  // 设当前时代为世界观主时代
  $('#btn-set-wv-era').addEventListener('click', async () => {
    const wv = getActiveWorldview();
    if (!wv) return;
    await storage.saveWorldview({ ...wv, era: appState.activeEraId });
    dbData = await storage.listAll();
    renderAll();
    showToast(`已将「${getEra(appState.activeEraId).name}」设为「${wv.name}」主时代`);
  });

  // 筛选区折叠
  $('#btn-toggle-filters').addEventListener('click', () => {
    appState.filtersCollapsed = !appState.filtersCollapsed;
    renderModeVisibility();
  });

  // 筛选器
  const bindFilter = (id, key) => {
    $(id).addEventListener('change', (e) => {
      appState.filters[key] = e.target.value;
      resetRenderLimits();
      persistPrefs();
      renderPicker();
    });
  };
  bindFilter('#flt-gender', 'gender');
  bindFilter('#flt-era', 'era');
  bindFilter('#flt-wuxing', 'wuxing');
  bindFilter('#flt-pingze', 'pingze');
  bindFilter('#flt-imagery', 'imagery');
  bindFilter('#flt-style', 'style');
  bindFilter('#flt-rarity', 'maxRarity');

  $('#flt-radical').addEventListener('input', (e) => {
    appState.filters.radical = e.target.value.trim();
    resetRenderLimits();
    persistPrefs();
    renderPicker();
  });
  $('#flt-radical-pick').addEventListener('change', (e) => {
    appState.filters.radical = e.target.value;
    $('#flt-radical').value = e.target.value;
    resetRenderLimits();
    persistPrefs();
    renderPicker();
  });
  $('#flt-taboo').addEventListener('input', (e) => {
    appState.filters.tabooChars = e.target.value;
    resetRenderLimits();
    persistPrefs();
    renderPicker();
    renderPreviewAndArchive();
  });

  $('#sel-zibei-pos').addEventListener('change', (e) => {
    const st = getCurrentSlotState();
    st.zibeiPos = e.target.value;
    persistPrefs();
    renderPreviewAndArchive();
  });

  $('#btn-reset-filters').addEventListener('click', () => {
    appState.filters = {
      gender: 'all',
      era: 'all',
      wuxing: '',
      pingze: '',
      imagery: '',
      style: '',
      radical: '',
      maxRarity: '2',
      tabooChars: '',
    };
    resetRenderLimits();
    persistPrefs();
    syncFilterInputs();
    renderPicker();
    renderPreviewAndArchive();
  });

  // 个人模式右侧宗族选择
  $('#sel-clan').addEventListener('change', (e) => {
    appState.activeClanId = e.target.value;
    const clan = getActiveClan();
    if (clan) applyClanBindingToSlots(clan);
    persistPrefs();
    renderAll();
  });

  // 取消从族谱跳来的任务
  $('#btn-cancel-task').addEventListener('click', () => {
    const returnClan = appState.pendingTask?.returnClanId;
    appState.pendingTask = null;
    if (returnClan) appState.activeClanId = returnClan;
    setWorkMode('family');
  });

  // 槽位工具条
  $('#btn-swap-ming').addEventListener('click', () => {
    const st = getCurrentSlotState();
    const tmp = st.ming1 || '';
    st.ming1 = st.ming2 || '';
    st.ming2 = tmp;
    persistPrefs();
    renderSlotStrip();
    if (appState.activeSlotId === 'zi') renderPicker({ preserveScroll: true });
    else syncPickerSelectionState(appState.activeSlotId, st[appState.activeSlotId]);
    renderPreviewAndArchive();
  });

  $('#btn-clear-unlocked').addEventListener('click', () => {
    const rs = getCurrentRuleSet();
    const st = getCurrentSlotState();
    const locks = getCurrentLocks();
    for (const s of rs.slots) {
      if (!locks[s.id]) st[s.id] = '';
    }
    appState.originNote = '';
    $('#input-origin-note').value = '';
    persistPrefs();
    renderSlotStrip();
    renderPicker();
    renderPreviewAndArchive();
  });

  $('#btn-sample-fit').addEventListener('click', () => {
    const rs = getCurrentRuleSet();
    const st = getCurrentSlotState();
    const locks = getCurrentLocks();
    const clan = getActiveClan();
    const tabooChars = getMergedTabooChars();
    const gender = appState.charGender;

    for (const s of rs.slots) {
      if (locks[s.id] || !isSlotEnabled(rs, s.id, st)) continue;
      if (s.kind === 'text') continue;
      if (s.kind === 'zi') {
        const res = deriveZiCandidates(index, st, {
          ruleSet: rs,
          gender,
          prefix: appState.ziPrefix,
          suffix: appState.ziSuffix,
          tabooChars,
        });
        const pool = [...res.allusion, ...res.synonym, ...res.antonym];
        if (pool.length) {
          const pick = pool[Math.floor(Math.random() * Math.min(pool.length, 10))];
          st.zi = pick.zi;
          appState.originNote = `${pick.typeLabel}：${pick.reason}`;
          $('#input-origin-note').value = appState.originNote;
        }
        continue;
      }
      const list = filterCandidates(index, s.id, s.kind, st, {
        ...appState.filters,
        gender: (s.kind === 'shangPre' || s.kind === 'stem') ? gender : appState.filters.gender,
        tabooChars,
        generationNum: Number($('#input-gen').value) || 1,
      }, clan);
      const filtered = (s.kind === 'shi' || s.kind === 'zibei') && list.some((x) => x.featured)
        ? list.filter((x) => x.featured)
        : list;
      if (filtered.length) {
        const topSlice = filtered.slice(0, Math.min(filtered.length, 40));
        const pick = topSlice[Math.floor(Math.random() * topSlice.length)];
        st[s.id] = pick.value || pick.c;
      }
    }
    persistPrefs();
    renderSlotStrip();
    renderPicker();
    renderPreviewAndArchive();
  });

  // 挑选面板搜索与切换
  $('#picker-search').addEventListener('input', (e) => {
    appState.searchQuery = e.target.value;
    resetRenderLimits();
    renderPicker();
  });

  $('#picker-mode-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.pickerMode = btn.dataset.mode;
      $('#picker-mode-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      renderPicker();
    });
  });

  $('#surname-type-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.surnameType = btn.dataset.stype;
      $('#surname-type-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      renderPicker();
    });
  });

  $('#sel-classic-book').addEventListener('change', (e) => {
    appState.classicBook = e.target.value;
    renderPicker();
  });

  // 个人模式右侧考据、年龄、代次、存入与复制
  $('#input-origin-note').addEventListener('input', (e) => {
    appState.originNote = e.target.value;
  });

  $('#input-char-age').addEventListener('input', () => {
    renderPreviewAndArchive();
  });

  $('#input-gen').addEventListener('change', () => {
    const clan = getActiveClan();
    if (clan?.zibeiPoem) {
      const seq = Array.from(clan.zibeiPoem.replace(/[\s，。、；！？]/g, ''));
      const g = Number($('#input-gen').value) || 1;
      if (seq[g - 1]) {
        getCurrentSlotState().zibei = seq[g - 1];
        renderSlotStrip();
      }
    }
    renderClanRuleBox();
    renderPicker();
    renderPreviewAndArchive();
  });

  $('#btn-add-basket').addEventListener('click', () => {
    const rec = buildCurrentRecord();
    if (!rec.displayName || rec.displayName === '待选取') return;
    appState.basket.unshift(rec);
    persistPrefs();
    renderBasket();
    showToast(`已将「${rec.displayName}」加入同辈草稿篮`);
  });

  $('#btn-save-roster').addEventListener('click', async () => {
    const rec = buildCurrentRecord();
    if (!rec.displayName || rec.displayName === '待选取') {
      showToast('请先拼装一个角色名');
      return;
    }
    const { diag, ...cleanRec } = rec;
    const task = appState.pendingTask;
    const isEdit = task?.type === 'edit_char' && task.charId;
    const isSpouse = task?.type === 'add_spouse' && task.partnerId;
    const existing = isEdit ? dbData.characters.find((c) => c.id === task.charId) : null;

    const payload = {
      ...(existing || {}),
      ...cleanRec,
      id: isEdit ? task.charId : makeId('char'),
      isPlaceholder: false,
    };
    if (isSpouse) {
      payload.clanId = '';
      payload.clanName = '';
      payload.parentId = '';
      payload.coParentId = '';
    }

    const saved = await storage.saveCharacter(payload);
    if (isSpouse) {
      await storage.linkSpouses(task.partnerId, saved.id, task.role || '配偶');
    }
    dbData = await storage.listAll();

    if (task) {
      const returnClan = task.returnClanId;
      appState.pendingTask = null;
      if (returnClan) appState.activeClanId = returnClan;
      appState.selectedTreeCharId = saved.id;
      setWorkMode('family');
      showToast(isEdit ? `已更新「${saved.displayName}」并返回族谱` : (isSpouse ? `已将「${saved.displayName}」关联为配偶` : `已将「${saved.displayName}」存入族谱`));
    } else {
      renderParentOptions();
      renderPreviewAndArchive();
      showToast(`已存入名录：${saved.displayName}`);
    }
  });

  $('#btn-copy-md').addEventListener('click', async () => {
    const rec = buildCurrentRecord();
    if (await copyText(formatRoleCardMarkdown(rec))) showToast('已复制 Markdown 角色卡');
  });
  $('#btn-copy-txt').addEventListener('click', async () => {
    const rec = buildCurrentRecord();
    if (await copyText(formatRoleCardText(rec))) showToast('已复制纯文本设定');
  });
  $('#btn-copy-json').addEventListener('click', async () => {
    const rec = buildCurrentRecord();
    const { diag, ...clean } = rec;
    if (await copyText(JSON.stringify(clean, null, 2))) showToast('已复制 JSON 数据');
  });

  // 归档选项卡
  document.querySelectorAll('.archive-tabs button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.archive-tabs button').forEach((b) => b.classList.toggle('active', b === btn));
      const tab = btn.dataset.atab;
      $('#pane-roster').hidden = tab !== 'roster';
      $('#pane-basket').hidden = tab !== 'basket';
    });
  });

  $('#roster-filter').addEventListener('input', (e) => {
    appState.rosterFilter = e.target.value;
    renderRosterMini();
  });

  $('#btn-jump-family').addEventListener('click', () => setWorkMode('family'));

  $('#btn-basket-save-all').addEventListener('click', async () => {
    if (!appState.basket.length) return;
    for (const item of appState.basket) {
      const { diag, ...clean } = item;
      await storage.saveCharacter({ ...clean, id: makeId('char') });
    }
    appState.basket = [];
    persistPrefs();
    dbData = await storage.listAll();
    renderParentOptions();
    renderPreviewAndArchive();
    showToast('已全部存入名录');
  });

  $('#btn-basket-copy-all').addEventListener('click', async () => {
    if (!appState.basket.length) return;
    const md = appState.basket.map((b) => formatRoleCardMarkdown(b)).join('\n\n');
    if (await copyText(md)) showToast('已复制全部草稿 Markdown');
  });

  $('#btn-basket-clear').addEventListener('click', () => {
    appState.basket = [];
    persistPrefs();
    renderBasket();
  });

  // ── 家族谱系模式事件 ──

  $('#family-view-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.familyViewMode = btn.dataset.fview || 'list';
      persistPrefs();
      renderFamilyMode();
    });
  });

  const adjustZoom = (delta, reset = false) => {
    appState.treeZoom = reset ? 1 : Math.min(1.5, Math.max(0.6, Math.round((appState.treeZoom + delta) * 20) / 20));
    renderFamilyMode();
    if (reset) {
      const c = $('#family-tree-canvas');
      c.scrollTop = 0;
      c.scrollLeft = 0;
    }
  };
  $('#btn-zoom-in').addEventListener('click', () => adjustZoom(0.15));
  $('#btn-zoom-out').addEventListener('click', () => adjustZoom(-0.15));
  $('#btn-zoom-reset').addEventListener('click', () => adjustZoom(0, true));

  // 画布拖拽平移（节点树模式下按空白处拖动）
  let panState = null;
  $('#family-tree-canvas').addEventListener('mousedown', (e) => {
    if (appState.familyViewMode === 'list' || e.button !== 0) return;
    if (e.target.closest('button, a, input, select, textarea, .graph-node-card, .backfill-panel, .inline-ph-form')) return;
    const el = $('#family-tree-canvas');
    panState = { startX: e.clientX, startY: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
    el.classList.add('is-panning');
  });
  window.addEventListener('mousemove', (e) => {
    if (!panState) return;
    const el = $('#family-tree-canvas');
    el.scrollLeft = panState.sl - (e.clientX - panState.startX);
    el.scrollTop = panState.st - (e.clientY - panState.startY);
  });
  window.addEventListener('mouseup', () => {
    if (!panState) return;
    panState = null;
    $('#family-tree-canvas')?.classList.remove('is-panning');
  });

  $('#btn-tree-add-root-pick').addEventListener('click', () => {
    const clan = getActiveClan();
    if (!clan) return;
    launchPersonalAddForFamily({
      clan,
      parent: null,
      generation: 1,
      gender: appState.charGender,
    });
  });

  $('#btn-tree-add-root-ph').addEventListener('click', () => {
    if (!getActiveClan()) return;
    appState.inlinePhTarget = { parentId: '', generation: 1 };
    renderFamilyMode();
    $('#iph-name')?.focus();
  });

  $('#btn-tree-export-md').addEventListener('click', async () => {
    const clan = getActiveClan();
    if (!clan) return;
    const members = getScopedCharacters(clan.id);
    const md = formatClanTreeMarkdown(clan, members, getActiveWorldview(), dbData.characters, dbData.clans);
    if (await copyText(md)) showToast(`已复制「${clan.name}」全谱 Markdown`);
  });

  $('#btn-family-new-clan').addEventListener('click', () => {
    appState.activeClanId = '';
    appState.selectedTreeCharId = '';
    populateClanEditorForm(null);
    $('#fc-name').focus();
    $('#family-clan-list').querySelectorAll('.clan-switcher-item').forEach((el) => el.classList.remove('active'));
  });

  $('#fc-zibei').addEventListener('input', renderZibeiPreviewInForm);

  $('#form-family-clan').addEventListener('submit', async (e) => {
    e.preventDefault();
    const impType = $('#fc-implicit-type').value;
    const impVal = $('#fc-implicit-val').value.trim();
    const saved = await storage.saveClan({
      id: $('#fc-id').value || makeId('clan'),
      worldviewId: appState.activeWorldviewId,
      name: $('#fc-name').value.trim(),
      xing: $('#fc-xing').value.trim(),
      shi: $('#fc-shi').value.trim(),
      zibeiPoem: $('#fc-zibei').value.trim(),
      zibeiPos: $('#fc-zibei-pos').value,
      implicitRule: {
        type: impType,
        value: impType === 'radical' ? impVal : '',
        startWx: impType === 'wuxing_cycle' ? (impVal || '木') : '木',
      },
      tabooChars: $('#fc-taboo').value.trim(),
      notes: $('#fc-notes').value.trim(),
    });
    dbData = await storage.listAll();
    appState.activeClanId = saved.id;
    applyClanBindingToSlots(saved);
    persistPrefs();
    renderFamilyMode();
    showToast(`已保存宗族规则：${saved.name}`);
  });

  $('#btn-family-del-clan').addEventListener('click', async () => {
    const id = $('#fc-id').value;
    if (!id) return;
    await storage.deleteClan(id);
    dbData = await storage.listAll();
    appState.activeClanId = getScopedClans()[0]?.id || '';
    appState.selectedTreeCharId = '';
    persistPrefs();
    renderFamilyMode();
    showToast('已删除宗族及其谱系');
  });

  // 右侧选中人物快捷编辑
  $('#btn-qchar-close').addEventListener('click', () => {
    appState.selectedTreeCharId = '';
    renderFamilyMode();
  });

  $('#btn-qc-jump-clan').addEventListener('click', (e) => {
    const targetClanId = e.currentTarget.dataset.jumpTarget;
    if (!targetClanId) return;
    appState.activeClanId = targetClanId;
    persistPrefs();
    renderFamilyMode();
  });

  $('#btn-qchar-open-personal').addEventListener('click', () => {
    const ch = dbData.characters.find((c) => c.id === $('#qc-id').value);
    if (ch) launchPersonalEditForCharacter(ch);
  });

  $('#btn-qchar-add-child').addEventListener('click', () => {
    const ch = dbData.characters.find((c) => c.id === $('#qc-id').value);
    const clan = ch?.clanId ? dbData.clans.find((x) => x.id === ch.clanId) : getActiveClan();
    if (ch && clan) {
      launchPersonalAddForFamily({
        clan,
        parent: ch,
        generation: (ch.generation || 1) + 1,
        gender: appState.charGender,
      });
    } else if (ch) {
      showToast('独立配偶需先归入某一宗族，方可在该族名下延展直系子女');
    }
  });

  $('#btn-qchar-add-spouse').addEventListener('click', () => {
    const ch = dbData.characters.find((c) => c.id === $('#qc-id').value);
    if (ch) openSpouseDialog(ch);
  });

  $('#qc-clan').addEventListener('change', (e) => {
    const ch = dbData.characters.find((c) => c.id === $('#qc-id').value);
    if (ch) refreshQuickParentAndCoParentSelects(ch, e.target.value || '', '', '');
  });

  $('#qc-parent').addEventListener('change', (e) => {
    refreshQuickCoParentSelect(e.target.value || '', '');
  });

  $('#btn-qchar-del').addEventListener('click', async () => {
    const id = $('#qc-id').value;
    if (!id) return;
    await storage.deleteCharacter(id);
    appState.selectedTreeCharId = '';
    dbData = await storage.listAll();
    renderFamilyMode();
    showToast('已删除人物');
  });

  $('#form-qchar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('#qc-id').value;
    const orig = dbData.characters.find((c) => c.id === id);
    if (!orig) return;
    const nextGender = $('#qc-gender').value === '女' ? '女' : '男';
    const nextRsId = resolveRuleSetForEra(eraFromRuleSetId(orig.ruleSetId || appState.activeEraId), nextGender);
    const nextClanId = $('#qc-clan').value || '';
    const nextClan = nextClanId ? dbData.clans.find((c) => c.id === nextClanId) : null;
    await storage.saveCharacter({
      ...orig,
      clanId: nextClanId,
      clanName: nextClan?.name || '',
      displayName: $('#qc-name').value.trim(),
      gender: nextGender,
      age: $('#qc-age').value.trim(),
      ruleSetId: nextRsId,
      ruleSetName: getRuleSet(nextRsId).name,
      generation: Number($('#qc-gen').value) || 1,
      parentId: nextClanId ? ($('#qc-parent').value || '') : '',
      coParentId: nextClanId ? ($('#qc-coparent').value || '') : '',
      notes: $('#qc-notes').value.trim(),
      originNote: $('#qc-origin').value.trim(),
    });
    dbData = await storage.listAll();
    renderFamilyMode();
    showToast(orig.clanId !== nextClanId && nextClan ? `已保存并将「${$('#qc-name').value.trim()}」归入「${nextClan.name}」` : '人物改动已保存');
  });

  // ── 弹窗：添加独立配偶 / 引用同世界观已有角色 ──

  $('#sp-mode-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.spouseDialogTab = btn.dataset.sptab;
      $('#sp-mode-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      $('#sp-pane-standalone').hidden = appState.spouseDialogTab !== 'standalone';
      $('#sp-pane-existing').hidden = appState.spouseDialogTab !== 'existing';
      if (appState.spouseDialogTab === 'existing') renderSpouseCandidateList();
    });
  });

  $('#sp-pick-search').addEventListener('input', renderSpouseCandidateList);

  $('#form-sp-standalone').addEventListener('submit', async (e) => {
    e.preventDefault();
    const partner = dbData.characters.find((c) => c.id === appState.spouseDialogTargetId);
    if (!partner) return;
    const rawName = $('#sp-name').value.trim();
    const gender = $('#sp-gender').value === '男' ? '男' : '女';
    const age = $('#sp-age').value.trim();
    const role = $('#sp-role').value || '配偶';
    const note = $('#sp-note').value.trim();
    const rsId = resolveRuleSetForEra(appState.activeEraId, gender);

    const saved = await storage.saveCharacter({
      id: makeId('char'),
      worldviewId: appState.activeWorldviewId,
      clanId: '',
      clanName: '',
      parentId: '',
      coParentId: '',
      generation: partner.generation || 1,
      gender,
      age,
      ruleSetId: rsId,
      ruleSetName: getRuleSet(rsId).name,
      displayName: rawName,
      ming: '',
      formalRecord: '独立配偶（尚未归入特定宗族）',
      pinyinLine: '',
      pingzePattern: '',
      state: {},
      originNote: `${partner.displayName}之${role}`,
      notes: note || role,
      isPlaceholder: true,
    });
    await storage.linkSpouses(partner.id, saved.id, role);
    dbData = await storage.listAll();
    appState.selectedTreeCharId = saved.id;
    $('#dlg-spouse').close();
    renderFamilyMode();
    showToast(`已为「${partner.displayName}」添独立配偶「${rawName}」`);
  });

  $('#btn-sp-open-personal').addEventListener('click', () => {
    const partner = dbData.characters.find((c) => c.id === appState.spouseDialogTargetId);
    if (!partner) return;
    const role = $('#sp-role').value || '配偶';
    const gender = $('#sp-gender').value === '男' ? '男' : '女';
    const age = $('#sp-age').value.trim();
    $('#dlg-spouse').close();
    launchPersonalAddForSpouse({ partner, role, gender, age });
  });

  // ── 弹窗：世界观新建/编辑 ──

  document.querySelectorAll('dialog [data-close]').forEach((btn) => {
    btn.addEventListener('click', () => btn.closest('dialog').close());
  });

  $('#form-wv').addEventListener('submit', async (e) => {
    e.preventDefault();
    const saved = await storage.saveWorldview({
      id: $('#wv-id').value || makeId('wv'),
      name: $('#wv-name').value.trim(),
      era: $('#wv-era').value,
      tabooChars: $('#wv-taboo').value.trim(),
      desc: $('#wv-desc').value.trim(),
    });
    dbData = await storage.listAll();
    appState.activeWorldviewId = saved.id;
    applyEraAndCharGender(saved.era, appState.charGender);
    appState.activeClanId = getScopedClans()[0]?.id || '';
    persistPrefs();
    $('#dlg-wv').close();
    renderAll();
    showToast(`世界观「${saved.name}」已保存`);
  });

  $('#btn-del-wv').addEventListener('click', async () => {
    const id = $('#wv-id').value;
    if (!id) return;
    await storage.deleteWorldview(id);
    dbData = await storage.listAll();
    appState.activeWorldviewId = dbData.worldviews[0]?.id || '';
    const nextWv = getActiveWorldview();
    if (nextWv) applyEraAndCharGender(nextWv.era, appState.charGender);
    appState.activeClanId = getScopedClans()[0]?.id || '';
    persistPrefs();
    $('#dlg-wv').close();
    renderAll();
    showToast('已删除世界观');
  });

  // ── 弹窗：自定义词条 ──

  $('#btn-custom-entry').addEventListener('click', () => {
    renderCustomEntriesList();
    $('#dlg-custom').showModal();
  });

  $('#form-custom-char').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ch = $('#cc-char').value.trim();
    if (!ch) return;
    const py = $('#cc-pinyin').value.trim();
    const tone = Number($('#cc-tone').value) || 1;
    const clusters = $('#cc-clusters').value.split(/[,，\s]+/).filter(Boolean);
    await storage.saveCustomEntry({
      kind: 'char',
      data: {
        c: ch,
        p: [py],
        b: py.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
        t: tone,
        pz: tone <= 2 ? '平' : '仄',
        wx: $('#cc-wx').value,
        r: $('#cc-rad').value.trim(),
        gen: $('#cc-gen').value,
        cl: clusters,
        g: $('#cc-gloss').value.trim(),
      },
    });
    dbData = await storage.listAll();
    rebuildIndexWithCustom();
    renderCustomEntriesList();
    renderAll();
    e.target.reset();
    showToast(`已添加自定义用字「${ch}」`);
  });

  $('#form-custom-surname').addEventListener('submit', async (e) => {
    e.preventDefault();
    const kind = $('#cs-kind').value;
    const name = $('#cs-name').value.trim();
    const py = $('#cs-pinyin').value.trim();
    const note = $('#cs-note').value.trim();
    if (!name) return;
    const payload = { kind, name, pinyin: py || name };
    if (kind === 'shi') {
      payload.xing = note ? [note] : [];
      payload.originType = '自创';
      payload.era = '架空';
      payload.note = note ? `自设氏源：${note}` : '自设氏族';
    } else if (kind === 'xing') {
      payload.origin = note || '自设上古姓';
      payload.era = '上古';
      payload.featured = true;
    } else {
      payload.place = note || '自设';
      payload.note = note || '';
      payload.era = '架空';
      payload.rank = 999;
    }
    await storage.saveCustomEntry({ kind: 'surname', data: payload });
    dbData = await storage.listAll();
    rebuildIndexWithCustom();
    renderCustomEntriesList();
    renderAll();
    e.target.reset();
    showToast(`已添加「${name}」`);
  });

  // ── 弹窗：JSON 导入导出 ──

  $('#btn-io').addEventListener('click', () => $('#dlg-io').showModal());

  $('#btn-export-json').addEventListener('click', async () => {
    const bundle = await storage.exportBundle();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `name-lab-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('已导出设定集 JSON');
  });

  $('#file-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      await storage.importBundle(obj, $('#sel-import-mode').value);
      dbData = await storage.listAll();
      rebuildIndexWithCustom();
      const wv = getActiveWorldview();
      if (wv) applyEraAndCharGender(wv.era, appState.charGender);
      renderAll();
      $('#dlg-io').close();
      showToast('设定集导入成功');
    } catch (err) {
      showToast(`导入失败：${err.message || err}`);
    } finally {
      e.target.value = '';
    }
  });
}

// ── 启动入口 ──

async function boot() {
  try {
    const [chars, lookup, surnames, ziRelations, classics] = await Promise.all([
      fetch('./data/chars.json').then((r) => r.json()),
      fetch('./data/lookup.json').then((r) => r.json()),
      fetch('./data/surnames.json').then((r) => r.json()),
      fetch('./data/zi_relations.json').then((r) => r.json()),
      fetch('./data/classics.json').then((r) => r.json()),
    ]);
    rawCorpus = { chars, lookup, surnames, ziRelations, classics };

    storage = await createStorage();
    await storage.seedDefaultsIfNeeded();
    dbData = await storage.listAll();

    // 初次启动未显式选择自由模式时，默认落到第一个世界观
    if (prefs.activeWorldviewId === undefined && dbData.worldviews.length) {
      appState.activeWorldviewId = dbData.worldviews[0].id;
    }
    const wv = getActiveWorldview();
    if (wv && !prefs.activeEraId) {
      applyEraAndCharGender(wv.era, appState.charGender);
    }
    if (!appState.activeClanId) {
      appState.activeClanId = getScopedClans()[0]?.id || '';
    }

    rebuildIndexWithCustom();
    syncZiAffixesForGender(null, appState.charGender);
    populateRadicalDropdown();
    bindEvents();
    renderAll();
    inspectCharInFooter(getCurrentSlotState().ming1 || '渊');
  } catch (err) {
    console.error(err);
    document.body.innerHTML = `<pre style="padding:24px;color:#f87171;">Name Lab 初始化失败：${escapeHtml(err.stack || err)}</pre>`;
  }
}

boot();
