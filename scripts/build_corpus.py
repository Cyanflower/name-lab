#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Build verified static JSON datasets for Name Lab into public/data/.
Inputs:
  - scripts/raw/pinyin.txt
  - scripts/raw/makemeahanzi.txt
  - /usr/share/rime-data/cn_dicts/8105.dict.yaml
  - scripts/raw/{shijing,chuci,lunyu,daxue,zhongyong,mengzi,qianziwen,tangshisanbaishou,baijiaxing}.json
  - scripts/data_curated_chars.py
  - scripts/data_surnames.py
  - scripts/data_zi_relations.py
"""

import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

import opencc

SCRIPT_DIR = Path(__file__).resolve().parent
RAW_DIR = SCRIPT_DIR / "raw"
OUT_DIR = SCRIPT_DIR.parent / "public" / "data"
RIME_8105 = Path("/usr/share/rime-data/cn_dicts/8105.dict.yaml")

sys.path.insert(0, str(SCRIPT_DIR))
from data_curated_chars import GROUPS
from data_surnames import (
    ANCIENT_SHI,
    ANCIENT_XING,
    BAIJIAXING_FIXES,
    COMPOUND_SURNAMES_EXTRA,
    SHANG_COMPONENTS,
    ZHOU_COMPONENTS,
)
from data_zi_relations import ANTONYM_CLUSTERS, CURATED_ZI_PAIRS, ZI_PREFIXES, ZI_SUFFIXES

TONE_MAP = {
    "ā": ("a", 1), "á": ("a", 2), "ǎ": ("a", 3), "à": ("a", 4),
    "ē": ("e", 1), "é": ("e", 2), "ě": ("e", 3), "è": ("e", 4),
    "ī": ("i", 1), "í": ("i", 2), "ǐ": ("i", 3), "ì": ("i", 4),
    "ō": ("o", 1), "ó": ("o", 2), "ǒ": ("o", 3), "ò": ("o", 4),
    "ū": ("u", 1), "ú": ("u", 2), "ǔ": ("u", 3), "ù": ("u", 4),
    "ǖ": ("v", 1), "ǘ": ("v", 2), "ǚ": ("v", 3), "ǜ": ("v", 4),
    "ü": ("v", 5), "ń": ("n", 2), "ň": ("n", 3), "ǹ": ("n", 4),
    "ḿ": ("m", 2),
}

INITIALS = [
    "zh", "ch", "sh",
    "b", "p", "m", "f", "d", "t", "n", "l",
    "g", "k", "h", "j", "q", "x",
    "r", "z", "c", "s", "y", "w",
]

# 常见古入声字表（平水韵入声高频姓名/诗文用字，只标确定无疑的古入声字）
RU_SHENG_CHARS = set(
    "一七八十百伯白碧璧壁毕必秘密觅匹漆戚缉辑息熄昔惜锡析晰悉习袭席夕汐"
    "侠狭洽甲押鸭业叶协洁杰结节捷竭铁烈列裂冽劣别灭雪折哲涉摄设舌热彻撤澈"
    "悦越粤阅月说缺绝穴血决诀掘屈曲局菊橘竹筑祝烛逐足族卒促俗宿肃粟续读独"
    "毒笃督突秃出黜述术束叔淑熟属蜀木目牧沐穆陆六录绿鹿禄麓谷骨哭酷屋物勿"
    "弗拂佛福幅蝠伏服复腹覆馥郁育域浴欲玉狱煜昱岳乐药跃约钥略掠觉角爵脚学"
    "削薛伯帛泊柏博搏薄北克刻客策册测侧色塞涩瑟墨默陌脉麦发法罚伐阀达答纳"
    "腊杂合盒鹤涸阁格革葛各割郭廓扩获霍豁活阔括或惑国黑赤尺斥敕炽饰识适室"
    "释实食石硕若弱诺落洛朔铎质执直立策国德吉及汲极即疾集籍寂博默昔"
    "逸哲彻洁节绝益翼亦奕译翌习席昔惜锡析晰夕汐"
    "阙发拔伐绝哲折节雪悦越月跃岳乐略角觉学鹤阁格郭霍获阔国黑默陌伯白百"
    "竹玉石吉德福泽墨逸哲彻洁节绝直立策国岳朔鹤铎执质博默寂适迹昔夕惜易"
    "弈译翌席习袭及汲极即疾集籍寂赤尺斥敕炽饰识适室释实食石硕若弱诺落洛"
    "朔月雪血绝决诀缺阙发法罚伐达答合鹤阁格革葛郭霍活阔国黑克客策测侧色"
    "塞瑟墨默麦伯帛泊柏博薄北百白碧璧毕必密觅匹七漆戚辑息昔惜锡析晰悉习"
    "袭席夕汐侠狭甲业叶协洁杰结节捷竭铁烈列裂冽别灭折哲涉摄设舌热彻澈悦"
    "越粤阅说屈曲局菊竹筑祝烛逐足族卒促俗宿肃续读独笃督突秃出述术束叔淑"
    "熟属蜀木目牧沐穆陆六录绿鹿禄谷骨屋物勿弗拂福伏服复馥郁育域浴欲玉昱"
    "岳跃约略觉角爵学削薛"
)

RADICAL_NORMALIZE = {
    "⺡": "氵", "水": "氵", "氺": "氵",
    "⺅": "亻", "人": "亻",
    "⺾": "艹", "艸": "艹",
    "⺖": "忄", "心": "心",
    "⻊": "足",
    "⻌": "辶", "辵": "辶",
    "⻖": "阝", "邑": "阝", "阜": "阝",
    "⺣": "灬",
    "⺭": "示", "礻": "示",
    "⺬": "示",
    "⻅": "见",
    "⻉": "贝",
    "⻊": "足",
    "⻋": "车",
    "⻐": "钅", "金": "钅",
    "⻔": "门",
    "⻗": "雨",
    "⻛": "风",
    "⻞": "饣",
    "⻣": "骨",
    "⻥": "鱼",
    "⻦": "鸟",
    "⻪": "马",
    "⺮": "竹",
    "⺳": "网",
    "⺶": "羊",
    "⺼": "月",
    "⻀": "艹",
    "⺙": "攵", "攴": "攵",
    "⺘": "扌", "手": "扌",
    "⺨": "犭", "犬": "犭",
    "⺪": "疋",
    "⺫": "目",
    "⺰": "纟", "糸": "纟",
    "⺷": "羊",
    "⺹": "耂",
    "⺽": "臼",
    "⺾": "艹",
    "⻁": "虍",
    "⻂": "衤", "衣": "衤",
    "⻃": "西",
    "⻇": "见",
    "⻎": "辶",
    "⻏": "阝",
    "⻐": "钅",
    "⻑": "长",
    "⻒": "长",
    "⻕": "阜",
    "⻖": "阝",
    "⻗": "雨",
    "⻘": "青",
    "⻙": "韦",
    "⻚": "页",
    "⻜": "飞",
    "⻝": "食",
    "⻟": "食",
    "⻠": "食",
    "⻡": "首",
    "⻢": "马",
    "⻤": "鬼",
    "⻨": "麦",
    "⻩": "黄",
    "⻫": "齐",
    "⻬": "齐",
    "⻭": "齿",
    "⻮": "齿",
    "⻯": "龙",
    "⻰": "龙",
    "⻱": "龟",
    "⻲": "龟",
    "⻳": "龟",
    "玉": "王",
    "言": "讠",
    "刀": "刂",
}

RADICAL_WUXING = {
    # 金
    "金": "金", "钅": "金", "刂": "金", "刀": "金", "戈": "金", "辛": "金", "西": "金",
    "兑": "金", "斤": "金", "矢": "金", "车": "金", "玉": "金", "王": "金", "贝": "金",
    "白": "金", "石": "土", "几": "金", "弋": "金", "干": "金",
    # 木
    "木": "木", "艹": "木", "竹": "木", "禾": "木", "米": "木", "耒": "木", "瓜": "木",
    "弓": "木", "广": "木", "青": "木", "麦": "木", "麻": "木", "采": "木", "片": "木",
    "角": "木", "舟": "金", "糸": "木", "纟": "木",
    # 水
    "氵": "水", "水": "水", "雨": "水", "冫": "水", "鱼": "水", "川": "金", "风": "水",
    "玄": "水", "门": "水", "黑": "水", "子": "水", "豕": "水", "鼠": "水", "穴": "水",
    "云": "水", "舟": "金",
    # 火
    "火": "火", "灬": "火", "日": "火", "光": "火", "心": "火", "忄": "火", "目": "火",
    "马": "火", "赤": "火", "炎": "火", "示": "火", "礼": "火", "衤": "火", "鹿": "火",
    "南": "火", "丙": "火", "丁": "火", "夏": "火",
    # 土
    "土": "土", "山": "土", "田": "土", "石": "土", "阝": "土", "阜": "土", "邑": "土",
    "厂": "土", "辰": "土", "里": "土", "黄": "土", "己": "土", "戊": "土", "皿": "土",
    "瓦": "土", "缶": "土", "玉": "土", "王": "土",
}
# Note: In Chinese naming convention, 王/玉旁 is commonly 土 or 金; default lookup uses 土 unless overridden in curated chars.
RADICAL_WUXING["王"] = "土"
RADICAL_WUXING["玉"] = "土"


def parse_pinyin_syllable(syl: str):
    """Return (marked, ascii_base, tone, initial, final)."""
    tone = 5
    chars = []
    for ch in syl.strip():
        if ch in TONE_MAP:
            base, t = TONE_MAP[ch]
            if tone == 5:
                tone = t
            chars.append(base)
        else:
            chars.append(ch)
    ascii_base = "".join(chars)
    ini = ""
    fin = ascii_base
    for cand in INITIALS:
        if ascii_base.startswith(cand):
            ini = cand
            fin = ascii_base[len(cand):]
            break
    return syl.strip(), ascii_base, tone, ini, fin


def load_pinyin():
    p_map = {}
    with open(RAW_DIR / "pinyin.txt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            # U+4E2D: zhōng,zhòng  # 中
            m = re.match(r"^U\+([0-9A-Fa-f]+):\s+([^#\s]+)", line)
            if not m:
                continue
            cp = int(m.group(1), 16)
            ch = chr(cp)
            syls = [s.strip() for s in m.group(2).split(",") if s.strip()]
            parsed = [parse_pinyin_syllable(s) for s in syls]
            p_map[ch] = parsed
    return p_map


def load_unihan_rs():
    import unicodedata
    SIMPLIFIED_RAD = {
        9: "亻", 61: "忄", 64: "扌", 85: "氵", 86: "灬", 94: "犭",
        96: "王", 113: "示", 118: "竹", 120: "纟", 130: "月", 140: "艹",
        145: "衤", 147: "见", 149: "讠", 154: "贝", 157: "足", 159: "车",
        162: "辶", 163: "阝", 167: "钅", 169: "门", 170: "阝", 173: "雨",
        178: "韦", 181: "页", 182: "风", 183: "飞", 184: "饣", 187: "马",
        189: "麦", 195: "鱼", 196: "鸟", 205: "齐", 211: "齿", 212: "龙", 213: "龟",
    }
    unihan = {}
    path = RAW_DIR / "Unihan_IRGSources.txt"
    if not path.exists():
        return unihan
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line or line.startswith("#"):
                continue
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 3:
                continue
            cp_str, field, val = parts[0], parts[1], parts[2]
            if not cp_str.startswith("U+"):
                continue
            ch = chr(int(cp_str[2:], 16))
            if len(ch) != 1:
                continue
            entry = unihan.setdefault(ch, {})
            if field == "kRSUnicode" and "rad" not in entry:
                first = val.split()[0]
                m = re.match(r"^(\d+)('?)\.", first)
                if m:
                    rnum = int(m.group(1))
                    is_simp = bool(m.group(2))
                    if is_simp and rnum in SIMPLIFIED_RAD:
                        rad = SIMPLIFIED_RAD[rnum]
                    else:
                        base_rad = unicodedata.normalize("NFKC", chr(0x2EFF + rnum))
                        rad = RADICAL_NORMALIZE.get(base_rad, base_rad)
                    entry["rad"] = rad
            elif field == "kTotalStrokes" and "strokes" not in entry:
                first_s = val.split()[0]
                if first_s.isdigit():
                    entry["strokes"] = int(first_s)
    return unihan


def load_makemeahanzi():
    mmh = {}
    with open(RAW_DIR / "makemeahanzi.txt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            ch = obj.get("character")
            if not ch or len(ch) != 1:
                continue
            rad = obj.get("radical", "")
            rad_norm = RADICAL_NORMALIZE.get(rad, rad)
            strokes = len(obj.get("matches", []) or [])
            mmh[ch] = {
                "rad": rad_norm or rad,
                "rawRad": rad,
                "strokes": strokes,
                "pinyin": obj.get("pinyin", []),
                "def": obj.get("definition", ""),
            }
    return mmh


def load_8105_weights():
    weights = {}
    std_8105 = set()
    if RIME_8105.exists():
        in_body = False
        with open(RIME_8105, encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if s == "...":
                    in_body = True
                    continue
                if not in_body or not s or s.startswith("#"):
                    continue
                parts = s.split("\t")
                ch = parts[0]
                if len(ch) == 1:
                    std_8105.add(ch)
                    w = int(parts[2]) if len(parts) >= 3 and parts[2].isdigit() else 100
                    weights[ch] = max(weights.get(ch, 0), w)
    return std_8105, weights


def infer_wuxing(ch: str, rad: str, override: str = None) -> str:
    if override in ("金", "木", "水", "火", "土"):
        return override
    if rad in RADICAL_WUXING:
        return RADICAL_WUXING[rad]
    return "土"


def build_chars_and_lookup(p_map, mmh, unihan, std_8105, weights):
    curated_map = {}
    for g in GROUPS:
        g_img = g.get("imagery", ["雅辞"])
        g_styles = g.get("styles", ["清雅"])
        g_eras = g.get("eras", ["上古", "汉魏", "唐宋", "明清", "架空"])
        g_clusters = g.get("clusters", [])
        for item in g["items"]:
            ch = item[0]
            gloss = item[1]
            if not ch or len(ch) != 1 or not gloss:
                continue
            clusters = item[2] if len(item) > 2 and item[2] is not None else g_clusters
            imagery = item[3] if len(item) > 3 and item[3] is not None else g_img
            gender = item[4] if len(item) > 4 and item[4] is not None else "通"
            rarity = item[5] if len(item) > 5 and item[5] is not None else 2
            wx_ov = item[6] if len(item) > 6 else None
            era_ov = item[7] if len(item) > 7 and item[7] is not None else g_eras

            if ch in curated_map:
                # Merge clusters & imagery if secondary entry adds meaningful tags
                existing = curated_map[ch]
                if len(gloss) > len(existing["gloss"]):
                    existing["gloss"] = gloss
                for cl in clusters:
                    if cl not in existing["cl"]:
                        existing["cl"].append(cl)
                for im in imagery:
                    if im not in existing["img"]:
                        existing["img"].append(im)
                continue

            curated_map[ch] = {
                "c": ch,
                "gloss": gloss,
                "cl": list(dict.fromkeys(clusters)),
                "img": list(dict.fromkeys(imagery)),
                "style": list(dict.fromkeys(g_styles)),
                "era": list(dict.fromkeys(era_ov)),
                "gen": gender,
                "rare": rarity,
                "wx_ov": wx_ov,
            }

    curated_list = []
    missing_info = []
    for ch, entry in curated_map.items():
        py_entries = p_map.get(ch)
        mm_entry = mmh.get(ch) or unihan.get(ch)
        if not py_entries or not mm_entry:
            missing_info.append((ch, bool(py_entries), bool(mm_entry)))
            continue

        # Prefer makemeahanzi primary pinyin ordering if present in pinyin.txt
        mm_py = mm_entry.get("pinyin", [])
        if mm_py:
            primary_cand = mm_py[0]
            # reorder py_entries so primary matches makemeahanzi if available
            matched = [x for x in py_entries if x[0] == primary_cand]
            others = [x for x in py_entries if x[0] != primary_cand]
            if matched:
                py_entries = matched + others

        p_list = [x[0] for x in py_entries[:3]]
        primary = py_entries[0]
        tone = primary[2]
        pz = "平" if tone in (1, 2) else "仄"
        rad = mm_entry["rad"]
        strokes = mm_entry["strokes"]
        wx = infer_wuxing(ch, rad, entry["wx_ov"])
        rs = ch in RU_SHENG_CHARS
        freq = weights.get(ch, 100)

        curated_list.append({
            "c": ch,
            "p": p_list,
            "b": primary[1],      # ascii pinyin base
            "t": tone,            # primary tone 1..5
            "pz": pz,             # 平 / 仄
            "rs": 1 if rs else 0, # 古入声提示
            "ini": primary[3],
            "fin": primary[4],
            "r": rad,
            "s": strokes,
            "wx": wx,
            "era": entry["era"],
            "gen": entry["gen"],
            "style": entry["style"],
            "img": entry["img"],
            "rare": entry["rare"],
            "cl": entry["cl"],
            "g": entry["gloss"],
            "w": freq,
        })

    if missing_info:
        print("WARNING missing pinyin/mmh for curated chars:", missing_info)

    # Sort curated list prioritizing classic naming imagery over mundane function/numeral words
    FUNCTION_OR_NUM = set("一二三四五六七八九十百千万大小上下中左右我亦之兮哉尔然如于有无机开动定生出长时年岁旧新去来")
    def sort_key(x):
        is_func = 1 if x["c"] in FUNCTION_OR_NUM else 0
        rich_img = 0 if any(im in x["img"] for im in ("金石", "天文", "山川", "草木", "德行", "礼乐", "气象")) else 1
        return (is_func, x["rare"], rich_img, -x["w"], x["s"])

    curated_list.sort(key=sort_key)

    # Build general lookup for all 8105 standard chars + curated chars (compact array per char)
    # Format: [primaryPinyin, tone, pingze, radical, strokes, wuxing, rs, ini, fin]
    lookup = {}
    all_chars = set(std_8105) | set(curated_map.keys())
    for ch in sorted(all_chars):
        if len(ch) != 1:
            continue
        py_entries = p_map.get(ch)
        mm_entry = mmh.get(ch) or unihan.get(ch)
        if not py_entries:
            continue
        mm_py = mm_entry.get("pinyin", []) if mm_entry else []
        if mm_py:
            matched = [x for x in py_entries if x[0] == mm_py[0]]
            others = [x for x in py_entries if x[0] != mm_py[0]]
            if matched:
                py_entries = matched + others
        primary = py_entries[0]
        tone = primary[2]
        pz = "平" if tone in (1, 2) else "仄"
        rad = mm_entry["rad"] if mm_entry else ""
        strokes = mm_entry["strokes"] if mm_entry else 0
        wx_ov = curated_map[ch]["wx_ov"] if ch in curated_map else None
        wx = infer_wuxing(ch, rad, wx_ov)
        rs = 1 if ch in RU_SHENG_CHARS else 0
        lookup[ch] = [primary[0], tone, pz, rad, strokes, wx, rs, primary[3], primary[4]]

    return curated_list, lookup


SURNAME_PINYIN_OVERRIDES = {
    "卜": "bǔ",
    "干": "gān",
    "沈": "shěn",
    "曾": "zēng",
    "任": "rén",
    "华": "huà",
    "单": "shàn",
    "解": "xiè",
    "区": "ōu",
    "仇": "qiú",
    "查": "zhā",
    "盖": "gě",
    "缪": "miào",
    "繁": "pó",
    "乐": "yuè",
    "燕": "yān",
    "柏": "bǎi",
    "纪": "jǐ",
    "员": "yùn",
    "种": "chóng",
    "折": "shé",
    "冼": "xiǎn",
    "乜": "niè",
    "秘": "bì",
    "过": "guō",
    "尉迟": "yùchí",
    "万俟": "mòqí",
    "澹台": "tántái",
    "单于": "chányú",
    "长孙": "zhǎngsūn",
    "令狐": "línghú",
    "皇甫": "huángfǔ",
    "宇文": "yǔwén",
}


def build_surnames(p_map):
    cc = opencc.OpenCC("t2s")
    with open(RAW_DIR / "baijiaxing.json", encoding="utf-8") as f:
        bjx = json.load(f)

    def get_pinyin_str(text):
        if text in SURNAME_PINYIN_OVERRIDES:
            return SURNAME_PINYIN_OVERRIDES[text]
        parts = []
        for ch in text:
            if ch in p_map:
                parts.append(p_map[ch][0][0])
            else:
                parts.append(ch)
        return "".join(parts)

    single_surnames = []
    seen_single = set()
    compound_map = {}

    for item in COMPOUND_SURNAMES_EXTRA:
        compound_map[item["name"]] = dict(item)

    for idx, orig in enumerate(bjx.get("origin", [])):
        raw_s = orig["surname"]
        raw_p = orig["place"]
        s = BAIJIAXING_FIXES.get(raw_s, cc.convert(raw_s))
        p = BAIJIAXING_FIXES.get(raw_p, cc.convert(raw_p))
        if s == "於":
            # Keep distinct rare surname 於 if separate from 于
            s = "于"
        if len(s) == 1:
            if s in seen_single:
                continue
            seen_single.add(s)
            single_surnames.append({
                "name": s,
                "pinyin": get_pinyin_str(s),
                "place": p,
                "rank": idx + 1,
                "era": "通用",
            })
        else:
            if s not in compound_map:
                compound_map[s] = {
                    "name": s,
                    "pinyin": get_pinyin_str(s),
                    "place": p,
                    "era": "通用",
                    "note": f"《百家姓》收录复姓，郡望{p}",
                }
            elif not compound_map[s].get("place"):
                compound_map[s]["place"] = p

    # Ensure key classical single surnames not in Baijiaxing origin (e.g. 涂/端/皇/风/姬/嬴/芈/姒/妫/偃/妘/姞) are also searchable
    return {
        "ancientXing": ANCIENT_XING,
        "ancientShi": ANCIENT_SHI,
        "shang": SHANG_COMPONENTS,
        "zhou": ZHOU_COMPONENTS,
        "singleSurnames": single_surnames,
        "compoundSurnames": list(compound_map.values()),
    }


def build_zi_relations():
    return {
        "antonymClusters": ANTONYM_CLUSTERS,
        "pairs": [
            {"ming": m, "zi": z, "type": t, "note": n}
            for (m, z, t, n) in CURATED_ZI_PAIRS
        ],
        "prefixes": ZI_PREFIXES,
        "suffixes": ZI_SUFFIXES,
    }


def split_clauses(text: str):
    """Split classical text into readable poetic/prose clauses (6..38 chars)."""
    text = re.sub(r"\s+", "", text)
    # Split on strong sentence punctuation first
    chunks = re.split(r"(?<=[。！？；])", text)
    out = []
    for ch in chunks:
        ch = ch.strip()
        if not ch:
            continue
        if 5 <= len(ch) <= 38:
            out.append(ch)
        elif len(ch) > 38:
            # Split further at comma/colon if too long
            sub = re.split(r"(?<=[，：])", ch)
            buf = ""
            for s in sub:
                if len(buf) + len(s) <= 34:
                    buf += s
                else:
                    if len(buf) >= 5:
                        out.append(buf)
                    buf = s
            if len(buf) >= 5:
                out.append(buf)
    return out


def build_classics():
    cc = opencc.OpenCC("t2s")

    def clean_s(text):
        s = cc.convert(text)
        # Fix common classical opencc quirks: 皇後->皇后? No, 后土/皇后 vs 之后: opencc handles phrases well.
        return s

    lines = []  # [book, title, text]
    seen_text = set()

    def add_line(book, title, text):
        text = text.strip()
        if len(text) < 5 or len(text) > 42:
            return
        if not re.search(r"[\u4e00-\u9fff]{4,}", text):
            return
        if text in seen_text:
            return
        seen_text.add(text)
        lines.append([book, title, text])

    # 1. 诗经 (already simplified)
    with open(RAW_DIR / "shijing.json", encoding="utf-8") as f:
        for item in json.load(f):
            title = f"{item.get('section', '')}·{item.get('title', '')}".strip("·")
            for p in item.get("content", []):
                for cl in split_clauses(p):
                    add_line("诗经", title, cl)

    # 2. 楚辞 (already simplified)
    with open(RAW_DIR / "chuci.json", encoding="utf-8") as f:
        for item in json.load(f):
            sec = item.get("section", "")
            tit = item.get("title", "")
            title = tit if sec == tit else f"{sec}·{tit}".strip("·")
            for p in item.get("content", []):
                for cl in split_clauses(p):
                    add_line("楚辞", title, cl)

    # 3. 论语
    with open(RAW_DIR / "lunyu.json", encoding="utf-8") as f:
        for item in json.load(f):
            title = clean_s(item.get("chapter", ""))
            for p in item.get("paragraphs", []):
                for cl in split_clauses(clean_s(p)):
                    add_line("论语", title, cl)

    # 4. 大学 & 中庸
    for fn, book in [("daxue.json", "大学"), ("zhongyong.json", "中庸")]:
        with open(RAW_DIR / fn, encoding="utf-8") as f:
            d = json.load(f)
            title = clean_s(d.get("chapter", book))
            for p in d.get("paragraphs", []):
                for cl in split_clauses(clean_s(p)):
                    add_line(book, title, cl)

    # 5. 千字文 (pair consecutive 4-char lines into 8-char couplets for context!)
    with open(RAW_DIR / "qianziwen.json", encoding="utf-8") as f:
        d = json.load(f)
        paras = [clean_s(x) for x in d.get("paragraphs", [])]
        for i in range(0, len(paras), 2):
            pair = "，".join(paras[i:i + 2]) + "。"
            add_line("千字文", "千字文", pair)

    # 6. 孟子 (curated high-signal philosophical quotes, skip overly mundane dialogue filler)
    with open(RAW_DIR / "mengzi.json", encoding="utf-8") as f:
        for item in json.load(f):
            title = clean_s(item.get("chapter", ""))
            for p in item.get("paragraphs", []):
                sp = clean_s(p)
                for cl in split_clauses(sp):
                    # Prioritize concise aphorisms <= 28 chars
                    if 6 <= len(cl) <= 28 and not cl.startswith(("曰：", "孟子曰：「王", "对曰：")):
                        add_line("孟子", title, cl)

    # 7. 唐诗三百首
    with open(RAW_DIR / "tangshisanbaishou.json", encoding="utf-8") as f:
        d = json.load(f)
        for grp in d.get("content", []):
            for poem in grp.get("content", []):
                author = clean_s(poem.get("author") or "")
                chp = clean_s(poem.get("chapter") or "")
                title = f"{author}《{chp}》" if author else chp
                for p in poem.get("paragraphs", []):
                    for cl in split_clauses(clean_s(p)):
                        add_line("唐诗", title, cl)

    return {"lines": lines}


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    p_map = load_pinyin()
    mmh = load_makemeahanzi()
    unihan = load_unihan_rs()
    std_8105, weights = load_8105_weights()

    curated, lookup = build_chars_and_lookup(p_map, mmh, unihan, std_8105, weights)
    surnames = build_surnames(p_map)
    zi_rel = build_zi_relations()
    classics = build_classics()

    outputs = {
        "chars.json": curated,
        "lookup.json": lookup,
        "surnames.json": surnames,
        "zi_relations.json": zi_rel,
        "classics.json": classics,
    }
    for name, payload in outputs.items():
        out_path = OUT_DIR / name
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        sz = out_path.stat().st_size / 1024
        print(f"Wrote {out_path.name}: {sz:.1f} KB")

    print(
        f"Stats -> curated chars: {len(curated)}, lookup chars: {len(lookup)}, "
        f"ancientXing: {len(surnames['ancientXing'])}, ancientShi: {len(surnames['ancientShi'])}, "
        f"singleSurnames: {len(surnames['singleSurnames'])}, compoundSurnames: {len(surnames['compoundSurnames'])}, "
        f"ziPairs: {len(zi_rel['pairs'])}, classicLines: {len(classics['lines'])}"
    )


if __name__ == "__main__":
    main()
