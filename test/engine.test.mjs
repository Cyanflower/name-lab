import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  getRuleSets,
  inspectChar,
  inspectSurnameText,
  migrateEraId,
  registerRuleSet,
  resolveRuleSetForEra,
  searchClassics,
  wuxingForGeneration,
} from '../public/engine.js';
import { createStorage } from '../public/store.js';
import { computeFamilyGraphLayout } from '../public/tree-layout.js';

const DATA_DIR = resolve(import.meta.dir, '../public/data');
const loadJson = (name) => JSON.parse(readFileSync(resolve(DATA_DIR, name), 'utf8'));

const index = createCorpusIndex({
  chars: loadJson('chars.json'),
  lookup: loadJson('lookup.json'),
  surnames: loadJson('surnames.json'),
  ziRelations: loadJson('zi_relations.json'),
  classics: loadJson('classics.json'),
});

describe('ancient rule sets', () => {
  test('zhou_male distinguishes Xing and Shi and prioritizes derived Shi', () => {
    const rs = getRuleSet('zhou_male');
    const shiList = filterCandidates(index, 'shi', 'shi', { xing: '姬' });
    expect(shiList.length).toBeGreaterThan(20);
    expect(shiList[0].featured).toBe(true);
    const jinIdx = shiList.findIndex((s) => s.value === '晋');
    const qiIdx = shiList.findIndex((s) => s.value === '齐');
    expect(jinIdx).toBeGreaterThanOrEqual(0);
    expect(qiIdx).toBeGreaterThan(jinIdx);

    const composed = rs.compose({ xing: '姬', shi: '晋', rank: '仲', ming1: '重', ming2: '耳', enableMing2: true, zi: '子安' }, index);
    expect(composed.displayName).toBe('晋重耳');
    expect(composed.formalRecord).toContain('姬姓');
    expect(composed.formalRecord).toContain('晋氏');

    const mismatch = rs.compose({ xing: '姜', shi: '晋', ming1: '渊' }, index);
    expect(mismatch.ritualNotes.some((n) => n.includes('考据提醒'))).toBe(true);
  });

  test('zhou_female supports rank/state/posthumous + Xing', () => {
    const rs = getRuleSet('zhou_female');
    const composed = rs.compose({ stateOrShi: '齐', rank: '孟', xing: '姜' }, index);
    expect(composed.forms.some((f) => f.value === '孟姜')).toBe(true);
    expect(composed.forms.some((f) => f.value === '齐姜')).toBe(true);
  });

  test('shang supports preTitle + heavenly stem day names and female Fu-names', () => {
    const rs = getRuleSet('shang');
    const king = rs.compose({ shi: '殷', preTitle: '武', stem: '丁' }, index);
    expect(king.displayName).toBe('武丁');
    const lady = rs.compose({ shi: '雀', preTitle: '妇', stem: '好' }, index);
    expect(lady.displayName).toBe('妇好');
  });

  test('tang_qing supports explicit zibei position (before/after) and implicit radical/wuxing cycle', () => {
    const rs = getRuleSet('tang_qing');
    const before = rs.compose({ xing: '沈', zibei: '景', ming1: '渊', zibeiPos: 'before' }, index);
    expect(before.displayName).toBe('沈景渊');
    const after = rs.compose({ xing: '沈', zibei: '景', ming1: '渊', zibeiPos: 'after' }, index);
    expect(after.displayName).toBe('沈渊景');

    const jadeClan = { implicitRule: { type: 'radical', value: '王' } };
    const jadePool = filterCandidates(index, 'ming1', 'char', {}, { maxRarity: '3' }, jadeClan);
    expect(jadePool.length).toBeGreaterThan(10);
    expect(jadePool.every((c) => c.r === '王')).toBe(true);

    expect(wuxingForGeneration('木', 1)).toBe('木');
    expect(wuxingForGeneration('木', 2)).toBe('火');
    expect(wuxingForGeneration('木', 3)).toBe('土');
    expect(wuxingForGeneration('木', 4)).toBe('金');
    expect(wuxingForGeneration('木', 5)).toBe('水');
    const firePool = filterCandidates(
      index,
      'ming1',
      'char',
      {},
      { maxRarity: '3', generationNum: 2 },
      { implicitRule: { type: 'wuxing_cycle', startWx: '木' } }
    );
    expect(firePool.length).toBeGreaterThan(20);
    expect(firePool.every((c) => c.wx === '火')).toBe(true);

    // Zibei opens both recommended generational chars AND full 1200+ / 8188 lookup pool
    const zibeiDefault = filterCandidates(index, 'zibei', 'zibei', {}, { maxRarity: '3' });
    expect(zibeiDefault.filter((x) => x.featured).length).toBeGreaterThan(60);
    expect(zibeiDefault.length).toBeGreaterThan(1000);
    const zibeiLookup = filterCandidates(index, 'zibei', 'zibei', {}, { search: '瞫' });
    expect(zibeiLookup.some((x) => x.value === '瞫')).toBe(true);
  });
});

describe('courtesy-name (取字) derivation', () => {
  test('derives allusions, synonyms, antonyms, and co-occurring classic chars', () => {
    const resYun = deriveZiCandidates(index, { ming1: '云' }, { prefix: '子', gender: '男' });
    expect(resYun.allusion.some((x) => x.zi === '子龙' || x.zi === '从龙')).toBe(true);

    const resMing = deriveZiCandidates(index, { ming1: '明' }, { prefix: '子', gender: '男' });
    expect(resMing.antonym.some((x) => x.zi.includes('晦') || x.raw === '晦' || x.raw === '潜')).toBe(true);
    expect(resMing.synonym.length).toBeGreaterThan(0);

    const resExpanded = deriveZiCandidates(index, { ming1: '渊' }, { prefix: '子', gender: '男', expanded: true });
    const resNormal = deriveZiCandidates(index, { ming1: '渊' }, { prefix: '子', gender: '男', expanded: false });
    expect(resExpanded.synonym.length).toBeGreaterThan(resNormal.synonym.length);

    const freeZi = buildFreeZiCandidates(index, { ming1: '渊' }, { maxRarity: '3' }, { prefix: '子', search: '瞻' });
    expect(freeZi.some((x) => x.zi === '子瞻')).toBe(true);
    expect(freeZi.some((x) => x.raw === '渊')).toBe(false);

    // Taboo char excludes candidates containing it
    const resTaboo = deriveZiCandidates(index, { ming1: '云' }, { prefix: '子', tabooChars: '龙' });
    expect(resTaboo.allusion.some((x) => x.zi.includes('龙'))).toBe(false);
  });
});

describe('prosody, taboo, classics search & extensibility', () => {
  test('flags taboo chars with alternatives and detects clan duplicates', () => {
    const rs = getRuleSet('tang_qing');
    const state = { xing: '沈', zibei: '景', ming1: '渊', zi: '子默' };
    const composed = rs.compose(state, index);
    const diag = analyzeNameProsody(index, rs.id, state, composed, {
      tabooChars: '渊',
      usedNames: new Set(['沈景渊']),
    });
    expect(diag.pinyinLine).toBe('shěn jǐng yuān');
    expect(diag.pingzePattern).toBe('仄仄平');
    expect(diag.warnings.some((w) => w.code === 'taboo')).toBe(true);
    expect(diag.warnings.some((w) => w.code === 'duplicate_full')).toBe(true);

    const yc = inspectSurnameText(index, '尉迟', 'surname');
    expect(yc.map((x) => x.p[0])).toEqual(['yù', 'chí']);
  });

  test('inspectChar handles non-curated standard Hanzi cleanly', () => {
    const info = inspectChar(index, '瞫');
    expect(info.p[0]).toBe('shěn');
    expect(info.pz).toBe('仄');
  });

  test('searchClassics locates pre-Qin quotes by char', () => {
    const hits = searchClassics(index, { char: '雎', book: '诗经' });
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].line).toContain('关关雎鸠');
  });

  test('registerRuleSet reserves extensibility for future cultures', () => {
    registerRuleSet({
      id: 'ext_test',
      cultureGroup: 'fantasy',
      name: '扩展测试体例',
      eraTag: '扩展',
      summary: '验证规则引擎插拔接口',
      slots: [{ id: 'ming1', label: '名', kind: 'char', required: true, help: 'test' }],
      compose: (st) => ({ displayName: st.ming1 || '', ming: st.ming1 || '', formalRecord: '', forms: [], ritualNotes: [] }),
    });
    expect(getRuleSets().some((r) => r.id === 'ext_test')).toBe(true);
  });

  test('5 unified eras map cleanly to rule sets and migrate legacy tags', () => {
    const eras = getEras();
    expect(eras.map((e) => e.id)).toEqual(['zhou', 'shang', 'han_wei', 'tang_qing', 'custom_ancient']);
    expect(getEra('zhou').hasGenderRitual).toBe(true);
    expect(getEra('shang').hasGenderRitual).toBe(true);
    expect(getEra('tang_qing').hasGenderRitual).toBe(false);

    expect(resolveRuleSetForEra('zhou', 'male')).toBe('zhou_male');
    expect(resolveRuleSetForEra('zhou', 'female')).toBe('zhou_female');
    expect(resolveRuleSetForEra('zhou', '女')).toBe('zhou_female');
    expect(resolveRuleSetForEra('tang_qing', 'female')).toBe('tang_qing');

    expect(eraFromRuleSetId('zhou_male')).toBe('zhou');
    expect(eraFromRuleSetId('zhou_female')).toBe('zhou');
    expect(eraFromRuleSetId('han_wei')).toBe('han_wei');

    expect(migrateEraId('上古')).toBe('zhou');
    expect(migrateEraId('zhou_female')).toBe('zhou');
    expect(migrateEraId('汉魏')).toBe('han_wei');
    expect(migrateEraId('明清')).toBe('tang_qing');
    expect(migrateEraId('架空')).toBe('custom_ancient');
  });

  test('formatClanTreeMarkdown renders nested generations and placeholder tags', () => {
    const md = formatClanTreeMarkdown(
      { name: '姑苏沈氏', xing: '沈', zibeiPoem: '文景承明德', tabooChars: '玄' },
      [
        { id: 'c1', generation: 1, parentId: '', displayName: '沈文衡', state: { zi: '子平' }, notes: '家主' },
        { id: 'c2', generation: 2, parentId: 'c1', displayName: '沈景昭', state: { zi: '子晦' } },
        { id: 'c3', generation: 2, parentId: 'c1', displayName: '次女（待起名）', isPlaceholder: true },
      ],
      { name: '大靖世家谱系' }
    );
    expect(md).toContain('# 姑苏沈氏');
    expect(md).toContain('大靖世家谱系');
    expect(md).toContain('- **第1代** 沈文衡，字子平（家主）');
    expect(md).toContain('  - **第2代** 沈景昭，字子晦');
    expect(md).toContain('  - **第2代** 次女（待起名） [占位]');
  });

  test('storage fallback works in headless mode, normalizes legacy eraTag, and cascades deletes', async () => {
    const store = await createStorage();
    await store.seedDefaultsIfNeeded();
    const initial = await store.listAll();
    expect(initial.worldviews.length).toBeGreaterThanOrEqual(2);
    expect(initial.clans.length).toBeGreaterThanOrEqual(3);
    expect(initial.characters.length).toBeGreaterThanOrEqual(4);
    expect(initial.worldviews.every((w) => ['zhou', 'shang', 'han_wei', 'tang_qing', 'custom_ancient'].includes(w.era))).toBe(true);

    // Legacy eraTag auto-migrates to era
    const wv = await store.saveWorldview({ name: '测试朝代', eraTag: '上古', tabooChars: '旦' });
    expect(wv.era).toBe('zhou');
    const clan = await store.saveClan({ worldviewId: wv.id, name: '测试族', xing: '姬', shi: '郑' });
    const ch = await store.saveCharacter({ worldviewId: wv.id, clanId: clan.id, displayName: '郑某', generation: 1 });
    const bundle = await store.exportBundle();
    expect(bundle.version).toBe(2);
    expect(bundle.worldviews.some((w) => w.id === wv.id && w.era === 'zhou')).toBe(true);
    expect(bundle.characters.some((c) => c.id === ch.id)).toBe(true);

    await store.deleteWorldview(wv.id);
    const afterDelete = await store.listAll();
    expect(afterDelete.worldviews.some((w) => w.id === wv.id)).toBe(false);
    expect(afterDelete.clans.some((c) => c.id === clan.id)).toBe(false);
    expect(afterDelete.characters.some((c) => c.id === ch.id)).toBe(false);
  });

  test('spouses: standalone creation, cross-clan linking, late backfill & clean delete', async () => {
    const store = await createStorage();
    const wv = await store.saveWorldview({ name: '联姻世界', era: 'tang_qing' });
    const clanA = await store.saveClan({ worldviewId: wv.id, name: '姑苏沈氏', xing: '沈' });
    const husband = await store.saveCharacter({ worldviewId: wv.id, clanId: clanA.id, displayName: '沈文衡', gender: '男', generation: 1 });
    // Day 1: standalone spouse before natal clan exists
    const wife = await store.saveCharacter({ worldviewId: wv.id, clanId: '', displayName: '林清婉', gender: '女', generation: 1 });
    await store.linkSpouses(husband.id, wife.id, '正室');

    let data = await store.listAll();
    let hRec = data.characters.find((c) => c.id === husband.id);
    let wRec = data.characters.find((c) => c.id === wife.id);
    expect(hRec.spouseLinks[0]).toEqual({ charId: wife.id, role: '正室' });
    expect(wRec.spouseLinks[0]).toEqual({ charId: husband.id, role: '夫君' });

    // Day 2: natal clan B added later, wife backfilled into clan B preserving spouseLinks!
    const clanB = await store.saveClan({ worldviewId: wv.id, name: '江南林氏', xing: '林' });
    const fatherInLaw = await store.saveCharacter({ worldviewId: wv.id, clanId: clanB.id, displayName: '林承宗', gender: '男', generation: 1 });
    await store.saveCharacter({ ...wRec, clanId: clanB.id, clanName: clanB.name, parentId: fatherInLaw.id, generation: 2 });

    data = await store.listAll();
    wRec = data.characters.find((c) => c.id === wife.id);
    expect(wRec.clanId).toBe(clanB.id);
    expect(wRec.parentId).toBe(fatherInLaw.id);
    expect(wRec.spouseLinks.some((l) => l.charId === husband.id)).toBe(true);

    // Deleting wife cleans up husband.spouseLinks automatically
    await store.deleteCharacter(wife.id);
    data = await store.listAll();
    hRec = data.characters.find((c) => c.id === husband.id);
    expect(hRec.spouseLinks.length).toBe(0);
  });

  test('tree-layout renders TB and LR graphs with zero overlapping cards and spouse pairing', () => {
    const clanA = { id: 'ca', name: '沈氏' };
    const clanB = { id: 'cb', name: '林氏' };
    const members = [
      { id: 'p1', clanId: 'ca', parentId: '', generation: 1, gender: '男', displayName: '沈文衡', spouseLinks: [{ charId: 's1', role: '正室' }, { charId: 's2', role: '侧室' }] },
      { id: 'c1', clanId: 'ca', parentId: 'p1', coParentId: 's1', generation: 2, gender: '男', displayName: '沈景昭', spouseLinks: [] },
      { id: 'c2', clanId: 'ca', parentId: 'p1', coParentId: 's2', generation: 2, gender: '女', displayName: '沈景柔', spouseLinks: [] },
    ];
    const allChars = [
      ...members,
      { id: 's1', clanId: 'cb', generation: 1, gender: '女', displayName: '林清婉' },
      { id: 's2', clanId: '', generation: 1, gender: '女', displayName: '苏姨娘' },
    ];
    const allClans = [clanA, clanB];

    for (const mode of ['tree_tb', 'tree_lr']) {
      const layout = computeFamilyGraphLayout(members, allChars, allClans, clanA, mode);
      expect(layout.cards.length).toBe(5);
      expect(layout.marriageEdges.length).toBe(2);
      expect(layout.lineageEdges.length).toBe(2);
      expect(layout.cards.find((c) => c.id === 's1')?.originType).toBe('cross_clan');
      expect(layout.cards.find((c) => c.id === 's2')?.originType).toBe('standalone');
      // Assert pairwise non-overlap of every rendered card bounding box
      for (let i = 0; i < layout.cards.length; i++) {
        for (let j = i + 1; j < layout.cards.length; j++) {
          const a = layout.cards[i].box;
          const b = layout.cards[j].box;
          const overlapX = a.x < b.x + b.w && a.x + a.w > b.x;
          const overlapY = a.y < b.y + b.h && a.y + a.h > b.y;
          expect(overlapX && overlapY).toBe(false);
        }
      }
    }

    const md = formatClanTreeMarkdown(clanA, members, { name: '测试' }, allChars, allClans);
    expect(md).toContain('沈文衡');
    expect(md).toContain('林清婉（联姻·林氏）');
    expect(md).toContain('苏姨娘（独立配偶）');
  });

  test('character age formatting, persistence, role cards & markdown tree', async () => {
    expect(formatAgeLabel('24')).toBe('24岁');
    expect(formatAgeLabel('弱冠')).toBe('弱冠');
    expect(formatAgeLabel('')).toBe('');

    const rec = {
      displayName: '沈文衡',
      ruleSetName: '唐宋明清 · 宗族字辈',
      gender: '男',
      age: '46',
      formalRecord: '姓「沈」 · 名「文衡」',
    };
    expect(formatRoleCardText(rec)).toContain('【沈文衡】（男 · 46岁）');
    expect(formatRoleCardMarkdown(rec)).toContain('**年龄**：46岁');

    const treeMd = formatClanTreeMarkdown(
      { name: '沈氏' },
      [{ id: 'c1', generation: 1, parentId: '', displayName: '沈文衡', age: '46', state: { zi: '子平' } }],
    );
    expect(treeMd).toContain('- **第1代** 沈文衡，46岁，字子平');

    const store = await createStorage();
    const ch = await store.saveCharacter({ displayName: '林清婉', gender: '女', age: '及笄' });
    expect(ch.age).toBe('及笄');
    const all = await store.listAll();
    expect(all.characters.find((c) => c.id === ch.id)?.age).toBe('及笄');
  });

  test('candidate metadata carries semantic tones and glyph attributes across slots', () => {
    const surnames = filterCandidates(index, 'xing', 'surname', {}, {});
    const preQin = surnames.find((s) => s.badge === '先秦复姓');
    const hanJin = surnames.find((s) => s.badge === '汉晋复姓');
    const topSingle = surnames.find((s) => s.badge === '单姓 #1');
    expect(preQin?.badgeTone).toBe('amber');
    expect(hanJin?.badgeTone).toBe('azure');
    expect(topSingle?.badgeTone).toBe('jade');
    expect(Boolean(preQin?.subTag)).toBe(true);

    const zibeiDefault = filterCandidates(index, 'zibei', 'zibei', {}, { maxRarity: '3' });
    const zibeiCommon = zibeiDefault.find((z) => z.featured);
    const zibeiPool = zibeiDefault.find((z) => !z.featured);
    expect(zibeiCommon?.badgeTone).toBe('azure');
    expect(['金', '木', '水', '火', '土']).toContain(zibeiCommon?.wx);
    expect(Boolean(zibeiPool?.badgeTone)).toBe(true);
    expect(['金', '木', '水', '火', '土']).toContain(zibeiPool?.wx);

    const zibeiClan = filterCandidates(index, 'zibei', 'zibei', {}, {}, { zibeiPoem: '文景承' });
    expect(zibeiClan[0]?.badgeTone).toBe('amber');
    expect(zibeiClan[0]?.subTag).toBe('第 1 代');

    const ziDerived = deriveZiCandidates(index, { ming1: '明' }, { prefix: '子', gender: '男' });
    expect(ziDerived.synonym[0]?.badgeTone).toBe('azure');
    expect(ziDerived.antonym[0]?.badgeTone).toBe('crimson');
    expect(['金', '木', '水', '火', '土']).toContain(ziDerived.synonym[0]?.wx);

    const freeZi = buildFreeZiCandidates(index, { ming1: '渊' }, { maxRarity: '2' }, { prefix: '伯' });
    expect(['金', '木', '水', '火', '土']).toContain(freeZi[0]?.wxBadge);

    const haos = filterCandidates(index, 'hao', 'text', {}, { search: '居士' });
    expect(haos.length).toBeGreaterThan(0);
    expect(haos.every((h) => h.badgeTone && h.value.includes('居士'))).toBe(true);
  });
});
