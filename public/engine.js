// Name Lab — 纯前端规则化古代起名引擎 (ESM，零依赖，浏览器与 bun test 共用)

export const WUXING_ORDER = ['木', '火', '土', '金', '水'];

export function nextShengWuxing(wx) {
  const idx = WUXING_ORDER.indexOf(wx);
  if (idx === -1) return '木';
  return WUXING_ORDER[(idx + 1) % WUXING_ORDER.length];
}

export function wuxingForGeneration(startWx, generationNumber) {
  const idx = WUXING_ORDER.indexOf(startWx);
  if (idx === -1 || !generationNumber || generationNumber < 1) return '';
  return WUXING_ORDER[(idx + generationNumber - 1) % WUXING_ORDER.length];
}

// ── 语料索引构建 ──

export function createCorpusIndex(raw) {
  const chars = Array.isArray(raw.chars) ? [...raw.chars] : [];
  const lookup = raw.lookup || {};
  const surnames = raw.surnames || {};
  const ziRelations = raw.ziRelations || {};
  const classics = raw.classics || { lines: [] };

  // 合并用户自定义扩展词条（来自 IndexedDB）
  if (Array.isArray(raw.customChars)) {
    for (const cc of raw.customChars) {
      if (!cc?.c) continue;
      const existingIdx = chars.findIndex((x) => x.c === cc.c);
      const normalized = {
        c: cc.c,
        p: Array.isArray(cc.p) ? cc.p : [cc.p || cc.c],
        b: cc.b || '',
        t: Number(cc.t) || 1,
        pz: cc.pz || ((Number(cc.t) || 1) <= 2 ? '平' : '仄'),
        rs: cc.rs ? 1 : 0,
        ini: cc.ini || '',
        fin: cc.fin || '',
        r: cc.r || '',
        s: Number(cc.s) || 0,
        wx: cc.wx || '土',
        era: Array.isArray(cc.era) && cc.era.length ? cc.era : ['架空', '上古', '汉魏', '唐宋', '明清'],
        gen: cc.gen || '通',
        style: Array.isArray(cc.style) && cc.style.length ? cc.style : ['清雅'],
        img: Array.isArray(cc.img) && cc.img.length ? cc.img : ['雅辞'],
        rare: Number(cc.rare) || 2,
        cl: Array.isArray(cc.cl) ? cc.cl : [],
        g: cc.g || '自定义字条',
        w: Number(cc.w) || 5000,
        custom: true,
      };
      if (existingIdx >= 0) chars[existingIdx] = { ...chars[existingIdx], ...normalized };
      else chars.unshift(normalized);
    }
  }

  const charMap = new Map();
  const clusterMap = new Map();
  const radicalCounts = new Map();

  for (const ch of chars) {
    charMap.set(ch.c, ch);
    if (ch.r) {
      radicalCounts.set(ch.r, (radicalCounts.get(ch.r) || 0) + 1);
    }
    for (const cl of ch.cl || []) {
      if (!clusterMap.has(cl)) clusterMap.set(cl, []);
      clusterMap.get(cl).push(ch);
    }
  }

  const sortedRadicals = Array.from(radicalCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([radical, count]) => ({ radical, count }));

  const ancientXing = [...(surnames.ancientXing || [])];
  const ancientShi = [...(surnames.ancientShi || [])];
  const singleSurnames = [...(surnames.singleSurnames || [])];
  const compoundSurnames = [...(surnames.compoundSurnames || [])];

  if (Array.isArray(raw.customSurnames)) {
    for (const cs of raw.customSurnames) {
      if (!cs?.name) continue;
      if (cs.kind === 'xing') ancientXing.unshift({ ...cs, custom: true });
      else if (cs.kind === 'shi') ancientShi.unshift({ ...cs, custom: true });
      else if (cs.name.length > 1) compoundSurnames.unshift({ ...cs, custom: true });
      else singleSurnames.unshift({ ...cs, custom: true });
    }
  }

  const xingMap = new Map(ancientXing.map((x) => [x.name, x]));
  const shiMap = new Map(ancientShi.map((x) => [x.name, x]));
  const surnameInfoMap = new Map();
  for (const s of [...singleSurnames, ...compoundSurnames]) {
    if (!surnameInfoMap.has(s.name)) surnameInfoMap.set(s.name, s);
  }

  const ziPairsByMing = new Map();
  for (const pair of ziRelations.pairs || []) {
    if (!ziPairsByMing.has(pair.ming)) ziPairsByMing.set(pair.ming, []);
    ziPairsByMing.get(pair.ming).push(pair);
  }

  const lines = classics.lines || [];
  const classicsByChar = new Map();
  for (let i = 0; i < lines.length; i++) {
    const txt = lines[i][2] || '';
    const seen = new Set();
    for (const ch of txt) {
      if (seen.has(ch)) continue;
      const code = ch.charCodeAt(0);
      if (code >= 0x4e00 && code <= 0x9fff) {
        seen.add(ch);
        if (!classicsByChar.has(ch)) classicsByChar.set(ch, []);
        classicsByChar.get(ch).push(i);
      }
    }
  }

  return {
    chars,
    charMap,
    lookup,
    clusterMap,
    sortedRadicals,
    ancientXing,
    ancientShi,
    shang: surnames.shang || {},
    zhou: surnames.zhou || {},
    singleSurnames,
    compoundSurnames,
    xingMap,
    shiMap,
    surnameInfoMap,
    ziRelations,
    ziPairsByMing,
    classicLines: lines,
    classicsByChar,
  };
}

/**
 * 查询任意汉字（优先精选库，降级到 8188 通用字库）
 */
export function inspectChar(index, ch) {
  if (!ch) return null;
  if (index.charMap.has(ch)) {
    return { ...index.charMap.get(ch), curated: true };
  }
  const lk = index.lookup[ch];
  if (lk) {
    return {
      c: ch,
      p: [lk[0]],
      b: lk[0].normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
      t: lk[1],
      pz: lk[2],
      r: lk[3],
      s: lk[4],
      wx: lk[5],
      rs: lk[6],
      ini: lk[7],
      fin: lk[8],
      era: [],
      gen: '通',
      style: [],
      img: [],
      rare: 3,
      cl: [],
      g: '通用汉字库收录（未入精选字义）',
      curated: false,
    };
  }
  return {
    c: ch,
    p: ['?'],
    b: '',
    t: 0,
    pz: '?',
    r: '',
    s: 0,
    wx: '',
    rs: 0,
    ini: '',
    fin: '',
    era: [],
    gen: '通',
    style: [],
    img: [],
    rare: 3,
    cl: [],
    g: '生僻或非标准字，未收音韵',
    curated: false,
  };
}

export function inspectText(index, text) {
  const out = [];
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0x4e00 && code <= 0x9fff) {
      out.push(inspectChar(index, ch));
    }
  }
  return out;
}

// ── 历史时代定义（一世界观对应一主时代；西周春秋与夏商随人物性别自动切换称谓槽位） ──

export const ERAS = [
  {
    id: 'zhou',
    name: '西周春秋',
    shortName: '西周春秋',
    eraTag: '上古',
    hasGenderRitual: true,
    defaultRuleSetId: 'zhou_male',
    ruleSetByGender: { male: 'zhou_male', female: 'zhou_female' },
    summary: '姓氏分离体例：男子称「氏+名」与表字，女子称「行第/国/谥 + 古姓」；随人物性别自动切换槽位。',
  },
  {
    id: 'shang',
    name: '夏商日名',
    shortName: '夏商',
    eraTag: '上古',
    hasGenderRitual: true,
    defaultRuleSetId: 'shang',
    ruleSetByGender: { male: 'shang', female: 'shang' },
    summary: '商代王室与贵族突出「前辞 + 十天干日名」（如武丁、祖乙）及女性「妇 + 族名」（如妇好）；随人物性别适配前辞与日名。',
  },
  {
    id: 'han_wei',
    name: '秦汉魏晋',
    shortName: '秦汉魏晋',
    eraTag: '汉魏',
    hasGenderRitual: false,
    defaultRuleSetId: 'han_wei',
    ruleSetByGender: { male: 'han_wei', female: 'han_wei' },
    summary: '姓氏合流，两汉魏晋风尚崇尚单字名与郡望世家（兼行“之”字名），冠礼取字与名形成训诂照应。',
  },
  {
    id: 'tang_qing',
    name: '唐宋明清',
    shortName: '唐宋明清',
    eraTag: '唐宋',
    hasGenderRitual: false,
    defaultRuleSetId: 'tang_qing',
    ruleSetByGender: { male: 'tang_qing', female: 'tang_qing' },
    summary: '宗族行辈制成熟：支持显性字辈诗（前置/后置）、同偏旁隐性辈分、五行相生轮转与文人别号。',
  },
  {
    id: 'custom_ancient',
    name: '古风架空',
    shortName: '古风架空',
    eraTag: '架空',
    hasGenderRitual: false,
    defaultRuleSetId: 'custom_ancient',
    ruleSetByGender: { male: 'custom_ancient', female: 'custom_ancient' },
    summary: '面向架空朝代、仙侠门派或角色卡创作：自由开关字辈排行、双名、表字与道号/尊号。',
  },
];

export function getEras() {
  return [...ERAS];
}

export function getEra(id) {
  return ERAS.find((e) => e.id === id) || ERAS[0];
}

export function resolveRuleSetForEra(eraId, ritualGender = 'male') {
  const era = getEra(eraId);
  const g = ritualGender === 'female' || ritualGender === '女' ? 'female' : 'male';
  return era.ruleSetByGender?.[g] || era.defaultRuleSetId;
}

export function eraFromRuleSetId(ruleSetId) {
  if (ruleSetId === 'zhou_male' || ruleSetId === 'zhou_female') return 'zhou';
  if (ruleSetId === 'shang') return 'shang';
  if (ruleSetId === 'han_wei') return 'han_wei';
  if (ruleSetId === 'tang_qing') return 'tang_qing';
  if (ruleSetId === 'custom_ancient') return 'custom_ancient';
  return 'tang_qing';
}

export function migrateEraId(val) {
  if (ERAS.some((e) => e.id === val)) return val;
  if (val === '上古' || val === 'zhou_male' || val === 'zhou_female') return 'zhou';
  if (val === '夏商') return 'shang';
  if (val === '汉魏') return 'han_wei';
  if (val === '唐宋' || val === '明清') return 'tang_qing';
  if (val === '架空') return 'custom_ancient';
  return 'tang_qing';
}

// ── 规则体例注册表（RuleSet Registry，预留多文化扩展接口） ──

const RULE_SETS = [];

export function registerRuleSet(ruleSet) {
  const idx = RULE_SETS.findIndex((r) => r.id === ruleSet.id);
  if (idx >= 0) RULE_SETS[idx] = ruleSet;
  else RULE_SETS.push(ruleSet);
}

export function getRuleSets() {
  return [...RULE_SETS];
}

export function getRuleSet(id) {
  return RULE_SETS.find((r) => r.id === id) || RULE_SETS[0];
}

const TONE_VOWEL_NUM = {
  ā: 1, á: 2, ǎ: 3, à: 4,
  ē: 1, é: 2, ě: 3, è: 4,
  ī: 1, í: 2, ǐ: 3, ì: 4,
  ō: 1, ó: 2, ǒ: 3, ò: 4,
  ū: 1, ú: 2, ǔ: 3, ù: 4,
  ǖ: 1, ǘ: 2, ǚ: 3, ǜ: 4,
};

function splitToneSyllables(py, expectedCount) {
  if (!py) return [];
  const trimmed = py.trim();
  if (trimmed.includes(' ')) return trimmed.split(/\s+/);
  if (expectedCount <= 1) return [trimmed];
  // Match pinyin syllable chunks ending before the next onset consonant after a tone vowel
  const chunks = [];
  let cur = '';
  let seenTone = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (seenTone && /[bcdfghjklmnpqrstwxyz]/.test(ch)) {
      const prev = trimmed[i - 1] || '';
      const next = trimmed[i + 1] || '';
      // Keep coda -n / -ng / -r attached to current syllable unless followed by a vowel
      const isNasalCoda = (ch === 'n' && next === 'g' && !/[aeiouüvāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(trimmed[i + 2] || ''))
        || ((ch === 'n' || ch === 'r') && !/[aeiouüvāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(next))
        || (ch === 'g' && prev === 'n' && !/[aeiouüvāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(next));
      if (!isNasalCoda) {
        chunks.push(cur);
        cur = ch;
        seenTone = false;
        continue;
      }
    }
    cur += ch;
    if (TONE_VOWEL_NUM[ch]) seenTone = true;
  }
  if (cur) chunks.push(cur);
  return chunks.length === expectedCount ? chunks : [];
}

function toneOfSyllable(syl) {
  for (const ch of syl || '') {
    if (TONE_VOWEL_NUM[ch]) return TONE_VOWEL_NUM[ch];
  }
  return 5;
}

export function inspectSurnameText(index, text, kind = 'surname') {
  const chars = inspectText(index, text);
  if (!chars.length) return chars;
  const infoObj = kind === 'xing'
    ? (index.xingMap.get(text) || index.surnameInfoMap.get(text))
    : (kind === 'shi'
      ? (index.shiMap.get(text) || index.surnameInfoMap.get(text))
      : (index.surnameInfoMap.get(text) || index.shiMap.get(text) || index.xingMap.get(text)));
  if (!infoObj?.pinyin) return chars;
  const syls = splitToneSyllables(infoObj.pinyin, chars.length);
  if (syls.length !== chars.length) return chars;
  return chars.map((chObj, i) => {
    const syl = syls[i];
    const t = toneOfSyllable(syl);
    return {
      ...chObj,
      p: [syl, ...chObj.p.filter((x) => x !== syl)],
      b: syl.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
      t,
      pz: t <= 2 ? '平' : '仄',
    };
  });
}

function getSurnamePinyin(index, text) {
  if (!text) return '';
  if (index.surnameInfoMap.has(text)) return index.surnameInfoMap.get(text).pinyin;
  if (index.xingMap.has(text)) return index.xingMap.get(text).pinyin;
  if (index.shiMap.has(text)) return index.shiMap.get(text).pinyin;
  return inspectText(index, text).map((x) => x.p[0]).join('');
}

export function slotEnableKey(slotId) {
  return `enable${slotId.charAt(0).toUpperCase()}${slotId.slice(1)}`;
}

export function isSlotEnabled(ruleSet, slotId, state) {
  const slot = ruleSet?.slots?.find((s) => s.id === slotId);
  if (!slot) return false;
  if (!slot.optionalToggle) return true;
  const key = slotEnableKey(slotId);
  if (typeof state?.[key] === 'boolean') return state[key];
  return slot.defaultOn !== false;
}

function defaultComposeModern(index, state, ruleSet, labelMap = {}) {
  const xing = (state.xing || '').trim();
  const zibei = isSlotEnabled(ruleSet, 'zibei', state) ? (state.zibei || '').trim() : '';
  const m1 = (state.ming1 || '').trim();
  const m2 = isSlotEnabled(ruleSet, 'ming2', state) ? (state.ming2 || '').trim() : '';
  const zi = (state.zi || '').trim();
  const hao = isSlotEnabled(ruleSet, 'hao', state) ? (state.hao || '').trim() : '';
  const zibeiPos = state.zibeiPos === 'after' ? 'after' : 'before';

  let ming = '';
  if (zibei) {
    ming = zibeiPos === 'after' ? `${m1}${zibei}${m2}` : `${zibei}${m1}${m2}`;
  } else {
    ming = `${m1}${m2}`;
  }
  const fullName = `${xing}${ming}`;
  const forms = [];
  if (fullName) forms.push({ label: labelMap.full || '姓名全称', value: fullName, note: '正式文书与日常姓名' });
  if (zi) {
    forms.push({
      label: labelMap.zi || '姓字合称 / 尊称',
      value: xing ? `${xing}${zi}` : zi,
      note: `名「${ming || '—'}」，字「${zi}」；同辈平交或敬称常呼表字`,
    });
  }
  if (hao) {
    forms.push({
      label: '别号 / 道号',
      value: xing ? `${xing}${hao}` : hao,
      note: `自号或雅号「${hao}」`,
    });
  }
  const ritualNotes = [];
  if (xing && index.surnameInfoMap.has(xing)) {
    const info = index.surnameInfoMap.get(xing);
    if (info.place) ritualNotes.push(`「${xing}」郡望参考：${info.place}${info.note ? `（${info.note}）` : ''}`);
    if (info.era === '北朝' && labelMap.eraHint === '汉魏') {
      ritualNotes.push(`提示：「${xing}」多见于魏晋南北朝以后（鲜卑/胡汉复姓），若设定在两汉初期需留意时代渊源。`);
    }
  }
  return {
    displayName: fullName || '待选取',
    ming,
    formalRecord: [
      xing ? `姓「${xing}」` : '',
      ming ? `名「${ming}」` : '',
      zi ? `字「${zi}」` : '',
      hao ? `号「${hao}」` : '',
    ].filter(Boolean).join(' · ') || '请在中间槽位点击或输入构字',
    forms,
    ritualNotes,
  };
}

// 注册内置 6 套古代体例（后续可通过 registerRuleSet 挂载西幻 / 日系等体例）
registerRuleSet({
  id: 'zhou_male',
  cultureGroup: 'ancient_cn',
  name: '西周春秋 · 男子',
  eraTag: '上古',
  summary: '姓氏分离制：男子称「氏」不称「姓」，日常称「氏+名」或「排行+字」，谱系需兼载古姓与氏源。',
  slots: [
    { id: 'xing', label: '古姓', kind: 'xing', required: true, help: '宗法源姓（姬/姜/嬴/芈/子等）' },
    { id: 'shi', label: '氏', kind: 'shi', required: true, help: '男子称氏（国/邑/官/字/行；可随古姓过滤）' },
    { id: 'rank', label: '行第', kind: 'rank', required: false, optionalToggle: true, defaultOn: true, help: '伯/仲/叔/季/孟排行' },
    { id: 'ming1', label: '名·首字', kind: 'char', required: true, help: '私名首字' },
    { id: 'ming2', label: '名·次字', kind: 'char', required: false, optionalToggle: true, defaultOn: false, help: '先秦多单名，亦可双名（如重耳/无忌）' },
    { id: 'zi', label: '表字', kind: 'zi', required: false, help: '冠礼取字，常与行第搭配' },
    { id: 'honorific', label: '尊称/谥', kind: 'honorific', required: false, optionalToggle: true, defaultOn: false, help: '如 子/公/生/父' },
  ],
  compose(state, index) {
    const xing = (state.xing || '').trim();
    const shi = (state.shi || '').trim();
    const rank = isSlotEnabled(this, 'rank', state) ? (state.rank || '').trim() : '';
    const m1 = (state.ming1 || '').trim();
    const m2 = isSlotEnabled(this, 'ming2', state) ? (state.ming2 || '').trim() : '';
    const zi = (state.zi || '').trim();
    const hon = isSlotEnabled(this, 'honorific', state) ? (state.honorific || '').trim() : '';
    const ming = `${m1}${m2}`;
    const daily = `${shi}${ming}` || ming || shi || '待选取';

    const forms = [];
    if (shi || ming) {
      forms.push({ label: '史书 / 常见称谓', value: `${shi}${ming}`, note: '三代男子称氏+名（如 晋重耳、屈原、管仲）' });
    }
    if (xing || shi || ming) {
      forms.push({
        label: '宗谱礼制全要素',
        value: `${xing ? xing + '姓' : '未定姓'}${shi ? ' · ' + shi + '氏' : ''}${ming ? ' · 名' + ming : ''}${zi ? ' · 字' + zi : ''}`,
        note: '先秦不可直接把“姓”和“名”连呼为“姬重耳”',
      });
    }
    if (zi) {
      const rankZi = rank && !zi.startsWith(rank) ? `${rank}${zi}` : zi;
      forms.push({ label: '敬称 / 称字', value: `${shi ? shi + rankZi : rankZi}${hon}`, note: '同辈及尊者称其氏+排行+字，或直接称字' });
    } else if (rank && shi) {
      forms.push({ label: '行第称呼', value: `${shi}${rank}`, note: '先秦公族常称 氏+行第' });
    }
    if (hon && (shi || ming)) {
      forms.push({ label: '尊号 / 师称', value: `${shi || ming}${hon}`, note: '如某子、某公' });
    }

    const ritualNotes = [];
    if (xing && shi && index.shiMap.has(shi)) {
      const shiObj = index.shiMap.get(shi);
      if (shiObj.xing?.length && !shiObj.xing.includes(xing)) {
        ritualNotes.push(`考据提醒：传统上「${shi}氏」多出自【${shiObj.xing.join(' / ')}姓】（${shiObj.note}），当前所选古姓为「${xing}」，若非架空支系建议留意。`);
      } else {
        ritualNotes.push(`氏源考据：${shiObj.xing.join('/')}姓 · ${shi}氏（以${shiObj.originType}为氏，${shiObj.era}）— ${shiObj.note}`);
      }
    }
    if (xing && !shi) {
      ritualNotes.push('三代男子通常“称氏不称姓”，建议补选一个「氏」槽位。');
    }

    return {
      displayName: daily,
      ming,
      formalRecord: `${xing ? xing + '姓' : '—'}${shi ? ' ' + shi + '氏' : ''}${ming ? ' 名' + ming : ''}${zi ? ' 字' + zi : ''}`.trim(),
      forms,
      ritualNotes,
    };
  },
});

registerRuleSet({
  id: 'zhou_female',
  cultureGroup: 'ancient_cn',
  name: '西周春秋 · 女子',
  eraTag: '上古',
  summary: '女子称「姓」：常见「孟仲叔季排行 + 姓」「母国/夫国 + 姓」或「谥号 + 姓」（如 孟姜、齐姜、息妫、文姜）。',
  slots: [
    { id: 'stateOrShi', label: '国 / 氏 / 谥', kind: 'zhouFemalePrefix', required: false, optionalToggle: true, defaultOn: true, help: '母国、夫国或谥号（齐/息/文/宣等）' },
    { id: 'rank', label: '行第', kind: 'rankFemale', required: false, optionalToggle: true, defaultOn: true, help: '孟/伯/仲/叔/季' },
    { id: 'xing', label: '古姓', kind: 'xing', required: true, help: '女子必须标明母族本姓（姜/姬/嬴/妫/芈/姒等）' },
    { id: 'ming1', label: '私名(选填)', kind: 'char', required: false, optionalToggle: true, defaultOn: false, help: '西周春秋史书少载女子私名，战国以后渐增' },
    { id: 'zi', label: '笄字(选填)', kind: 'zi', required: false, help: '女子及笄亦可取字' },
  ],
  compose(state, index) {
    const prefix = isSlotEnabled(this, 'stateOrShi', state) ? (state.stateOrShi || '').trim() : '';
    const rank = isSlotEnabled(this, 'rank', state) ? (state.rank || '').trim() : '';
    const xing = (state.xing || '').trim();
    const m1 = isSlotEnabled(this, 'ming1', state) ? (state.ming1 || '').trim() : '';
    const zi = (state.zi || '').trim();

    const forms = [];
    if (rank && xing) forms.push({ label: '行第称姓（未嫁/通用）', value: `${rank}${xing}`, note: '长幼排行 + 本姓（如 孟姜、叔姬、季芈）' });
    if (prefix && xing) forms.push({ label: '国/氏/谥 + 姓（已嫁/史称）', value: `${prefix}${xing}`, note: '以夫国、母国或谥号冠于本姓前（如 齐姜、息妫、文姜）' });
    if (prefix && rank && xing) forms.push({ label: '全称形式', value: `${prefix}${rank}${xing}`, note: '如 晋文嬴、齐孟姜' });
    if (m1) forms.push({ label: '私名 / 文学称呼', value: `${prefix || ''}${xing ? '' : ''}${m1}`, note: '春秋末战国以后（或古风小说）可附私名' });

    const primary = (prefix && xing) ? `${prefix}${xing}` : (rank && xing ? `${rank}${xing}` : (xing || m1 || '待选取'));
    const ritualNotes = [];
    if (xing && index.xingMap.has(xing)) {
      ritualNotes.push(`本姓渊源：${index.xingMap.get(xing).origin}`);
    }
    ritualNotes.push('礼制提示：先秦贵族女子出嫁后在史书中常以“夫国/母国/谥 + 本姓”称之，同族姐妹以“孟/仲/叔/季 + 姓”区分。');

    return {
      displayName: m1 ? `${primary}（名${m1}）` : primary,
      ming: m1,
      formalRecord: `${xing ? xing + '姓' : '—'}${rank ? ' · 行第' + rank : ''}${prefix ? ' · 冠' + prefix : ''}${m1 ? ' · 名' + m1 : ''}${zi ? ' · 字' + zi : ''}`,
      forms,
      ritualNotes,
    };
  },
});

registerRuleSet({
  id: 'shang',
  cultureGroup: 'ancient_cn',
  name: '夏商 · 日名与族氏',
  eraTag: '上古',
  summary: '商代王室与贵族突出「前辞 + 十天干日名」（如 武丁、祖乙）及女性「妇 + 族名」（如 妇好）；夏代则呈早期族氏 + 单字私名。',
  slots: [
    { id: 'shi', label: '族氏 / 邦国', kind: 'shangClan', required: false, optionalToggle: true, defaultOn: true, help: '子/殷/微/箕/雀/伊/傅/夏后等早期族氏' },
    { id: 'preTitle', label: '前辞 / 称谓', kind: 'shangPre', required: false, optionalToggle: true, defaultOn: true, help: '男子用 大/祖/武/文/中/小/且；女子用 妇/母/妣' },
    { id: 'stem', label: '日干 / 族名', kind: 'stem', required: true, help: '商代十天干日名（甲乙丙丁…）或早商私名' },
    { id: 'ming1', label: '私名(选填)', kind: 'char', required: false, optionalToggle: true, defaultOn: false, help: '可另附生前私名（如汤名履，纣名受）' },
  ],
  compose(state) {
    const clan = isSlotEnabled(this, 'shi', state) ? (state.shi || '').trim() : '';
    const pre = isSlotEnabled(this, 'preTitle', state) ? (state.preTitle || '').trim() : '';
    const stem = (state.stem || '').trim();
    const m1 = isSlotEnabled(this, 'ming1', state) ? (state.ming1 || '').trim() : '';
    const main = `${pre}${stem}` || clan || m1 || '待选取';

    const forms = [];
    if (pre || stem) forms.push({ label: '商代日名 / 称谓', value: `${pre}${stem}`, note: '卜辞常见称呼（如 武丁、祖甲、妇好）' });
    if (clan && (pre || stem)) forms.push({ label: '冠族氏全称', value: `${clan} · ${pre}${stem}`, note: '标明所属亚族或封地' });
    if (m1) forms.push({ label: '生前私名', value: `${clan ? clan : ''}${m1}`, note: '商王及贵族生前常另有私名，庙号用日干' });

    return {
      displayName: main,
      ming: m1 || stem,
      formalRecord: `${clan ? clan + '族' : ''}${pre || stem ? ' · 日名/称谓「' + pre + stem + '」' : ''}${m1 ? ' · 私名「' + m1 + '」' : ''}`,
      forms,
      ritualNotes: [
        '夏商时期尚无后世成熟“表字”与“字辈诗”；商代贵族以生辰或祭日天干立日名，女性常见「妇 + 母族名」形式。',
      ],
    };
  },
});

registerRuleSet({
  id: 'han_wei',
  cultureGroup: 'ancient_cn',
  name: '秦汉魏晋 · 单名与郡望',
  eraTag: '汉魏',
  summary: '姓氏合流，两汉魏晋风尚崇尚「单字名」（兼行“之”字名），世族讲究郡望，冠礼取字与名形成训诂照应。',
  slots: [
    { id: 'xing', label: '姓氏 / 复姓', kind: 'surname', required: true, help: '含单姓与两汉魏晋复姓（司马/诸葛/夏侯等）' },
    { id: 'ming1', label: '名·首字', kind: 'char', required: true, help: '单名核心字' },
    { id: 'ming2', label: '名·次字', kind: 'char', required: false, optionalToggle: true, defaultOn: false, help: '可选双名，或魏晋名士“之”字名' },
    { id: 'zi', label: '表字', kind: 'zi', required: false, help: '由名推导同义/反义/典故/排行表字' },
  ],
  compose(state, index) {
    return defaultComposeModern(index, state, this, {
      full: '姓名全称',
      zi: '尊称 / 表字',
      eraHint: '汉魏',
    });
  },
});

registerRuleSet({
  id: 'tang_qing',
  cultureGroup: 'ancient_cn',
  name: '唐宋明清 · 宗族字辈',
  eraTag: '唐宋',
  summary: '宗族行辈制成熟：支持「姓 + 字辈 + 名」或「姓 + 名 + 字辈」显性排辈，亦可设定同偏旁或五行相生的隐性辈分。',
  slots: [
    { id: 'xing', label: '姓氏', kind: 'surname', required: true, help: '宗族本姓' },
    { id: 'zibei', label: '字辈', kind: 'zibei', required: false, optionalToggle: true, defaultOn: true, help: '可从家族字辈诗点选某一代，或手动填辈字' },
    { id: 'ming1', label: '名·一', kind: 'char', required: true, help: '与字辈组双名；若无字辈也可单名' },
    { id: 'ming2', label: '名·二', kind: 'char', required: false, optionalToggle: true, defaultOn: false, help: '不使用字辈时可作双名第二字' },
    { id: 'zi', label: '表字', kind: 'zi', required: false, help: '名与字互训、反义或典故相成' },
    { id: 'hao', label: '别号 / 斋号', kind: 'text', required: false, optionalToggle: true, defaultOn: false, help: '唐宋以后文人雅号（如 晦庵、放翁、清照居士）' },
  ],
  compose(state, index) {
    return defaultComposeModern(index, state, this, {
      full: '宗谱大名',
      zi: '平交尊称（姓+字）',
    });
  },
});

registerRuleSet({
  id: 'custom_ancient',
  cultureGroup: 'ancient_cn',
  name: '古风架空 · 自由工坊',
  eraTag: '架空',
  summary: '面向架空朝代、仙侠门派或角色卡创作：可自由开关上古氏源、字辈排行、双名、表字与道号/封号，保留完整规则筛选力。',
  slots: [
    { id: 'xing', label: '姓 / 氏', kind: 'surnameOrClan', required: true, help: '单姓、复姓、古姓或自创国姓' },
    { id: 'zibei', label: '字辈 / 派字', kind: 'zibei', required: false, optionalToggle: true, defaultOn: false, help: '宗门/家族辈分（如 清/玄/景/昭）' },
    { id: 'ming1', label: '名·一', kind: 'char', required: true, help: '主字根' },
    { id: 'ming2', label: '名·二', kind: 'char', required: false, optionalToggle: true, defaultOn: true, help: '双名第二字' },
    { id: 'zi', label: '字', kind: 'zi', required: false, help: '表字联动' },
    { id: 'hao', label: '道号 / 尊号', kind: 'text', required: false, optionalToggle: true, defaultOn: true, help: '散人道号、军中绰号或别号' },
  ],
  compose(state, index) {
    return defaultComposeModern(index, state, this, {
      full: '角色名号',
      zi: '表字称谓',
    });
  },
});

// ── 候选筛选引擎（选取化而非盲盒随机） ──

function matchesSearch(search, texts) {
  if (!search) return true;
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return texts.some((t) => String(t || '').toLowerCase().includes(q));
}

const COMMON_ZIBEI_POOL = Array.from(new Set(Array.from(
  '景宏世承继绍启明元清正修齐治平崇德尚礼志远安康守恒文昌振宇延泽'
  + '维克永锡允怀敬慎忠孝仁义贤良方正光耀宗荣瑞祥祯祺邦国定泰弘毅秉钧'
  + '道宪训典纪纲伦常奕叶宣威显达载誉思敏学渊博朗润澄熙宣宁靖安裕达'
)));

function filterGeneralChars(index, filters = {}, boundClan = null, tabooSet = new Set(), search = '') {
  const effectiveRadical = filters.radical || (boundClan?.implicitRule?.type === 'radical' ? boundClan.implicitRule.value : '');
  const effectiveWx = filters.wuxing || (
    boundClan?.implicitRule?.type === 'wuxing_cycle' && boundClan.implicitRule.startWx
      ? wuxingForGeneration(boundClan.implicitRule.startWx, filters.generationNum || 1)
      : ''
  );

  const out = [];
  for (const ch of index.chars) {
    if (tabooSet.has(ch.c)) continue;
    if (filters.gender && filters.gender !== 'all') {
      if (ch.gen !== '通' && ch.gen !== filters.gender) continue;
    }
    if (filters.era && filters.era !== 'all') {
      if (ch.era?.length && !ch.era.includes(filters.era)) continue;
    }
    if (effectiveWx && ch.wx !== effectiveWx) continue;
    if (effectiveRadical && ch.r !== effectiveRadical) continue;
    if (filters.pingze && ch.pz !== filters.pingze) continue;
    if (filters.tone && Number(filters.tone) !== ch.t) continue;
    if (filters.imagery && !(ch.img || []).includes(filters.imagery)) continue;
    if (filters.style && !(ch.style || []).includes(filters.style)) continue;
    if (filters.maxRarity && ch.rare > Number(filters.maxRarity)) continue;
    if (search) {
      const matched = matchesSearch(search, [ch.c, ...ch.p, ch.b, ch.g, ch.r, ...(ch.img || [])]);
      if (!matched) continue;
    }
    out.push(ch);
  }

  // 若用户在搜索单字但不在精选库中，尝试从 8188 通用字库补出
  if (search.length === 1 && !index.charMap.has(search) && index.lookup[search] && !tabooSet.has(search)) {
    out.unshift(inspectChar(index, search));
  }
  return out;
}

const XING_ORIGIN_TONE = {
  姬: 'azure',
  姜: 'jade',
  妫: 'jade',
  嬴: 'crimson',
  芈: 'plum',
  姒: 'ochre',
  子: 'ochre',
};

const RANK_BADGE_MAP = {
  伯: { badge: '嫡长', tone: 'amber' },
  孟: { badge: '长行', tone: 'amber' },
  仲: { badge: '行二', tone: 'azure' },
  叔: { badge: '行三', tone: 'jade' },
  季: { badge: '最幼', tone: 'plum' },
  少: { badge: '支幼', tone: 'plum' },
};

const SAMPLE_HAOS = [
  { value: '沧浪子', badge: '隐逸', badgeTone: 'jade', detail: '化用《楚辞·渔父》“沧浪之水清兮”，清流自适' },
  { value: '青莲居士', badge: '诗韵居士', badgeTone: 'azure', detail: '盛唐文士雅尚（某莲/某山居士体例），高洁出尘' },
  { value: '晦庵', badge: '理学斋号', badgeTone: 'ochre', detail: '宋代文士“某庵/某斋”体例，涵养韬晦' },
  { value: '潜夫', badge: '汉魏古意', badgeTone: 'amber', detail: '两汉处士“某夫/某翁”体例，潜隐著书' },
  { value: '东坡居士', badge: '旷达居士', badgeTone: 'plum', detail: '以居地筑室为号，豁达从容' },
  { value: '易安居士', badge: '清雅雅号', badgeTone: 'crimson', detail: '取意安适从容，宋代才俊名士雅号体例' },
  { value: '清虚散人', badge: '方外道号', badgeTone: 'azure', detail: '“某散人/某真人”体例，潇洒虚静，亦宜仙侠架空' },
  { value: '松风道人', badge: '山林道号', badgeTone: 'jade', detail: '借松风泉石自喻，超逸清举' },
  { value: '南山樵客', badge: '山水行客', badgeTone: 'jade', detail: '“某山樵客/某溪渔父”，田园归隐气象' },
  { value: '云梦生', badge: '风流才俊', badgeTone: 'amber', detail: '“某生/某客”风雅体例，俊逸轻快' },
];

function buildZibeiCandidate(chInfo, { badge, badgeTone, featured, subTag = '', showMetaPz = true }) {
  const parts = [chInfo.p[0]];
  if (subTag) parts.push(subTag);
  parts.push(chInfo.wx, `${chInfo.r || '—'}部`);
  const pzText = `${chInfo.pz}${chInfo.rs ? '·入' : ''}`;
  if (showMetaPz) parts.push(pzText);
  return {
    value: chInfo.c,
    title: chInfo.c,
    pinyin: chInfo.p[0],
    subTag,
    wx: chInfo.wx,
    radical: chInfo.r || '—',
    pz: showMetaPz ? pzText : '',
    sub: parts.join(' · '),
    badge,
    badgeTone,
    featured,
    detail: chInfo.g,
  };
}

export function filterCandidates(index, slotId, slotKind, state, filters = {}, boundClan = null) {
  const tabooSet = new Set(Array.from(String(filters.tabooChars || '')).filter((c) => c.trim()));
  const search = (filters.search || '').trim();

  if (slotKind === 'text') {
    return SAMPLE_HAOS
      .filter((h) => matchesSearch(search, [h.value, h.badge, h.detail]))
      .map((h) => ({
        value: h.value,
        title: h.value,
        sub: '',
        badge: h.badge,
        badgeTone: h.badgeTone,
        detail: h.detail,
      }));
  }

  if (slotKind === 'xing') {
    return index.ancientXing
      .filter((x) => matchesSearch(search, [x.name, x.pinyin, x.origin]))
      .map((x) => ({
        value: x.name,
        title: x.name,
        pinyin: x.pinyin,
        sub: x.pinyin,
        badge: x.featured ? '大姓' : '古姓',
        badgeTone: x.featured ? 'amber' : 'ochre',
        detail: x.origin,
      }));
  }

  if (slotKind === 'shi') {
    const selectedXing = (state.xing || '').trim();
    const list = index.ancientShi.filter((s) => matchesSearch(search, [s.name, s.pinyin, s.note, s.originType, ...(s.xing || [])]));
    const matched = [];
    const others = [];
    for (const s of list) {
      const fitsXing = selectedXing && (s.xing || []).includes(selectedXing);
      const originTag = s.originType ? `以${s.originType}为氏` : '';
      const item = {
        value: s.name,
        title: s.name,
        pinyin: s.pinyin,
        subTag: originTag,
        sub: `${s.pinyin}${originTag ? ' · ' + originTag : ''}`,
        badge: fitsXing ? `${selectedXing}姓衍生` : `${(s.xing || []).join('/')}姓`,
        badgeTone: fitsXing ? 'amber' : (XING_ORIGIN_TONE[(s.xing || [])[0]] || 'neutral'),
        featured: Boolean(fitsXing),
        detail: `${s.era} | ${s.note}`,
      };
      if (fitsXing) matched.push(item);
      else others.push(item);
    }
    return [...matched, ...others];
  }

  if (slotKind === 'surname' || slotKind === 'surnameOrClan') {
    const typeFilter = filters.surnameType || 'all'; // all | single | compound | ancient
    const results = [];
    if (typeFilter === 'all' || typeFilter === 'compound') {
      for (const s of index.compoundSurnames) {
        if (!matchesSearch(search, [s.name, s.pinyin, s.place, s.note, s.era])) continue;
        results.push({
          value: s.name,
          title: s.name,
          pinyin: s.pinyin,
          subTag: s.place || '',
          sub: `${s.pinyin}${s.place ? ' · ' + s.place : ''}`,
          badge: s.era && s.era !== '通用' ? `${s.era}复姓` : '复姓',
          badgeTone: s.era === '先秦' ? 'amber' : (s.era === '汉晋' ? 'azure' : 'plum'),
          detail: s.note || `郡望：${s.place || '—'}`,
        });
      }
    }
    if (typeFilter === 'all' || typeFilter === 'single') {
      for (const s of index.singleSurnames) {
        if (!matchesSearch(search, [s.name, s.pinyin, s.place])) continue;
        results.push({
          value: s.name,
          title: s.name,
          pinyin: s.pinyin,
          subTag: s.place || '',
          sub: `${s.pinyin}${s.place ? ' · ' + s.place : ''}`,
          badge: `单姓 #${s.rank}`,
          badgeTone: s.rank <= 30 ? 'jade' : 'neutral',
          detail: `《百家姓》第 ${s.rank} 位，郡望 ${s.place || '—'}`,
        });
      }
    }
    if (typeFilter === 'ancient' || (slotKind === 'surnameOrClan' && typeFilter === 'all' && search)) {
      for (const s of index.ancientXing) {
        if (!matchesSearch(search, [s.name, s.pinyin, s.origin])) continue;
        results.push({
          value: s.name,
          title: s.name,
          pinyin: s.pinyin,
          sub: s.pinyin,
          badge: '上古姓',
          badgeTone: 'crimson',
          detail: s.origin,
        });
      }
    }
    return results;
  }

  if (slotKind === 'shangClan') {
    const clans = index.shang.clans || [];
    return clans
      .filter((c) => matchesSearch(search, [c]))
      .map((c) => ({ value: c, title: c, sub: '商代族氏/方国', badge: '商周', badgeTone: 'ochre' }));
  }

  if (slotKind === 'shangPre') {
    const gen = filters.gender;
    const male = index.shang.preTitlesMale || [];
    const female = index.shang.preTitlesFemale || [];
    const list = gen === '女' ? female : (gen === '男' ? male : [...male, ...female]);
    return list
      .filter((t) => matchesSearch(search, [t]))
      .map((t) => ({
        value: t,
        title: t,
        sub: female.includes(t) ? '女性称谓（妇/母/妣）' : '商代前辞/亲称/谥美称',
        badge: female.includes(t) ? '女辞' : '商辞',
        badgeTone: female.includes(t) ? 'crimson' : 'amber',
      }));
  }

  if (slotKind === 'stem') {
    const list = filters.gender === '女'
      ? [...(index.shang.femaleRoots || []), ...(index.shang.stems || [])]
      : [...(index.shang.stems || []), '汤', '履', '启', '受', '发', '相', '契'];
    return Array.from(new Set(list))
      .filter((c) => matchesSearch(search, [c, inspectChar(index, c).g]))
      .map((c) => {
        const info = inspectChar(index, c);
        const isStem = (index.shang.stems || []).includes(c);
        return {
          value: c,
          title: c,
          pinyin: info.p[0],
          wx: info.wx,
          sub: `${info.p[0]} · ${info.wx}`,
          badge: isStem ? '天干日名' : '商周私名',
          badgeTone: isStem ? 'amber' : 'plum',
          detail: info.g,
        };
      });
  }

  if (slotKind === 'rank' || slotKind === 'rankFemale') {
    const arr = slotKind === 'rankFemale'
      ? (index.zhou.femaleRanks || ['孟', '伯', '仲', '叔', '季'])
      : (index.zhou.maleRanks || ['伯', '仲', '叔', '季', '孟']);
    const notes = {
      伯: '嫡长子排行第一',
      孟: '庶长或女子长姐排行第一',
      仲: '排行第二',
      叔: '排行第三',
      季: '排行最幼（第四及末）',
      少: '幼少支系',
    };
    return arr.map((r) => {
      const meta = RANK_BADGE_MAP[r] || { badge: '行第', tone: 'neutral' };
      return { value: r, title: r, sub: notes[r] || '排行', badge: meta.badge, badgeTone: meta.tone };
    });
  }

  if (slotKind === 'zhouFemalePrefix') {
    const states = (index.zhou.femaleStatesOrShi || []).map((x) => ({
      value: x, title: x, sub: '国/氏冠称（如 齐姜、息妫）', badge: '国氏', badgeTone: 'azure',
    }));
    const posth = (index.zhou.femalePosthumous || []).map((x) => ({
      value: x, title: x, sub: '谥号冠称（如 文姜、宣姜）', badge: '谥号', badgeTone: 'plum',
    }));
    return [...states, ...posth].filter((x) => matchesSearch(search, [x.title, x.sub]));
  }

  if (slotKind === 'honorific') {
    return [
      { value: '子', title: '子', sub: '古代男子美称/卿大夫尊称', badge: '尊称', badgeTone: 'azure' },
      { value: '公', title: '公', sub: '诸侯及长老尊称', badge: '尊称', badgeTone: 'azure' },
      { value: '生', title: '生', sub: '儒士先生之称', badge: '尊称', badgeTone: 'jade' },
      { value: '父', title: '父', sub: '先秦男子美称（读 fǔ）', badge: '美称', badgeTone: 'amber' },
      { value: '君', title: '君', sub: '君子封君之称', badge: '尊称', badgeTone: 'plum' },
    ];
  }

  if (slotKind === 'zibei') {
    const featured = [];
    const seen = new Set();
    if (boundClan?.zibeiPoem) {
      const seq = Array.from(boundClan.zibeiPoem.replace(/[\s，。、；！？]/g, ''));
      seq.forEach((ch, idx) => {
        if (tabooSet.has(ch) || seen.has(ch)) return;
        const info = inspectChar(index, ch);
        const item = buildZibeiCandidate(info, {
          badge: '族谱字辈',
          badgeTone: 'amber',
          featured: true,
          subTag: `第 ${idx + 1} 代`,
          showMetaPz: true,
        });
        if (matchesSearch(search, [item.title, item.sub, item.detail, info.b])) {
          featured.push(item);
        }
        seen.add(ch);
      });
    } else {
      for (const ch of COMMON_ZIBEI_POOL) {
        if (tabooSet.has(ch) || seen.has(ch)) continue;
        const info = inspectChar(index, ch);
        if (filters.wuxing && info.wx !== filters.wuxing) continue;
        if (filters.pingze && info.pz !== filters.pingze) continue;
        if (filters.radical && info.r !== filters.radical) continue;
        if (search && !matchesSearch(search, [ch, ...(info.p || []), info.b, info.g, info.r])) continue;
        featured.push(buildZibeiCandidate(info, {
          badge: '常用字辈',
          badgeTone: 'azure',
          featured: true,
          showMetaPz: true,
        }));
        seen.add(ch);
      }
    }

    // 下方同时开放全部筛选后字池（含 1204 精选与 8188 通用单字兜底），方便自由扩选字辈
    const generalPool = filterGeneralChars(index, filters, boundClan, tabooSet, search)
      .filter((ch) => !seen.has(ch.c))
      .map((ch) => buildZibeiCandidate(ch, {
        badge: `${ch.pz}${ch.rs ? '·入' : ''}`,
        badgeTone: ch.pz === '平' ? 'jade' : 'ochre',
        featured: false,
        showMetaPz: false,
      }));

    return [...featured, ...generalPool];
  }

  // 默认：汉字筛选池（名1 / 名2 / 通用选字）
  return filterGeneralChars(index, filters, boundClan, tabooSet, search);
}

// ── 「取字」联动引擎 ──

const ZI_TYPE_TONE_MAP = {
  allusion: 'amber',
  split: 'ochre',
  synonym: 'azure',
  antonym: 'crimson',
  classics: 'jade',
};

function wrapZiAffix(rawZi, prefix, suffix) {
  if (!rawZi || rawZi.length >= 2) return rawZi;
  if (prefix && suffix) return `${prefix}${rawZi}`;
  return `${prefix}${rawZi}${suffix}`;
}

export function buildFreeZiCandidates(index, state, filters = {}, options = {}) {
  const rs = options.ruleSet;
  const m1Text = !rs || isSlotEnabled(rs, 'ming1', state) ? (state.ming1 || '') : '';
  const m2Text = rs ? (isSlotEnabled(rs, 'ming2', state) ? (state.ming2 || '') : '') : (state.enableMing2 !== false ? (state.ming2 || '') : '');
  const usedInMing = new Set(inspectText(index, `${m1Text}${m2Text}`).map((x) => x.c));
  const prefix = options.prefix || '';
  const suffix = options.suffix || '';
  const tabooSet = new Set(Array.from(String(options.tabooChars || '')).filter((c) => c.trim()));
  const search = (options.search || '').trim();

  // 若用户在搜完整表字（如“子瞻”或去掉前缀的“瞻”），同时支持用字根去查单字
  let charSearch = search;
  if (prefix && charSearch.startsWith(prefix) && charSearch.length > prefix.length) {
    charSearch = charSearch.slice(prefix.length);
  }
  if (suffix && charSearch.endsWith(suffix) && charSearch.length > suffix.length) {
    charSearch = charSearch.slice(0, charSearch.length - suffix.length);
  }

  const chars = filterGeneralChars(index, filters, options.boundClan || null, tabooSet, charSearch);
  const out = [];
  for (const ch of chars) {
    if (usedInMing.has(ch.c)) continue;
    const ziText = wrapZiAffix(ch.c, prefix, suffix);
    if (Array.from(ziText).some((c) => tabooSet.has(c))) continue;
    const ziInfo = inspectText(index, ziText);
    out.push({
      zi: ziText,
      raw: ch.c,
      type: 'free',
      typeLabel: `${ch.wx} · ${ch.r || '—'}部`,
      wxBadge: ch.wx,
      reason: `自选缀字「${ch.c}」：${ch.g}`,
      pinyin: ziInfo.map((x) => x.p[0]).join(' '),
      pz: ziInfo.map((x) => x.pz).join(''),
    });
  }
  return out;
}

export function deriveZiCandidates(index, state, options = {}) {
  const rs = options.ruleSet;
  const m1Text = !rs || isSlotEnabled(rs, 'ming1', state) ? (state.ming1 || '') : '';
  const m2Text = rs ? (isSlotEnabled(rs, 'ming2', state) ? (state.ming2 || '') : '') : (state.enableMing2 !== false ? (state.ming2 || '') : '');
  const mingChars = inspectText(index, `${m1Text}${m2Text}`);
  const gender = options.gender === '女' ? 'female' : 'male';
  const prefix = options.prefix || '';
  const suffix = options.suffix || '';
  const expanded = Boolean(options.expanded);
  const tabooSet = new Set(Array.from(String(options.tabooChars || '')).filter((c) => c.trim()));
  const usedInMing = new Set(mingChars.map((x) => x.c));

  const formatZi = (rawZi, allowAffix = true) => (allowAffix ? wrapZiAffix(rawZi, prefix, suffix) : rawZi);

  const hasTaboo = (str) => Array.from(str).some((c) => tabooSet.has(c));

  const allusion = [];
  const synonym = [];
  const antonym = [];
  const fromClassics = [];
  const seenKey = new Set();

  // 1. 精选名↔字对举与典故拆合
  const mingFull = mingChars.map((x) => x.c).join('');
  const pairQueries = Array.from(new Set([mingFull, ...mingChars.map((x) => x.c)].filter(Boolean)));
  for (const key of pairQueries) {
    const pairs = index.ziPairsByMing.get(key) || [];
    for (const p of pairs) {
      if (hasTaboo(p.zi) || seenKey.has(`a:${p.zi}`)) continue;
      seenKey.add(`a:${p.zi}`);
      const bucket = p.type === 'antonym' ? antonym : (p.type === 'synonym' ? synonym : allusion);
      const zInfos = inspectText(index, p.zi);
      const rootInfo = zInfos[zInfos.length - 1];
      bucket.push({
        zi: p.zi,
        raw: p.zi,
        type: p.type,
        typeLabel: p.type === 'antonym' ? '反义相成' : (p.type === 'synonym' ? '同义互训' : (p.type === 'split' ? '词句拆合' : '典故对举')),
        badgeTone: ZI_TYPE_TONE_MAP[p.type] || 'amber',
        wx: rootInfo?.wx || '',
        reason: p.note,
        pinyin: zInfos.map((x) => x.p[0]).join(' '),
        pz: zInfos.map((x) => x.pz).join(''),
      });
    }
  }

  // 2. 基于语义簇推导 同义互训 & 反义相成
  const antClusterMap = index.ziRelations?.antonymClusters || {};
  const mingClusters = new Set();
  const oppClusters = new Set();
  for (const mc of mingChars) {
    for (const cl of mc.cl || []) {
      mingClusters.add(cl);
      for (const oc of antClusterMap[cl] || []) oppClusters.add(oc);
    }
  }

  const perClusterCap = expanded ? 120 : 20;
  for (const cl of mingClusters) {
    const pool = (index.clusterMap.get(cl) || []).filter(
      (x) => !usedInMing.has(x.c) && !tabooSet.has(x.c) && (x.gen === '通' || (gender === 'female' ? x.gen === '女' : x.gen === '男'))
    );
    for (const cand of pool.slice(0, perClusterCap)) {
      const ziText = formatZi(cand.c, true);
      if (hasTaboo(ziText) || seenKey.has(`s:${ziText}`)) continue;
      seenKey.add(`s:${ziText}`);
      synonym.push({
        zi: ziText,
        raw: cand.c,
        type: 'synonym',
        typeLabel: `同义 · ${cl}`,
        badgeTone: ZI_TYPE_TONE_MAP.synonym,
        wx: cand.wx,
        reason: `「${cand.c}」：${cand.g}`,
        pinyin: inspectText(index, ziText).map((x) => x.p[0]).join(' '),
        pz: inspectText(index, ziText).map((x) => x.pz).join(''),
      });
    }
  }

  for (const oc of oppClusters) {
    const pool = (index.clusterMap.get(oc) || []).filter(
      (x) => !usedInMing.has(x.c) && !tabooSet.has(x.c) && (x.gen === '通' || (gender === 'female' ? x.gen === '女' : x.gen === '男'))
    );
    for (const cand of pool.slice(0, perClusterCap)) {
      const ziText = formatZi(cand.c, true);
      if (hasTaboo(ziText) || seenKey.has(`o:${ziText}`)) continue;
      seenKey.add(`o:${ziText}`);
      antonym.push({
        zi: ziText,
        raw: cand.c,
        type: 'antonym',
        typeLabel: `反义 · ${oc}`,
        badgeTone: ZI_TYPE_TONE_MAP.antonym,
        wx: cand.wx,
        reason: `名与字相反相济（${cand.c}：${cand.g}）`,
        pinyin: inspectText(index, ziText).map((x) => x.p[0]).join(' '),
        pz: inspectText(index, ziText).map((x) => x.pz).join(''),
      });
    }
  }

  // 3. 从《诗经》《楚辞》《论语》含“名”单字的诗句中抽取同句共现雅字
  const verseCap = expanded ? 100 : 28;
  const classicsItemCap = expanded ? 120 : 36;
  const seenClassicChar = new Set();
  for (const mc of mingChars) {
    const verseIndices = (index.classicsByChar.get(mc.c) || []).slice(0, verseCap);
    for (const vi of verseIndices) {
      const [book, title, line] = index.classicLines[vi];
      for (const ch of line) {
        if (ch === mc.c || usedInMing.has(ch) || tabooSet.has(ch) || seenClassicChar.has(ch)) continue;
        if (!index.charMap.has(ch)) continue;
        const cObj = index.charMap.get(ch);
        if (cObj.gen !== '通' && (gender === 'female' ? cObj.gen !== '女' : cObj.gen !== '男')) continue;
        seenClassicChar.add(ch);
        const ziText = formatZi(ch, true);
        if (hasTaboo(ziText)) continue;
        fromClassics.push({
          zi: ziText,
          raw: ch,
          type: 'classics',
          typeLabel: `同句 · 《${book}》`,
          badgeTone: ZI_TYPE_TONE_MAP.classics,
          wx: cObj.wx,
          reason: `与「${mc.c}」同出 ${title}：“${line}”`,
          pinyin: inspectText(index, ziText).map((x) => x.p[0]).join(' '),
          pz: inspectText(index, ziText).map((x) => x.pz).join(''),
          quote: { book, title, line },
        });
        if (fromClassics.length >= classicsItemCap) break;
      }
      if (fromClassics.length >= classicsItemCap) break;
    }
  }

  const capA = expanded ? 120 : 40;
  const capS = expanded ? 200 : 36;
  const capO = expanded ? 200 : 36;
  const capC = expanded ? 120 : 36;

  return {
    allusion: allusion.slice(0, capA),
    synonym: synonym.slice(0, capS),
    antonym: antonym.slice(0, capO),
    classics: fromClassics.slice(0, capC),
    totals: {
      allusion: allusion.length,
      synonym: synonym.length,
      antonym: antonym.length,
      classics: fromClassics.length,
    },
    hasMore: allusion.length > capA || synonym.length > capS || antonym.length > capO || fromClassics.length > capC || !expanded,
  };
}

// ── 古籍检索 ──

export function searchClassics(index, { query = '', char = '', book = 'all', limit = 40 } = {}) {
  const q = query.trim();
  const c = char.trim();
  let candidateIndices = null;

  if (c && index.classicsByChar.has(c)) {
    candidateIndices = index.classicsByChar.get(c);
  } else if (q.length === 1 && index.classicsByChar.has(q)) {
    candidateIndices = index.classicsByChar.get(q);
  }

  const results = [];
  if (candidateIndices) {
    for (const idx of candidateIndices) {
      const [bk, title, line] = index.classicLines[idx];
      if (book !== 'all' && bk !== book) continue;
      if (q && !line.includes(q) && !title.includes(q)) continue;
      results.push({ book: bk, title, line });
      if (results.length >= limit) break;
    }
    return results;
  }

  for (let i = 0; i < index.classicLines.length; i++) {
    const [bk, title, line] = index.classicLines[i];
    if (book !== 'all' && bk !== book) continue;
    if (q && !line.includes(q) && !title.includes(q)) continue;
    results.push({ book: bk, title, line });
    if (results.length >= limit) break;
  }
  return results;
}

// ── 声律、格律、避讳与防重名校验 ──

export function analyzeNameProsody(index, ruleSetId, state, composed, options = {}) {
  const tabooSet = new Set(Array.from(String(options.tabooChars || '')).filter((c) => c.trim()));
  const usedNames = options.usedNames instanceof Set ? options.usedNames : new Set(options.usedNames || []);
  const display = composed.displayName === '待选取' ? '' : composed.displayName;

  // 若全名以姓/氏开头，优先采用姓氏读音表（如 沈 shěn / 卜 bǔ / 干 gān / 尉迟 yùchí）
  let leadSurname = '';
  let leadKind = 'surname';
  if (ruleSetId === 'zhou_male') {
    leadSurname = (state.shi || '').trim();
    leadKind = 'shi';
  } else if (ruleSetId === 'zhou_female') {
    leadSurname = (state.xing || '').trim();
    leadKind = 'xing';
  } else if (ruleSetId !== 'shang') {
    leadSurname = (state.xing || '').trim();
    leadKind = 'surname';
  }

  let fullChars;
  if (leadSurname && display.startsWith(leadSurname)) {
    const rest = display.slice(leadSurname.length);
    fullChars = [
      ...inspectSurnameText(index, leadSurname, leadKind),
      ...inspectText(index, rest),
    ];
  } else {
    fullChars = inspectText(index, display);
  }

  const mingChars = inspectText(index, composed.ming || '');
  const ziChars = inspectText(index, state.zi || '');

  const pinyinLine = fullChars.map((x) => x.p[0]).join(' ');
  const tonePattern = fullChars.map((x) => x.t || '?').join('-');
  const pingzePattern = fullChars.map((x) => x.pz || '?').join('');
  const hasRuSheng = fullChars.some((x) => x.rs === 1);

  const warnings = [];
  const tips = [];

  // 1. 避讳检查
  const allRelevantChars = inspectText(index, `${display}${state.zi || ''}${state.hao || ''}`);
  const hitTaboos = Array.from(new Set(allRelevantChars.map((x) => x.c).filter((c) => tabooSet.has(c))));
  for (const tc of hitTaboos) {
    const tInfo = inspectChar(index, tc);
    const alts = [];
    for (const cl of tInfo.cl || []) {
      for (const alt of index.clusterMap.get(cl) || []) {
        if (alt.c !== tc && !tabooSet.has(alt.c) && !alts.includes(alt.c)) {
          alts.push(alt.c);
          if (alts.length >= 5) break;
        }
      }
      if (alts.length >= 5) break;
    }
    warnings.push({
      level: 'error',
      code: 'taboo',
      message: `触及避讳字「${tc}」${alts.length ? `，同义避讳替字推荐：${alts.join('、')}` : '（古制可改用同义字或缺笔替代）'}`,
    });
  }

  // 2. 平仄格律分析
  if (fullChars.length >= 3) {
    if (/^平+$/.test(pingzePattern)) {
      warnings.push({ level: 'warn', code: 'all_ping', message: `全名平仄为「${pingzePattern}」（三连平），声调略平直，可尝试加入仄声字错落。` });
    } else if (/^仄+$/.test(pingzePattern)) {
      warnings.push({ level: 'warn', code: 'all_ze', message: `全名平仄为「${pingzePattern}」（三连仄），尾字若换平声会更朗润。` });
    } else {
      tips.push(`平仄节奏「${pingzePattern}」错落得宜。`);
    }
  }

  // 3. 声母/韵母连读绕口检查
  if (fullChars.length >= 2) {
    for (let i = 0; i < fullChars.length - 1; i++) {
      const a = fullChars[i];
      const b = fullChars[i + 1];
      if (a.c === b.c && i === 0) {
        warnings.push({ level: 'warn', code: 'same_char', message: `姓与名首字同字「${a.c}${b.c}」。` });
      } else if (a.b && b.b && a.b === b.b && a.t === b.t) {
        warnings.push({ level: 'warn', code: 'homophone', message: `连续同音「${a.c}(${a.p[0]}) · ${b.c}(${b.p[0]})」，连读易混。` });
      }
    }
    if (fullChars.length >= 3) {
      const inis = fullChars.map((x) => x.ini).filter(Boolean);
      if (inis.length === fullChars.length && new Set(inis).size === 1) {
        warnings.push({ level: 'info', code: 'alliteration', message: `全名同声母（${inis[0]}-），古称“双声连用”，可留意读感是否拗口。` });
      }
    }
  }

  // 4. 宗族重名检查
  if (composed.ming && usedNames.has(composed.ming)) {
    warnings.push({ level: 'error', code: 'duplicate_ming', message: `名「${composed.ming}」在当前家族/设定名录中已被使用，谨防撞名。` });
  }
  if (display && usedNames.has(display)) {
    warnings.push({ level: 'error', code: 'duplicate_full', message: `全名「${display}」在当前设定名录中已存在。` });
  }

  // 5. 古入声提示
  if (hasRuSheng) {
    const rsChars = fullChars.filter((x) => x.rs === 1).map((x) => x.c);
    tips.push(`含古入声字「${rsChars.join('、')}」，古音短促顿挫（今普通话多归平/仄，入诗律作仄）。`);
  }

  // 6. 隐性辈分统计
  const radicals = mingChars.map((x) => x.r).filter(Boolean);
  const wuxings = mingChars.map((x) => x.wx).filter(Boolean);

  return {
    pinyinLine,
    tonePattern,
    pingzePattern,
    radicals,
    wuxings,
    warnings,
    tips,
    ziPinyin: ziChars.map((x) => x.p[0]).join(' '),
  };
}

// ── 角色卡 / 世界书导出格式化 ──

export function formatAgeLabel(age) {
  const s = String(age ?? '').trim();
  if (!s) return '';
  return /^\d+$/.test(s) ? `${s}岁` : s;
}

export function formatRoleCardText(record) {
  const ageLabel = formatAgeLabel(record.age);
  const headAttrs = [record.gender || '', ageLabel].filter(Boolean).join(' · ');
  const lines = [
    `【${record.displayName}】${headAttrs ? `（${headAttrs}）` : ''}`,
    `体例：${record.ruleSetName}`,
    record.formalRecord ? `礼制拆解：${record.formalRecord}` : '',
    record.pinyinLine ? `读音：${record.pinyinLine}（${record.pingzePattern || '—'}）` : '',
    record.forms?.length ? `称谓形式：\n${record.forms.map((f) => `  - ${f.label}：${f.value}`).join('\n')}` : '',
    record.originNote ? `命名考据/由来：${record.originNote}` : '',
    record.clanName ? `所属宗族/势力：${record.clanName}${record.generation ? `（第 ${record.generation} 代）` : ''}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

export function formatRoleCardMarkdown(record) {
  const ageLabel = formatAgeLabel(record.age);
  const metaParts = [
    record.gender ? `**性别**：${record.gender}` : '',
    ageLabel ? `**年龄**：${ageLabel}` : '',
  ].filter(Boolean).join(' · ');
  const lines = [
    `### ${record.displayName}`,
    `- **体例**：${record.ruleSetName}${metaParts ? ` · ${metaParts}` : ''}`,
    record.formalRecord ? `- **礼制与要素**：${record.formalRecord}` : '',
    record.pinyinLine ? `- **音韵平仄**：\`${record.pinyinLine}\`（${record.pingzePattern || '—'}）` : '',
    record.clanName ? `- **归属势力/宗族**：${record.clanName}${record.generation ? ` · 第 ${record.generation} 代` : ''}` : '',
    record.forms?.length ? `- **常用称谓**：${record.forms.map((f) => `${f.label}「${f.value}」`).join('；')}` : '',
    record.originNote ? `- **命名考据**：${record.originNote}` : '',
    record.notes ? `- **设定备注**：${record.notes}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

export function formatClanTreeMarkdown(clan, characters = [], worldview = null, allCharacters = null, allClans = []) {
  const lines = [`# ${clan?.name || '未命名宗族'}`];
  if (worldview?.name) lines.push(`- **所属世界观**：${worldview.name}`);
  if (clan?.xing || clan?.shi) {
    lines.push(`- **姓氏标识**：${[clan.xing ? `姓「${clan.xing}」` : '', clan.shi ? `氏「${clan.shi}」` : ''].filter(Boolean).join(' · ')}`);
  }
  if (clan?.zibeiPoem) lines.push(`- **字辈诗**：${clan.zibeiPoem}`);
  if (clan?.implicitRule?.type === 'radical' && clan.implicitRule.value) {
    lines.push(`- **隐性辈分**：同偏旁「${clan.implicitRule.value}」`);
  } else if (clan?.implicitRule?.type === 'wuxing_cycle') {
    lines.push(`- **隐性辈分**：五行相生轮转（始于「${clan.implicitRule.startWx || '木'}」）`);
  }
  if (clan?.tabooChars) lines.push(`- **本族祖讳**：${clan.tabooChars}`);
  if (clan?.notes) lines.push(`- **家训/备注**：${clan.notes}`);
  lines.push('', '## 宗族世系');

  const byId = new Map(characters.map((c) => [c.id, c]));
  const globalById = new Map((allCharacters || characters).map((c) => [c.id, c]));
  const clanById = new Map((allClans || []).map((c) => [c.id, c]));
  const children = new Map();
  const roots = [];
  for (const c of characters) {
    if (c.parentId && byId.has(c.parentId) && c.parentId !== c.id) {
      if (!children.has(c.parentId)) children.set(c.parentId, []);
      children.get(c.parentId).push(c);
    } else {
      roots.push(c);
    }
  }
  const formatSpouses = (node) => {
    const links = Array.isArray(node.spouseLinks) ? node.spouseLinks : [];
    const parts = [];
    for (const l of links) {
      const sp = globalById.get(l.charId);
      if (!sp) continue;
      const origin = !sp.clanId ? '独立配偶' : (sp.clanId === clan?.id ? '同族' : `联姻·${clanById.get(sp.clanId)?.name || '他族'}`);
      const role = l.role && l.role !== '配偶' ? `${l.role}：` : '';
      parts.push(`${role}${sp.displayName}（${origin}）`);
    }
    return parts.length ? ` [配偶：${parts.join('、')}]` : '';
  };

  const walk = (node, depth = 0, seen = new Set()) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    const pad = '  '.repeat(depth);
    const ageLabel = formatAgeLabel(node.age);
    const agePart = ageLabel ? `，${ageLabel}` : '';
    const zi = node.state?.zi ? `，字${node.state.zi}` : '';
    const note = node.notes ? `（${node.notes}）` : '';
    const ph = node.isPlaceholder ? ' [占位]' : '';
    const spText = formatSpouses(node);
    lines.push(`${pad}- **第${node.generation || 1}代** ${node.displayName}${agePart}${zi}${spText}${ph}${note}`);
    for (const kid of children.get(node.id) || []) walk(kid, depth + 1, seen);
  };
  roots.sort((a, b) => (a.generation || 1) - (b.generation || 1));
  for (const r of roots) walk(r, 0);
  if (!characters.length) lines.push('- （尚无人物记录）');
  return lines.join('\n');
}
