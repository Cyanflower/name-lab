// Name Lab — 纯前端持久化层（IndexedDB 主存储 + localStorage 偏好 + JSON 导入导出）
// 关系模型：Worldview (1主时代) ← Clan (worldviewId) ← Character (worldviewId, clanId, parentId, generation)

import { migrateEraId } from './engine.js';

const DB_NAME = 'name_lab_db';
const DB_VERSION = 1;
const PREFS_KEY = 'name_lab_prefs_v2';
const LEGACY_PREFS_KEY = 'name_lab_prefs_v1';
const SEEDED_KEY = 'name_lab_seeded_v1';

const STORES = ['worldviews', 'clans', 'characters', 'customEntries'];

export function makeId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

// ── 偏好与工作台草稿状态（localStorage） ──

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY) || localStorage.getItem(LEGACY_PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota/private mode errors
  }
}

// ── IndexedDB 封装（带内存降级，保障测试或受限环境可用） ──

class MemoryStoreAdapter {
  constructor() {
    this.data = {
      worldviews: new Map(),
      clans: new Map(),
      characters: new Map(),
      customEntries: new Map(),
    };
  }
  async init() {}
  async getAll(store) {
    return Array.from(this.data[store].values());
  }
  async put(store, item) {
    this.data[store].set(item.id, structuredClone(item));
    return item;
  }
  async remove(store, id) {
    this.data[store].delete(id);
  }
  async clear(store) {
    this.data[store].clear();
  }
}

class IndexedDbAdapter {
  constructor() {
    this.db = null;
  }

  async init() {
    if (this.db) return this.db;
    this.db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) {
            const os = db.createObjectStore(name, { keyPath: 'id' });
            if (name === 'clans' || name === 'characters') {
              os.createIndex('worldviewId', 'worldviewId', { unique: false });
            }
            if (name === 'characters') {
              os.createIndex('clanId', 'clanId', { unique: false });
            }
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.db;
  }

  async _tx(store, mode, fn) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const os = tx.objectStore(store);
      const res = fn(os);
      tx.oncomplete = () => resolve(res?.result);
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAll(store) {
    return (await this._tx(store, 'readonly', (os) => os.getAll())) || [];
  }

  async put(store, item) {
    await this._tx(store, 'readwrite', (os) => os.put(item));
    return item;
  }

  async remove(store, id) {
    await this._tx(store, 'readwrite', (os) => os.delete(id));
  }

  async clear(store) {
    await this._tx(store, 'readwrite', (os) => os.clear());
  }
}

function normalizeWorldview(wv) {
  return {
    ...wv,
    era: migrateEraId(wv.era || wv.eraTag || 'tang_qing'),
    tabooChars: wv.tabooChars || '',
    desc: wv.desc || '',
  };
}

function normalizeClan(clan) {
  return {
    ...clan,
    worldviewId: clan.worldviewId || '',
    xing: clan.xing || '',
    shi: clan.shi || '',
    zibeiPoem: clan.zibeiPoem || '',
    zibeiPos: clan.zibeiPos === 'after' ? 'after' : 'before',
    implicitRule: clan.implicitRule || { type: 'none', value: '', startWx: '木' },
    tabooChars: clan.tabooChars || '',
    notes: clan.notes || '',
  };
}

export function normalizeCharacter(ch) {
  const seen = new Set();
  const spouseLinks = [];
  for (const item of Array.isArray(ch.spouseLinks) ? ch.spouseLinks : []) {
    const cid = typeof item === 'string' ? item : item?.charId;
    if (!cid || cid === ch.id || seen.has(cid)) continue;
    seen.add(cid);
    spouseLinks.push({ charId: cid, role: item?.role || '配偶' });
  }
  return {
    ...ch,
    worldviewId: ch.worldviewId || '',
    clanId: ch.clanId || '',
    clanName: ch.clanName || '',
    parentId: ch.parentId || '',
    coParentId: ch.coParentId || '',
    spouseLinks,
    generation: Math.max(1, Number(ch.generation) || 1),
    gender: ch.gender === '女' ? '女' : '男',
    age: ch.age !== undefined && ch.age !== null ? String(ch.age).trim() : '',
    notes: ch.notes || '',
    originNote: ch.originNote || '',
  };
}

export async function createStorage() {
  const adapter = typeof indexedDB !== 'undefined' ? new IndexedDbAdapter() : new MemoryStoreAdapter();
  await adapter.init();

  async function seedDefaultsIfNeeded() {
    let seeded = false;
    try {
      seeded = Boolean(localStorage.getItem(SEEDED_KEY));
    } catch {}
    const existingWv = await adapter.getAll('worldviews');
    if (seeded || existingWv.length > 0) return;

    const now = Date.now();
    await adapter.put('worldviews', {
      id: 'wv_chunqiu',
      name: '示例·春秋诸侯列国志',
      era: 'zhou',
      tabooChars: '',
      desc: '西周分封与春秋霸政格局：贵族严格恪守“男子称氏、女子称姓”之礼制，公室与卿族世系清晰。',
      updatedAt: now,
    });
    await adapter.put('worldviews', {
      id: 'wv_jiaping',
      name: '示例·大靖世家谱系',
      era: 'tang_qing',
      tabooChars: '玄渊',
      desc: '大靖承平百年，科举与世族并行；朝廷避先帝讳「玄」「渊」，江南与琅琊各望族皆以字辈诗或同偏旁序齿。',
      updatedAt: now - 1000,
    });

    await adapter.put('clans', {
      id: 'clan_jin',
      worldviewId: 'wv_chunqiu',
      name: '姬姓 · 晋氏公室',
      xing: '姬',
      shi: '晋',
      zibeiPoem: '',
      zibeiPos: 'before',
      implicitRule: { type: 'none', value: '', startWx: '木' },
      tabooChars: '',
      notes: '唐叔虞之后，同族男丁称「晋+名」与表字，女眷出嫁多称「国/谥+姬」或「孟仲叔季+姬」。',
      updatedAt: now,
    });

    await adapter.put('clans', {
      id: 'clan_shen',
      worldviewId: 'wv_jiaping',
      name: '姑苏沈氏（显性字辈诗）',
      xing: '沈',
      shi: '',
      zibeiPoem: '文景承明德，清修绍远猷',
      zibeiPos: 'before',
      implicitRule: { type: 'none', value: '', startWx: '木' },
      tabooChars: '',
      notes: '十代显性字辈诗：第1代「文」、第2代「景」、第3代「承」…',
      updatedAt: now,
    });

    await adapter.put('clans', {
      id: 'clan_xie_wx',
      worldviewId: 'wv_jiaping',
      name: '琅琊谢氏（同玉旁隐性辈分）',
      xing: '谢',
      shi: '',
      zibeiPoem: '',
      zibeiPos: 'before',
      implicitRule: { type: 'radical', value: '王', startWx: '木' },
      tabooChars: '',
      notes: '不用固定字辈字，而是同代男丁单名皆从玉（王）旁，如瑾、瑜、璇、琛。',
      updatedAt: now - 500,
    });

    // 示例谱系人物，方便初次切换「家族谱系」模式时直观看到树形与父子联动
    await adapter.put('characters', {
      id: 'char_demo_1',
      worldviewId: 'wv_chunqiu',
      clanId: 'clan_jin',
      parentId: '',
      generation: 1,
      gender: '男',
      age: '45',
      ruleSetId: 'zhou_male',
      ruleSetName: '西周春秋 · 男子',
      displayName: '晋重耳',
      ming: '重耳',
      formalRecord: '姬姓 晋氏 名重耳',
      pinyinLine: 'jìn chóng ěr',
      pingzePattern: '仄平仄',
      state: { xing: '姬', shi: '晋', rank: '仲', ming1: '重', ming2: '耳', enableMing2: true, zi: '', honorific: '' },
      originNote: '晋公室示例始祖节点（可自由编辑或删除）',
      notes: '公室长辈',
      createdAt: now - 300,
    });
    await adapter.put('characters', {
      id: 'char_demo_2',
      worldviewId: 'wv_chunqiu',
      clanId: 'clan_jin',
      parentId: 'char_demo_1',
      generation: 2,
      gender: '女',
      age: '18',
      ruleSetId: 'zhou_female',
      ruleSetName: '西周春秋 · 女子',
      displayName: '伯姬',
      ming: '',
      formalRecord: '姬姓 · 行第伯',
      pinyinLine: 'bó jī',
      pingzePattern: '平平',
      state: { stateOrShi: '', enableStateOrShi: false, rank: '伯', enableRank: true, xing: '姬', ming1: '', zi: '' },
      originNote: '长女称行第 + 母族本姓「姬」',
      notes: '长女',
      createdAt: now - 200,
    });
    await adapter.put('characters', {
      id: 'char_demo_3',
      worldviewId: 'wv_jiaping',
      clanId: 'clan_shen',
      parentId: '',
      generation: 1,
      gender: '男',
      age: '46',
      ruleSetId: 'tang_qing',
      ruleSetName: '唐宋明清 · 宗族字辈',
      displayName: '沈文衡',
      ming: '文衡',
      formalRecord: '姓「沈」 · 名「文衡」 · 字「子平」',
      pinyinLine: 'shěn wén héng',
      pingzePattern: '仄平平',
      state: { xing: '沈', zibei: '文', enableZibei: true, ming1: '衡', ming2: '', zi: '子平', hao: '', zibeiPos: 'before' },
      originNote: '同义互训：衡者平也（张衡字平子）',
      notes: '第1代文字辈家主',
      createdAt: now - 150,
    });
    await adapter.put('characters', {
      id: 'char_demo_4',
      worldviewId: 'wv_jiaping',
      clanId: 'clan_shen',
      parentId: 'char_demo_3',
      generation: 2,
      gender: '男',
      age: '21',
      ruleSetId: 'tang_qing',
      ruleSetName: '唐宋明清 · 宗族字辈',
      displayName: '沈景昭',
      ming: '景昭',
      formalRecord: '姓「沈」 · 名「景昭」 · 字「子晦」',
      pinyinLine: 'shěn jǐng zhāo',
      pingzePattern: '仄仄平',
      state: { xing: '沈', zibei: '景', enableZibei: true, ming1: '昭', ming2: '', zi: '子晦', hao: '', zibeiPos: 'before' },
      originNote: '反义相成：昭明配自晦，谦退自警',
      notes: '第2代景字辈嫡长子',
      createdAt: now - 100,
    });

    try {
      localStorage.setItem(SEEDED_KEY, '1');
    } catch {}
  }

  return {
    seedDefaultsIfNeeded,

    async listAll() {
      const [rawWv, rawClans, rawCharacters, customEntries] = await Promise.all([
        adapter.getAll('worldviews'),
        adapter.getAll('clans'),
        adapter.getAll('characters'),
        adapter.getAll('customEntries'),
      ]);
      const worldviews = rawWv.map(normalizeWorldview);
      const clans = rawClans.map(normalizeClan);
      const characters = rawCharacters.map(normalizeCharacter);
      worldviews.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      clans.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      characters.sort((a, b) => (a.generation || 99) - (b.generation || 99) || (a.createdAt || 0) - (b.createdAt || 0));
      return { worldviews, clans, characters, customEntries };
    },

    saveWorldview(wv) {
      const obj = normalizeWorldview({ ...wv, id: wv.id || makeId('wv'), updatedAt: Date.now() });
      return adapter.put('worldviews', obj);
    },

    async deleteWorldview(id) {
      const { clans, characters } = await this.listAll();
      for (const ch of characters.filter((c) => c.worldviewId === id)) {
        await adapter.remove('characters', ch.id);
      }
      for (const cl of clans.filter((c) => c.worldviewId === id)) {
        await adapter.remove('clans', cl.id);
      }
      await adapter.remove('worldviews', id);
    },

    saveClan(clan) {
      const obj = normalizeClan({ ...clan, id: clan.id || makeId('clan'), updatedAt: Date.now() });
      return adapter.put('clans', obj);
    },

    async deleteClan(id) {
      const chars = await adapter.getAll('characters');
      for (const ch of chars.filter((c) => c.clanId === id)) {
        await this.deleteCharacter(ch.id);
      }
      await adapter.remove('clans', id);
    },

    saveCharacter(charRec) {
      const obj = normalizeCharacter({
        ...charRec,
        id: charRec.id || makeId('char'),
        createdAt: charRec.createdAt || Date.now(),
        updatedAt: Date.now(),
      });
      return adapter.put('characters', obj);
    },

    async deleteCharacter(id) {
      const chars = await adapter.getAll('characters');
      const now = Date.now();
      for (const raw of chars) {
        if (raw.id === id) continue;
        const c = normalizeCharacter(raw);
        const nextLinks = c.spouseLinks.filter((l) => l.charId !== id);
        const nextParent = c.parentId === id ? '' : c.parentId;
        const nextCoParent = c.coParentId === id ? '' : c.coParentId;
        if (nextLinks.length !== c.spouseLinks.length || nextParent !== c.parentId || nextCoParent !== c.coParentId) {
          await adapter.put('characters', normalizeCharacter({
            ...c,
            parentId: nextParent,
            coParentId: nextCoParent,
            spouseLinks: nextLinks,
            updatedAt: now,
          }));
        }
      }
      await adapter.remove('characters', id);
    },

    async linkSpouses(idA, idB, roleAtoB = '配偶', roleBtoA = null) {
      if (!idA || !idB || idA === idB) return;
      const chars = await adapter.getAll('characters');
      const rawA = chars.find((c) => c.id === idA);
      const rawB = chars.find((c) => c.id === idB);
      if (!rawA || !rawB) return;
      const a = normalizeCharacter(rawA);
      const b = normalizeCharacter(rawB);

      const deriveReciprocal = (role, partnerGender) => {
        if (roleBtoA) return roleBtoA;
        if (['正室', '继室', '侧室', '夫人', '妻'].includes(role)) return partnerGender === '女' ? '配偶' : '夫君';
        if (['夫君', '夫'].includes(role)) return partnerGender === '男' ? '配偶' : '正室';
        if (role === '道侣') return '道侣';
        return '配偶';
      };

      const linksA = a.spouseLinks.filter((l) => l.charId !== idB);
      linksA.push({ charId: idB, role: roleAtoB || '配偶' });
      const linksB = b.spouseLinks.filter((l) => l.charId !== idA);
      linksB.push({ charId: idA, role: deriveReciprocal(roleAtoB, a.gender) });

      const now = Date.now();
      await adapter.put('characters', normalizeCharacter({ ...a, spouseLinks: linksA, updatedAt: now }));
      await adapter.put('characters', normalizeCharacter({ ...b, spouseLinks: linksB, updatedAt: now }));
    },

    async unlinkSpouses(idA, idB) {
      if (!idA || !idB) return;
      const chars = await adapter.getAll('characters');
      const now = Date.now();
      for (const raw of chars) {
        if (raw.id === idA || raw.id === idB) {
          const otherId = raw.id === idA ? idB : idA;
          const c = normalizeCharacter(raw);
          const nextLinks = c.spouseLinks.filter((l) => l.charId !== otherId);
          const nextCo = c.coParentId === otherId ? '' : c.coParentId;
          await adapter.put('characters', normalizeCharacter({ ...c, coParentId: nextCo, spouseLinks: nextLinks, updatedAt: now }));
        } else if ((raw.parentId === idA && raw.coParentId === idB) || (raw.parentId === idB && raw.coParentId === idA)) {
          await adapter.put('characters', normalizeCharacter({ ...raw, coParentId: '', updatedAt: now }));
        }
      }
    },

    saveCustomEntry(entry) {
      const obj = {
        ...entry,
        id: entry.id || makeId('cust'),
        createdAt: entry.createdAt || Date.now(),
      };
      return adapter.put('customEntries', obj);
    },

    deleteCustomEntry(id) {
      return adapter.remove('customEntries', id);
    },

    async exportBundle() {
      const data = await this.listAll();
      return {
        app: 'name-lab',
        version: 2,
        exportedAt: new Date().toISOString(),
        ...data,
      };
    },

    async importBundle(bundle, mode = 'merge') {
      if (!bundle || typeof bundle !== 'object') throw new Error('无效的设定集 JSON');
      if (mode === 'replace') {
        for (const st of STORES) await adapter.clear(st);
      }
      for (const wv of bundle.worldviews || []) {
        if (wv?.id) await adapter.put('worldviews', normalizeWorldview(wv));
      }
      for (const cl of bundle.clans || []) {
        if (cl?.id) await adapter.put('clans', normalizeClan(cl));
      }
      for (const ch of bundle.characters || []) {
        if (ch?.id) await adapter.put('characters', normalizeCharacter(ch));
      }
      for (const cu of bundle.customEntries || []) {
        if (cu?.id) await adapter.put('customEntries', cu);
      }
    },
  };
}
