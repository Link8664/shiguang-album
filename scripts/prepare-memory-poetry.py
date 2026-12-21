"""Build the offline verse catalog from a local chinese-poetry snapshot."""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re

from opencc import OpenCC


ROOT = Path(__file__).resolve().parents[1]
HAN = r"\u3400-\u4dbf\u4e00-\u9fff\U00020000-\U000323af"
VERSE = re.compile(rf"[{HAN}，。！？、；：…《》「」『』“”‘’]+")
CLAUSE = re.compile(r"[，。？！；：]")
SEASONS = {
    "春": "春风|春雨|春日|春色|春山|春水|清明|暮春|新燕|早莺|梅梢",
    "夏": "夏日|夏夜|夏雨|初夏|盛夏|长夏|盛暑|梅雨|黄梅时|荷风|荷花|藕花|莲叶|晚蝉",
    "秋": "秋风|秋雨|秋水|秋月|秋声|秋色|秋日|中秋|重阳|金风|寒蝉|红叶|枫叶|雁南",
    "冬": "冬日|冬夜|冬至|寒冬|初冬|岁暮|腊月|飞雪|朔雪|残雪|霜雪|雪霁|雪中|寒梅|冰霜",
}
WEATHER = {
    "rain": "春雨|夏雨|秋雨|细雨|微雨|夜雨|梅雨|霏雨|烟雨|小雨|雨霁|听雨|带雨|雨打",
    "storm": "骤雨|急雨|风雷|雷雨|惊雷|暴雨",
    "snow": "飞雪|朔雪|残雪|风雪|夜雪|春雪|雪中|冰雪|瑞雪|积雪|雪霁|暮雪|白雪",
    "sun": "初晴|新晴|晴空|晴日|晴光|晴色|晴明|晴烟",
    "fog": "烟岚|山雾|薄雾|晓雾|浓雾|云雾|雾霭|晨雾",
    "cloud": "密云|阴云|阴霾|云满天|云低垂|天阴",
}
CITIES = {
    "杭州": "钱塘|净慈|苏堤|断桥残雪|孤山寺|灵隐寺|钱江潮",
    "南京": "金陵|秦淮|石头城|乌衣巷|建康|莫愁湖",
    "苏州": "姑苏|寒山寺|虎丘|阊门|吴门|阖闾城",
    "扬州": "扬州|广陵|维扬|邗沟",
    "绍兴": "会稽|山阴道|兰亭|镜湖|鉴湖",
    "西安": "长安城|灞桥|渭城|终南|华清宫|骊山",
    "成都": "锦官城|锦里|成都|杜甫草堂|浣花溪|蜀都",
    "武汉": "黄鹤楼|汉阳树|鹦鹉洲|汉阳渡",
    "岳阳": "岳阳|洞庭|巴陵|君山",
    "洛阳": "洛阳|洛城|龙门山|洛水",
    "济南": "齐州|济南|历下|大明湖|趵突泉",
    "开封": "汴京|汴梁|东京梦华|夷门",
    "镇江": "润州|北固|京口|金山寺",
    "无锡": "梁溪|惠山|鼋头渚",
    "长沙": "长沙|潭州|岳麓|橘子洲",
    "九江": "浔阳|庐山|白鹿洞|香炉峰",
}
PREFACES = {
    ("苏轼", "明月几时有"): "丙辰中秋，欢饮达旦，大醉，作此篇，兼怀子由。",
    ("姜夔", "淮左名都"): "淳熙丙申至日，予过维扬。夜雪初霁，荠麦弥望。入其城，则四顾萧条，寒水自碧，暮色渐起，戍角悲吟。予怀怆然，感慨今昔，因自度此曲。千岩老人以为有《黍离》之悲也。",
}
IMAGERY = re.compile("|".join([
    *SEASONS.values(), *WEATHER.values(), *CITIES.values(),
    "山水|山色|山川|山光|江南|湖上|湖光|江湖|江流|流水|清溪|溪桥|溪山|溪云|烟波|夕阳|落日",
    "明月|晓月|残月|月色|月影|月明|灯火|晓风|东风|西风|北风|南风|归舟|扁舟|江船|渔舟",
    "孤舟|客船|兰舟|长亭|南浦|古道|故园|故人|故乡|乡关|行路|客路|远游|旧游|归路|归去",
    "天涯|望远|登临|故国|归家|离别|送别|草色|芳草|垂柳|杨柳|落花|飞花|桃花|梅花|桂花",
    "梨花|梅枝|梧桐|落叶|木叶|渔歌|绿阴|夕照|黄昏|日暮|清晨|晓山|晓烟|晨钟|寺钟|玉露",
]))
# The anthology also contains a few works from periods adjacent to the Song.
OTHER_ERAS = set("李煜 李璟 冯延巳 韦庄 温庭筠 和凝 李珣 欧阳炯 孙光宪 毛文锡 顾夐 鹿虔扆 元好问".split())
SCOPE_NOTES = re.compile("^郊庙歌辞|^宗庙|^郊祀|^乐章|^祭祀|^郊庙|^句$|^逸句|^断句|^残句|^佚句")


def identity(text):
    return re.sub(rf"[^{HAN}]", "", text).translate(str.maketrans("沈著嬾", "沉着懒"))


def tags(text, patterns):
    return [value for value, pattern in patterns.items() if re.search(pattern, text)]


def load_works(snapshot, folder, pattern):
    files = sorted((snapshot / folder).glob(pattern))
    if len(files) < 2:
        raise ValueError(f"Missing anthology volumes in {snapshot / folder}")
    for file in files:
        yield from json.loads(file.read_text(encoding="utf-8"))


def curate(rows, form, convert, taken):
    seen_openings = set()
    for row in rows:
        author = convert(row["author"]).strip()
        title = convert(row["rhythmic" if form == "ci" else "title"]).strip()
        lines = [convert(re.sub(r"\s+", "", line)) for line in row["paragraphs"] if line.strip()]
        if not author or author in OTHER_ERAS or not title or SCOPE_NOTES.search(title):
            continue
        if len(lines) < 2 or not all(VERSE.fullmatch(line) for line in lines):
            continue
        if lines[-1][-1] not in "。！？":
            continue
        body = "".join(lines)
        key = identity(body)
        if not 18 <= len(key) <= 260 or key in taken or not IMAGERY.search(title + body):
            continue
        if form != "ci":
            meter = [len(identity(clause)) for clause in CLAUSE.split(body) if clause]
            if len(meter) < 4 or len(meter) % 2 or meter[0] not in (5, 7) or len(set(meter)) != 1:
                continue
        opening = (author, key[:14], key[-10:])
        if opening in seen_openings:
            continue
        seen_openings.add(opening)
        taken.add(key)

        era = "宋" if form == "ci" else "唐"
        poem_id = hashlib.sha256((era + author + key).encode()).hexdigest()[:20]
        if form == "ci":
            title = re.sub(r"\s*[・·]\s*", " · ", title)
            title += " · " + CLAUSE.split(lines[0])[0].split("、")[0][:12]
        poem = dict(id=poem_id, title=title, author=author, era=era, lines=lines)
        if form == "ci":
            poem["form"] = form
            opening_words = identity(CLAUSE.split(lines[0])[0])
            preface = PREFACES.get((author, opening_words))
            if preface:
                poem["preface"] = preface
        season = "".join(tags(title + body, SEASONS))
        weather = tags(title + body, WEATHER)
        cities = tags(title + body, CITIES)
        if "storm" in weather and "rain" not in weather:
            weather.append("rain")
        if season:
            poem["seasons"] = season
        if weather:
            poem["weather"] = weather
        if cities:
            poem["cities"] = cities
        yield poem


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path, help="The pinned chinese-poetry repository export")
    args = parser.parse_args()
    convert = OpenCC("t2s").convert
    original = (ROOT / "android/web/memoryPoetry.ts").read_text(encoding="utf-8")
    taken = {identity(lines) for lines in re.findall(r"lines: \[([^\n]+)\]", original)}
    lyrics = list(curate(load_works(args.snapshot, "宋词", "ci.song.*.json"), "ci", convert, taken))
    verse = list(curate(load_works(args.snapshot, "全唐诗", "poet.tang.*.json"), "poem", convert, taken))
    # Sample Tang works across the anthology so the expanded catalog centers on Song lyrics.
    tang_count = len(lyrics) // 3
    verse = sorted(verse, key=lambda poem: poem["id"])[:tang_count]
    works = lyrics + verse
    path = ROOT / "android/assets/memory-poetry.json"
    with path.open("w", encoding="utf-8") as out:
        out.write("[\n")
        for index, work in enumerate(works):
            comma = "," if index + 1 < len(works) else ""
            out.write(json.dumps(work, ensure_ascii=False, separators=(",", ":")) + comma + "\n")
        out.write("]\n")
    print(Counter(work["era"] for work in works), f"{len({w['author'] for w in works})} authors", path)


if __name__ == "__main__":
    main()
