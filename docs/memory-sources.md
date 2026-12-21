# 拾光回忆墙地名与诗词资料

## 封面地名

封面以今名为主，偶尔使用常见别称和古称。上海的标题抽取权重为上海市 80%、申城 16%、沪上 4%。日期和省份封面的地点小字使用今名，地点相册继续按现有地理数据分组。

- 上海市使用申城、沪上。[上海市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E4%B8%8A%E6%B5%B7%E5%B8%82>)、[上海市地方志资料](https://www.shtong.gov.cn/difangzhi-front/book/detailNew?oneId=2&bookId=344775&parentNodeId=344806&nodeId=641940&type=-1)
- 北京市使用燕京。[北京市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E5%8C%97%E4%BA%AC%E5%B8%82>)
- 广州市使用羊城、花城。[广州市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E5%B9%BF%E5%B7%9E%E5%B8%82>)
- 杭州市使用钱塘、武林。[杭州市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E6%9D%AD%E5%B7%9E%E5%B8%82>)
- 南京市使用金陵。[南京市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E5%8D%97%E4%BA%AC%E5%B8%82>)
- 苏州市使用姑苏。[苏州市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E8%8B%8F%E5%B7%9E%E5%B8%82>)
- 无锡市使用梁溪。[无锡市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E6%97%A0%E9%94%A1%E5%B8%82>)
- 合肥市使用庐州。[合肥市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E5%90%88%E8%82%A5%E5%B8%82>)
- 安庆市使用宜城。[安庆市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E5%AE%89%E5%BA%86%E5%B8%82>)
- 西安市使用长安。[西安市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E8%A5%BF%E5%AE%89%E5%B8%82>)
- 成都市使用蓉城、锦官城。[成都市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E6%88%90%E9%83%BD%E5%B8%82>)
- 武汉市使用江城。[武汉市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E6%AD%A6%E6%B1%89%E5%B8%82>)
- 重庆市使用山城。[重庆市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E9%87%8D%E5%BA%86%E5%B8%82>)
- 厦门市使用鹭岛。[厦门市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E5%8E%A6%E9%97%A8%E5%B8%82>)
- 济南市使用泉城。[济南市的名称与沿革](<https://zh.wikipedia.org/zh-hans/%E6%B5%8E%E5%8D%97%E5%B8%82>)

## 离线诗词库

拾光 1.0.41 内置 15,663 首古诗词。扩编收录 11,729 首宋词与 3,909 首唐诗，加上原有的 25 首。扩编从 `chinese-poetry` 的固定版本整理，剔除标记残缺和重复的文本，保留每首的正文，统一为简体中文。有些词牌名相同，标题附开篇几字以便区分。城市、季节和天气标签用于匹配照片。古籍转录沿用上游的 MIT 许可。[上游宋词](https://github.com/chinese-poetry/chinese-poetry/tree/b8594f81a89752241442f2ce267d6f66f96704ee/%E5%AE%8B%E8%AF%8D) · [上游全唐诗](https://github.com/chinese-poetry/chinese-poetry/tree/b8594f81a89752241442f2ce267d6f66f96704ee/%E5%85%A8%E5%94%90%E8%AF%97) · [转录许可](../android/assets/memory-poetry.LICENSE.txt)

抽查了苏轼《水调歌头·明月几时有》、柳永《雨霖铃·寒蝉凄切》、姜夔《扬州慢·淮左名都》等作品。苏轼《水调歌头》和姜夔《扬州慢》收录小序。[苏轼原文](https://www.guwendao.net/shiwenv_632c5beb84eb.aspx) · [柳永原文](https://www.guwendao.net/shiwenv_4d795944b856.aspx) · [姜夔原文](https://www.guwendao.net/shiwenv_a8062138a414.aspx)

要重新整理词库，可在安装 `opencc-python-reimplemented==0.1.7` 后运行 `python scripts/prepare-memory-poetry.py <上游版本目录>`。内置衬线字体由思源宋体简体版裁剪，仅覆盖诗词及相关文字。[字体许可](../android/assets/festival-serif.LICENSE.txt)

## 原有选篇校对

正文逐首与公开古籍转录核对，统一使用常见简体字和现代标点。保留「绿蚁」「空蒙」「空余」的通行字形。《定风波》补录小序。《寻隐者不遇》采用通行的贾岛署名，《全唐诗》另收孙革《访羊尊师》。

- 孟浩然《春晓》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E6%98%A5%E6%9B%89_%28%E5%AD%9F%E6%B5%A9%E7%84%B6%29>)
- 杜甫《绝句二首·其一》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E7%B5%95%E5%8F%A5%EF%BC%88%E9%81%B2%E6%97%A5%E6%B1%9F%E5%B1%B1%E9%BA%97%EF%BC%89>)
- 杜甫《春夜喜雨》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E6%98%A5%E5%A4%9C%E5%96%9C%E9%9B%A8>)
- 杜牧《江南春》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E6%B1%9F%E5%8D%97%E6%98%A5>)
- 杨万里《小池》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%B0%8F%E6%B1%A0>)
- 孟浩然《夏日南亭怀辛大》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%A4%8F%E6%97%A5%E5%8D%97%E4%BA%AD%E6%87%B7%E8%BE%9B%E5%A4%A7>)
- 李清照《如梦令·常记溪亭日暮》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%A6%82%E5%A4%A2%E4%BB%A4_%28%E6%9D%8E%E6%B8%85%E7%85%A7%29/%E5%A6%82%E5%A4%A2%E4%BB%A4_%28%E5%B8%B8%E8%A8%98%E6%BA%AA%E4%BA%AD%E6%97%A5%E6%9A%AE%29>)
- 赵师秀《约客》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E7%B4%84%E5%AE%A2>)
- 王维《山居秋暝》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%B1%B1%E5%B1%85%E7%A7%8B%E6%9A%9D>)
- 刘禹锡《秋词·其一》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E7%A7%8B%E8%A9%9E_%28%E5%8A%89%E7%A6%B9%E9%8C%AB%29>)
- 杜牧《山行》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%B1%B1%E8%A1%8C_%28%E6%9D%9C%E7%89%A7%29>)
- 李商隐《夜雨寄北》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%A4%9C%E9%9B%A8%E5%AF%84%E5%8C%97>)
- 苏轼《定风波·莫听穿林打叶声》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%AE%9A%E9%A2%A8%E6%B3%A2_%28%E8%8E%AB%E8%81%BD%E7%A9%BF%E6%9E%97%E6%89%93%E8%91%89%E8%81%B2%29>)
- 柳宗元《江雪》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E6%B1%9F%E9%9B%AA>)
- 王安石《梅花》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E6%A2%85%E8%8A%B1_%28%E7%8E%8B%E5%AE%89%E7%9F%B3%29>)
- 白居易《问刘十九》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%95%8F%E5%8A%89%E5%8D%81%E4%B9%9D>)
- 王维《鹿柴》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E9%B9%BF%E6%9F%B4_%28%E7%8E%8B%E7%B6%AD%29>)
- 贾岛《寻隐者不遇》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E5%B0%8B%E9%9A%B1%E8%80%85%E4%B8%8D%E9%81%87>)
- 苏轼《饮湖上初晴后雨二首·其二》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E9%A3%B2%E6%B9%96%E4%B8%8A%E5%88%9D%E6%99%B4%E5%BE%8C%E9%9B%A8>)
- 白居易《钱塘湖春行》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E9%8C%A2%E5%A1%98%E6%B9%96%E6%98%A5%E8%A1%8C>)
- 杨万里《晓出净慈寺送林子方二首·其二》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E6%9B%89%E5%87%BA%E6%B7%A8%E6%85%88%E5%AF%BA%E9%80%81%E6%9E%97%E5%AD%90%E6%96%B9>)
- 张继《枫桥夜泊》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E6%A5%93%E6%A9%8B%E5%A4%9C%E6%B3%8A>)
- 刘禹锡《乌衣巷》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E7%83%8F%E8%A1%A3%E5%B7%B7>)
- 李白《登金陵凤凰台》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E7%99%BB%E9%87%91%E9%99%B5%E9%B3%B3%E5%87%B0%E8%87%BA>)
- 崔颢《黄鹤楼》。[维基文库原文](<https://zh.wikisource.org/zh-hans/%E9%BB%83%E9%B6%B4%E6%A8%93_%28%E5%B4%94%E9%A1%A5%29>)
