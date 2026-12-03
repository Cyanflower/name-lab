// Name Lab — 族谱节点树布局引擎（零依赖纯函数，支持竖向 TB / 横向 LR 与夫妻联姻单元）

const TB_DIMS = {
  cardW: 168,
  spouseW: 152,
  cardH: 76,
  coupleGap: 24,
  siblingGap: 24,
  treeGap: 44,
  rowStep: 132,
  padLeft: 86,
  padTop: 24,
  padRight: 36,
  padBottom: 40,
};

const LR_DIMS = {
  cardW: 188,
  cardH: 74,
  spouseH: 70,
  stackGap: 8,
  siblingGapY: 22,
  treeGapY: 36,
  colStep: 252,
  padLeft: 28,
  padTop: 48,
  padRight: 44,
  padBottom: 32,
};

function compactClanName(name) {
  return String(name || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim() || name || '';
}

/**
 * 构建宗族林木结构并解析配偶联姻归属（兼容独立配偶、跨族联姻与同族婚配）
 */
export function buildClanTreeForest(members = [], allCharacters = [], allClans = [], clan = null) {
  const clanId = clan?.id || '';
  const memberById = new Map(members.map((m) => [m.id, m]));
  const allById = new Map((allCharacters.length ? allCharacters : members).map((c) => [c.id, c]));
  const clanById = new Map(allClans.map((c) => [c.id, c]));

  const childrenMap = new Map();
  for (const m of members) {
    if (m.parentId && memberById.has(m.parentId) && m.parentId !== m.id) {
      if (!childrenMap.has(m.parentId)) childrenMap.set(m.parentId, []);
      childrenMap.get(m.parentId).push(m);
    }
  }

  // 同族无父母、无直系下属的根配偶，优先吸附到其配偶主枝并列显示，避免重复占两条根枝
  const rawRoots = members.filter((m) => !m.parentId || !memberById.has(m.parentId) || m.parentId === m.id);
  const absorbedSameClanSpouseIds = new Set();

  for (const r of rawRoots) {
    if (absorbedSameClanSpouseIds.has(r.id)) continue;
    if ((childrenMap.get(r.id) || []).length > 0) continue;
    const partnerLink = (r.spouseLinks || []).find((l) => memberById.has(l.charId) && !absorbedSameClanSpouseIds.has(l.charId));
    if (!partnerLink) continue;
    const partner = memberById.get(partnerLink.charId);
    const partnerHasParentsOrKids = Boolean(partner.parentId && memberById.has(partner.parentId)) || (childrenMap.get(partner.id) || []).length > 0;
    const partnerIdx = members.findIndex((m) => m.id === partner.id);
    const myIdx = members.findIndex((m) => m.id === r.id);
    if (partnerHasParentsOrKids || partnerIdx < myIdx) {
      absorbedSameClanSpouseIds.add(r.id);
    }
  }

  const roots = rawRoots.filter((r) => !absorbedSameClanSpouseIds.has(r.id));
  const pairedSpousesMap = new Map();
  const crossRefsMap = new Map();
  const inTreeSpouseIds = new Set();

  for (const m of members) {
    if (absorbedSameClanSpouseIds.has(m.id)) continue;
    const paired = [];
    const crossRefs = [];
    for (const l of m.spouseLinks || []) {
      const sp = allById.get(l.charId);
      if (!sp) continue;
      inTreeSpouseIds.add(sp.id);
      if (!sp.clanId) {
        paired.push({
          char: sp,
          role: l.role || '配偶',
          originType: 'standalone',
          originLabel: '独立配偶',
          clanName: '',
        });
      } else if (sp.clanId !== clanId) {
        const otherName = clanById.get(sp.clanId)?.name || '他族';
        paired.push({
          char: sp,
          role: l.role || '配偶',
          originType: 'cross_clan',
          originLabel: `联姻·${compactClanName(otherName)}`,
          clanName: otherName,
        });
      } else if (absorbedSameClanSpouseIds.has(sp.id)) {
        paired.push({
          char: sp,
          role: l.role || '配偶',
          originType: 'same_clan',
          originLabel: '同族',
          clanName: clan?.name || '',
        });
      } else {
        crossRefs.push({
          char: sp,
          role: l.role || '配偶',
          originType: 'same_clan_branch',
          originLabel: '同族另枝',
          clanName: clan?.name || '',
        });
      }
    }
    if (paired.length) pairedSpousesMap.set(m.id, paired);
    if (crossRefs.length) crossRefsMap.set(m.id, crossRefs);
  }

  return {
    roots,
    childrenMap,
    memberById,
    allById,
    clanById,
    absorbedSameClanSpouseIds,
    pairedSpousesMap,
    crossRefsMap,
    inTreeSpouseIds,
  };
}

function buildRoundedElbowPathTB(ax, ay, midY, tx, ty) {
  const dx = tx - ax;
  if (Math.abs(dx) < 2) return `M ${ax} ${ay} V ${ty}`;
  const r = Math.min(9, Math.abs(dx) / 2, Math.max(4, Math.abs(midY - ay) - 2), Math.max(4, Math.abs(ty - midY) - 2));
  const dir = dx > 0 ? 1 : -1;
  return [
    `M ${ax} ${ay}`,
    `V ${midY - r}`,
    `Q ${ax} ${midY} ${ax + dir * r} ${midY}`,
    `H ${tx - dir * r}`,
    `Q ${tx} ${midY} ${tx} ${midY + r}`,
    `V ${ty}`,
  ].join(' ');
}

function buildCurvePathLR(ax, ay, tx, ty) {
  const span = Math.max(24, (tx - ax) * 0.5);
  return `M ${ax} ${ay} C ${ax + span} ${ay}, ${tx - span} ${ty}, ${tx} ${ty}`;
}

/**
 * 计算竖向（tree_tb）或横向（tree_lr）节点树图形布局，保证节点与伴侣卡零重叠
 */
export function computeFamilyGraphLayout(members = [], allCharacters = [], allClans = [], clan = null, mode = 'tree_tb') {
  const forest = buildClanTreeForest(members, allCharacters, allClans, clan);
  if (!forest.roots.length) {
    return { cards: [], marriageEdges: [], lineageEdges: [], guides: [], width: 0, height: 0, mode, forest };
  }

  const minGen = members.reduce((acc, c) => Math.min(acc, c.generation || 1), Infinity);
  const baseGen = Number.isFinite(minGen) ? minGen : 1;

  // 构建递归单元树（防循环引用）
  const visited = new Set();
  const buildUnit = (charNode, minLevel = 0) => {
    if (visited.has(charNode.id)) return null;
    visited.add(charNode.id);
    const level = Math.max(minLevel, (charNode.generation || baseGen) - baseGen);
    const spouses = forest.pairedSpousesMap.get(charNode.id) || [];
    const crossRefs = forest.crossRefsMap.get(charNode.id) || [];
    const rawKids = (forest.childrenMap.get(charNode.id) || []).filter((k) => !forest.absorbedSameClanSpouseIds.has(k.id));
    const children = [];
    for (const k of rawKids) {
      const childUnit = buildUnit(k, level + 1);
      if (childUnit) children.push(childUnit);
    }
    return {
      id: charNode.id,
      char: charNode,
      spouses,
      crossRefs,
      level,
      children,
      // 布局期赋值
      ownBreadth: 0,
      subtreeBreadth: 0,
      x: 0,
      y: 0,
      primaryBox: null,
      spouseBoxes: [],
    };
  };

  const rootUnits = forest.roots.map((r) => buildUnit(r, Math.max(0, (r.generation || baseGen) - baseGen))).filter(Boolean);
  const allUnits = [];
  const collectUnits = (u) => {
    allUnits.push(u);
    for (const c of u.children) collectUnits(c);
  };
  for (const ru of rootUnits) collectUnits(ru);

  const isLR = mode === 'tree_lr';

  if (!isLR) {
    // ── 竖向树（Top → Bottom）：breadth = horizontal X，depth = vertical Y ──
    const D = TB_DIMS;
    const measureTB = (u) => {
      u.ownBreadth = D.cardW + u.spouses.length * (D.coupleGap + D.spouseW);
      if (!u.children.length) {
        u.subtreeBreadth = u.ownBreadth;
        return u.subtreeBreadth;
      }
      let kidsSum = 0;
      u.children.forEach((c, idx) => {
        kidsSum += measureTB(c);
        if (idx > 0) kidsSum += D.siblingGap;
      });
      u.kidsSpan = kidsSum;
      u.subtreeBreadth = Math.max(u.ownBreadth, kidsSum);
      return u.subtreeBreadth;
    };

    const placeTB = (u, leftX) => {
      u.x = leftX + (u.subtreeBreadth - u.ownBreadth) / 2;
      u.y = D.padTop + u.level * D.rowStep;
      u.primaryBox = { x: u.x, y: u.y, w: D.cardW, h: D.cardH };
      u.spouseBoxes = u.spouses.map((sp, i) => ({
        sp,
        x: u.x + D.cardW + D.coupleGap + i * (D.spouseW + D.coupleGap),
        y: u.y,
        w: D.spouseW,
        h: D.cardH,
      }));
      if (u.children.length) {
        let curX = leftX + (u.subtreeBreadth - u.kidsSpan) / 2;
        for (const c of u.children) {
          placeTB(c, curX);
          curX += c.subtreeBreadth + D.siblingGap;
        }
      }
    };

    let curRootX = D.padLeft;
    for (const ru of rootUnits) {
      measureTB(ru);
      placeTB(ru, curRootX);
      curRootX += ru.subtreeBreadth + D.treeGap;
    }

    const cards = [];
    const marriageEdges = [];
    const lineageEdges = [];
    const maxLevel = allUnits.reduce((m, u) => Math.max(m, u.level), 0);

    for (const u of allUnits) {
      cards.push({
        id: u.char.id,
        char: u.char,
        box: u.primaryBox,
        isSpouse: false,
        originType: 'member',
        originLabel: '',
        role: '',
        crossRefs: u.crossRefs,
        unitLevel: u.level,
      });
      u.spouseBoxes.forEach((sb, idx) => {
        const prevRight = idx === 0 ? (u.primaryBox.x + u.primaryBox.w) : (u.spouseBoxes[idx - 1].x + u.spouseBoxes[idx - 1].w);
        const midY = u.primaryBox.y + u.primaryBox.h / 2;
        marriageEdges.push({
          x1: prevRight,
          y1: midY,
          x2: sb.x,
          y2: midY,
          midX: (prevRight + sb.x) / 2,
          midY,
          role: sb.sp.role,
          crossClan: sb.sp.originType === 'cross_clan',
        });
        cards.push({
          id: sb.sp.char.id,
          char: sb.sp.char,
          box: { x: sb.x, y: sb.y, w: sb.w, h: sb.h },
          isSpouse: true,
          partnerId: u.char.id,
          partnerName: u.char.displayName,
          originType: sb.sp.originType,
          originLabel: sb.sp.originLabel,
          clanName: sb.sp.clanName,
          role: sb.sp.role,
          crossRefs: [],
          unitLevel: u.level,
        });
      });

      for (const c of u.children) {
        let ax = u.primaryBox.x + u.primaryBox.w / 2;
        let ay = u.primaryBox.y + u.primaryBox.h;
        if (u.spouseBoxes.length === 1) {
          // 唯一夫妻对：从婚联中点向下分枝
          ax = (u.primaryBox.x + u.primaryBox.w + u.spouseBoxes[0].x) / 2;
          ay = u.primaryBox.y + u.primaryBox.h / 2;
        } else if (u.spouseBoxes.length > 1 && c.char.coParentId) {
          const sb = u.spouseBoxes.find((x) => x.sp.char.id === c.char.coParentId);
          if (sb) {
            ax = sb.x + sb.w / 2;
            ay = sb.y + sb.h;
          }
        }
        const tx = c.primaryBox.x + c.primaryBox.w / 2;
        const ty = c.primaryBox.y;
        const midY = u.primaryBox.y + D.cardH + 26;
        lineageEdges.push({
          fromId: u.id,
          toId: c.id,
          d: buildRoundedElbowPathTB(ax, ay, midY, tx, ty),
        });
      }
    }

    const totalW = Math.max(420, curRootX - D.treeGap + D.padRight);
    const totalH = D.padTop + (maxLevel + 1) * D.rowStep - (D.rowStep - D.cardH) + D.padBottom;
    const guides = Array.from({ length: maxLevel + 1 }, (_, lvl) => ({
      level: lvl,
      label: `第 ${baseGen + lvl} 代`,
      x: 12,
      y: D.padTop + lvl * D.rowStep + D.cardH / 2,
      lineY: D.padTop + lvl * D.rowStep - 14,
    }));

    return { cards, marriageEdges, lineageEdges, guides, width: totalW, height: totalH, mode, forest };
  }

  // ── 横向树（Left → Right）：breadth = vertical Y，depth = horizontal X ──
  const L = LR_DIMS;
  const measureLR = (u) => {
    u.ownBreadth = L.cardH + u.spouses.length * (L.stackGap + L.spouseH);
    if (!u.children.length) {
      u.subtreeBreadth = u.ownBreadth;
      return u.subtreeBreadth;
    }
    let kidsSum = 0;
    u.children.forEach((c, idx) => {
      kidsSum += measureLR(c);
      if (idx > 0) kidsSum += L.siblingGapY;
    });
    u.kidsSpan = kidsSum;
    u.subtreeBreadth = Math.max(u.ownBreadth, kidsSum);
    return u.subtreeBreadth;
  };

  const placeLR = (u, topY) => {
    u.x = L.padLeft + u.level * L.colStep;
    u.y = topY + (u.subtreeBreadth - u.ownBreadth) / 2;
    u.primaryBox = { x: u.x, y: u.y, w: L.cardW, h: L.cardH };
    u.spouseBoxes = u.spouses.map((sp, i) => ({
      sp,
      x: u.x,
      y: u.y + L.cardH + L.stackGap + i * (L.spouseH + L.stackGap),
      w: L.cardW,
      h: L.spouseH,
    }));
    if (u.children.length) {
      let curY = topY + (u.subtreeBreadth - u.kidsSpan) / 2;
      for (const c of u.children) {
        placeLR(c, curY);
        curY += c.subtreeBreadth + L.siblingGapY;
      }
    }
  };

  let curRootY = L.padTop;
  for (const ru of rootUnits) {
    measureLR(ru);
    placeLR(ru, curRootY);
    curRootY += ru.subtreeBreadth + L.treeGapY;
  }

  const cards = [];
  const marriageEdges = [];
  const lineageEdges = [];
  const maxLevel = allUnits.reduce((m, u) => Math.max(m, u.level), 0);

  for (const u of allUnits) {
    cards.push({
      id: u.char.id,
      char: u.char,
      box: u.primaryBox,
      isSpouse: false,
      originType: 'member',
      originLabel: '',
      role: '',
      crossRefs: u.crossRefs,
      unitLevel: u.level,
    });
    u.spouseBoxes.forEach((sb, idx) => {
      const prevBottom = idx === 0 ? (u.primaryBox.y + u.primaryBox.h) : (u.spouseBoxes[idx - 1].y + u.spouseBoxes[idx - 1].h);
      const railX = u.primaryBox.x + 26;
      marriageEdges.push({
        x1: railX,
        y1: prevBottom,
        x2: railX,
        y2: sb.y,
        midX: railX,
        midY: (prevBottom + sb.y) / 2,
        role: sb.sp.role,
        crossClan: sb.sp.originType === 'cross_clan',
        vertical: true,
      });
      cards.push({
        id: sb.sp.char.id,
        char: sb.sp.char,
        box: { x: sb.x, y: sb.y, w: sb.w, h: sb.h },
        isSpouse: true,
        partnerId: u.char.id,
        partnerName: u.char.displayName,
        originType: sb.sp.originType,
        originLabel: sb.sp.originLabel,
        clanName: sb.sp.clanName,
        role: sb.sp.role,
        crossRefs: [],
        unitLevel: u.level,
      });
    });

    for (const c of u.children) {
      let ax = u.primaryBox.x + u.primaryBox.w;
      let ay = u.primaryBox.y + u.primaryBox.h / 2;
      if (u.spouseBoxes.length === 1) {
        ay = (u.primaryBox.y + u.spouseBoxes[0].y + u.spouseBoxes[0].h) / 2;
      } else if (u.spouseBoxes.length > 1 && c.char.coParentId) {
        const sb = u.spouseBoxes.find((x) => x.sp.char.id === c.char.coParentId);
        if (sb) ay = sb.y + sb.h / 2;
      }
      const tx = c.primaryBox.x;
      const ty = c.primaryBox.y + c.primaryBox.h / 2;
      lineageEdges.push({
        fromId: u.id,
        toId: c.id,
        d: buildCurvePathLR(ax, ay, tx, ty),
      });
    }
  }

  const totalW = L.padLeft + (maxLevel + 1) * L.colStep - (L.colStep - L.cardW) + L.padRight;
  const totalH = Math.max(320, curRootY - L.treeGapY + L.padBottom);
  const guides = Array.from({ length: maxLevel + 1 }, (_, lvl) => ({
    level: lvl,
    label: `第 ${baseGen + lvl} 代`,
    x: L.padLeft + lvl * L.colStep + L.cardW / 2,
    y: 12,
    lineX: L.padLeft + lvl * L.colStep - 14,
  }));

  return { cards, marriageEdges, lineageEdges, guides, width: totalW, height: totalH, mode, forest };
}
