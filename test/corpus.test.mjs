import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DATA_DIR = resolve(import.meta.dir, '../public/data');
const loadJson = (name) => JSON.parse(readFileSync(resolve(DATA_DIR, name), 'utf8'));

describe('corpus integrity', () => {
  const chars = loadJson('chars.json');
  const lookup = loadJson('lookup.json');
  const surnames = loadJson('surnames.json');
  const ziRelations = loadJson('zi_relations.json');
  const classics = loadJson('classics.json');

  test('curated chars schema and volume', () => {
    expect(chars.length).toBeGreaterThanOrEqual(1000);
    const seen = new Set();
    for (const ch of chars) {
      expect(ch.c.length).toBe(1);
      expect(seen.has(ch.c)).toBe(false);
      seen.add(ch.c);
      expect(Array.isArray(ch.p) && ch.p.length >= 1).toBe(true);
      expect(['金', '木', '水', '火', '土']).toContain(ch.wx);
      expect(['平', '仄']).toContain(ch.pz);
      expect(ch.g.length).toBeGreaterThanOrEqual(2);
      expect(ch.s).toBeGreaterThan(0);
    }
  });

  test('lookup covers 8000+ Hanzi including rare curated chars', () => {
    const keys = Object.keys(lookup);
    expect(keys.length).toBeGreaterThan(8000);
    for (const sample of ['渊', '瑾', '旻', '璟', '玙', '偃', '茝']) {
      expect(lookup[sample]).toBeDefined();
      expect(lookup[sample].length).toBe(9);
    }
  });

  test('pre-Qin Xing and Shi mappings + polyphone surnames are accurate', () => {
    const xingNames = new Set(surnames.ancientXing.map((x) => x.name));
    expect(xingNames.has('姬')).toBe(true);
    expect(xingNames.has('姜')).toBe(true);
    expect(xingNames.has('嬴')).toBe(true);
    expect(xingNames.has('姒')).toBe(true);
    expect(xingNames.has('芈')).toBe(true);

    const jin = surnames.ancientShi.find((s) => s.name === '晋');
    expect(jin).toBeDefined();
    expect(jin.xing).toContain('姬');

    const qu = surnames.ancientShi.find((s) => s.name === '屈');
    expect(qu.xing).toContain('芈');

    const bu = surnames.singleSurnames.find((s) => s.name === '卜');
    expect(bu.pinyin).toBe('bǔ');
    const gan = surnames.singleSurnames.find((s) => s.name === '干');
    expect(gan.pinyin).toBe('gān');
    const shen = surnames.singleSurnames.find((s) => s.name === '沈');
    expect(shen.pinyin).toBe('shěn');
  });

  test('zi relations and classics are populated and well-formed', () => {
    expect(ziRelations.pairs.length).toBeGreaterThan(250);
    expect(ziRelations.antonymClusters['明朗']).toContain('幽晦');
    expect(classics.lines.length).toBeGreaterThan(8000);
    const hasShijing = classics.lines.some((l) => l[0] === '诗经' && l[2].includes('关关雎鸠'));
    const hasChuci = classics.lines.some((l) => l[0] === '楚辞' && l[2].includes('正则'));
    expect(hasShijing).toBe(true);
    expect(hasChuci).toBe(true);
  });
});
