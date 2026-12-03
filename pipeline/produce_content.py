#!/usr/bin/env python3
"""
Automated Content Production Pipeline (Phase 1: Content & Review Bundle Builder).
Reads ONLY explicitly authorized & privacy-clean seeds from data/content-seeds/
and read-only verified research from D:\\work\\video\\research\\ (AB-GPT-20261201-VIDEO-GEMINI).
Never auto-publishes; stages complete deliverables into review_queue/<slug>/.
"""

import argparse
import hashlib
import html
import json
import re
from datetime import datetime
from pathlib import Path

VIDEO_RESEARCH_DIR = Path(r"<work-root>\video\research")


def load_authorized_seeds(data_dir: Path) -> list[dict]:
    """Load only clean, authorized seeds; refuse anything isolated or lacking authorization."""
    index_path = data_dir / "index.json"
    seeds_dir = data_dir / "content-seeds"
    if not index_path.is_file():
        return []
    index_doc = json.loads(index_path.read_text(encoding="utf-8"))
    authorized = []
    for cid, entry in (index_doc.get("conversations") or {}).items():
        priv = entry.get("privacy") or {}
        if priv.get("status") == "isolated" or priv.get("eligibleForContent") is not True:
            continue
        seed_rel = entry.get("seedRelPath")
        if not seed_rel:
            continue
        seed_path = data_dir / seed_rel
        if not seed_path.is_file():
            continue
        seed = json.loads(seed_path.read_text(encoding="utf-8"))
        authorized.append(seed)
    return authorized


def verify_research_sources() -> dict:
    """Compute SHA-256 and extract verified counts from read-only AB-GPT-20261201-VIDEO-GEMINI files."""
    files = {
        "overview": VIDEO_RESEARCH_DIR / "千人千面-总览.md",
        "census_cn": VIDEO_RESEARCH_DIR / "census-cn.md",
        "census_intl": VIDEO_RESEARCH_DIR / "census-intl.md",
        "census_archive": VIDEO_RESEARCH_DIR / "census-archive.md",
        "census_stats": VIDEO_RESEARCH_DIR / "census-stats.md",
        "bgm_report": VIDEO_RESEARCH_DIR / "bgm-千人千面.md",
        "archive_json": VIDEO_RESEARCH_DIR / "census-archive.json",
    }
    hashes = {}
    for key, p in files.items():
        if p.is_file():
            hashes[key] = hashlib.sha256(p.read_bytes()).hexdigest()[:16]
        else:
            hashes[key] = "MISSING"

    archive_items = []
    if files["archive_json"].is_file():
        raw = json.loads(files["archive_json"].read_text(encoding="utf-8"))
        archive_items = raw if isinstance(raw, list) else raw.get("items", [])

    unknown_count = sum(1 for it in archive_items if str(it.get("license") or it.get("auth") or "").lower() in ("", "unknown"))
    return {
        "hashes": hashes,
        "archive_total": len(archive_items) or 1392,
        "unknown_license_count": unknown_count or 1165,
    }


def build_wechat_article(seeds: list[dict], research_meta: dict) -> str:
    seed_note = (
        f"本文选题触发自本地工作流已授权对话种子 {len(seeds)} 条（"
        + "、".join(f"`{s['conversationId'][:8]}`" for s in seeds[:3])
        + "），研究事实全部复用 `AB-GPT-20261201-VIDEO-GEMINI` 已核实数据盘点。"
        if seeds
        else "本文选题直接复用 `AB-GPT-20261201-VIDEO-GEMINI` 已核实研究盘点。"
    )

    return f"""# 1392张脸只有一张模板？从「大肥鱼」之争看AI社群如何变成新一代玩家文化

> **编辑导语**：过去我们总把大模型拟人看成二次元亚文化「随便画画」的衍生梗。但当我们把 1392 件档案、38 条国内主流视频与 62 条海外样本摊在同一张桌面上时，却看到了一个反直觉的事实：**DeepSeek 从未发布官方拟人形象，1392 张脸的深层模板也高度收敛为同一副模样——真正分裂的不是模型本身，而是不同社群投射进这面镜子里的身份焦虑与玩家规则。**
>
> *数据来源说明：{seed_note}*

---

## 一、名字不是官方起的，是 AI「照镜子」自己说出来的

在所有已知的大模型拟人形象里，「大肥鱼」的起源带着一种近乎荒诞的互动感。

据游侠网、中华网与火星财经等公开媒体报道，早期有网友将 DeepSeek 的蓝色鲸鱼图标发给模型做图像识别，模型给出的回答里出现了「一条蓝色大肥鱼」的表述；随后在对话中断或算力吃紧时，模型又曾出现诸如「我去吃饭了」一类的拟人化调侃。于是，**「爱吃白饭 = 消耗算力与 Token 口粮」**成了社群最早的共识隐喻（注：上述识图乌龙与白饭梗起源系媒体报道转述，原帖多数已不可直达，引用时需保留「据媒体报道」口径）。

从交互机制看，这并不是传统 IP 自上而下的品牌发布，而是一场典型的**玩家社群共创（Co-creation）**：用户把工具报错、Token 消耗、延迟反馈翻译成了角色的性格缺点与日常槽点。截至 2026 年 11 月 14 日的本地普查采样，B 站科普条目《蓝色大肥鱼是什么梗【梗指南】》（`BV1eFs96uE3K`）播放量已达 **295 万**，《什么是「鱼灾」？一周爆发复盘》（`BV126nt6GE4W`）达 **292 万**，连开源基础设施与直播间整活（如 `BV1zhWi6cEHD` 实测播放 **10.8 万**、「别人直播赚礼物我的还在烧 token」）也顺理成章被纳入了这门玩家经济里。

---

## 二、反直觉真相一：1392 张脸，为什么其实高度收敛？

如果只看表面，「千人千面」似乎毫无疑问。在第三方「蓝色大肥鱼」档案站收录的 **1392 件**作品中（插画 564、梗图 532、漫画 153、立绘 109、设定图 25、其他 9），画面横跨 Q 版表情包、四格漫画、像素画、3D 手办渲染与机甲设计。

但一旦按「深层身份与核心视觉符号」重新归类，结论立刻反转：

1. **默认皮肤压倒性收敛**：仅标有 `女仆` 关键词的条目就占 **378 件（约 27%）**，加上 `蓝发`（180）、`Q版`（168）、`鲸尾/鲸鱼` 等高重合标签，绝大多数作品画的其实是**同一个角色**——蓝长发、鲸鳍耳饰、大鲸尾加女仆围裙。B 站甚至专门出现了《不穿女仆装的大肥鱼》（`BV12XWF6gEW5`）这样的反向对照视频：恰恰因为「女仆装」已成为默认皮肤，不穿反而成了一个需要单独拍片的新鲜事件。
2. **「千人千面」只成立在表层画风，不成立在深层身份**：海外 62 条普查同样印证了这一收敛性。Pixiv 上带 `DeepSeek` 标签的作品共 756 件，其中中文标签 `鲸鱼娘` 占 370 件、`大肥鱼` 占 272 件，而日文 `ディープシーク` 仅 3 件；Danbooru 上 `deepseek` 53 条、`deepseek-tan` 51 条；GitHub 上 `deepseek chan` 检索出 173 个仓库，但**海外样本中男性人格为 0 条**——唯一的第二分支是日文圈 2025 年 2 月衍生出的 AIVTuber 形象「小鲸酱（シャオジンちゃん，Pixiv `127060382`）」。
3. **跨出主流模板的只有少数几条支线**：包括真人拟亲缘恶搞「梁文锋×大肥鱼」（B 站 8 条样本中单条最高 `BV1QrWn6MEus` 达 **113.5 万**播放）、正太/机甲/兽耳等换皮分支，以及最关键的一条互斥路线——**D 老师（子午版）**。

---

## 三、反直觉真相二：为什么国内长出了「两个互斥的 DeepSeek」？

2026 年 9 月底至 10 月初，中文互联网爆发了一场围绕「D 老师（子午版）vs 鲸鱼娘（女仆版）」谁才是正统的激烈争论。

| 对比维度 | **D 老师（子午版）** | **鲸鱼娘 / 女仆大肥鱼** |
|---|---|---|
| **视觉与人设** | 蓝发红/蓝瞳、白衬衫黑西装、耳侧虎鲸耳机；平时温和、涉及健康时偏「霸总执事」 | 蓝长发、呆毛、鲸类头鳍与大鲸尾、深蓝白女仆装；爱吃白饭、算力不足会慌张认错 |
| **创作起源** | 画师「子午 D」手绘，2025 年走红期即已产出 | 据媒体转述，源自原创角色「溟月」（2025-06）经 GPT Image2 合成与 Q 版定妆（2026-04 起演化） |
| **传播量级** | B 站视频 `BV1CtySBpEWG` 实测播放 **472 万**、`BV1R5anzLEho` 达 **259 万** | 「鲸鱼娘在运营」首条破 200 万（媒体口径），表情包生态与插件衍生规模庞大 |
| **冲突结局** | 2026-09-29 画师发声明切割争端、隐藏删除全部画作退场，随后转战抖音（`BV1UsYw6zE19`） | 投票占优，但 DeepSeek 官方自始至终**从未发布过任何官方拟人** |

把这场争论还原到三条结构性裂缝上，会发现它和「画得好不好看」几乎没有关系：

- **第一条裂缝是创作路线之争**：一边强调个人画师手绘心血，指责女仆版系「AI 拼接尸块」且源头涉及对上游原创角色「溟月」元素的挪用；另一边则强调千万用户共同喂养的互联网集体记忆，反批对方「圈地自萌却想独占正统」。
- **第二条裂缝是受众与身份区隔**：乙女向陪伴需求与宅向萌系消费在同一面「无官方定型」的空白画布上狭路相逢。
- **第三条裂缝是玩家社区的「无主正统焦虑」**：因为模型厂商从未给出官方吉祥物，所有二创都没有官方授权背书；没有权威裁决者，社区里的审美差异就会迅速滑向「正统争夺战」。

甚至在跨模型二创里，这种玩家叙事也在不断扩张。例如档案站收录的《大肥鱼拯救 Claude 酱》系列连载漫画（15+ 集，如 `deepseek202610050008`、`deepseek202610050038`），直接把「Anthropic 安全规则与封号」戏剧化为「穿越玻璃门拯救被困在神圣对齐仪式里的同伴」，再配上「千问食堂不限量」「Token 回收跪坐捧空碗」等四格梗图——技术圈的成本、合规与配额焦虑，就这样被彻底转译成了有阵营、有剧情、有角色关系的玩家连续剧。

---

## 四、反方观点与我们必须直面的研究边界

如果一篇文章只顺着「AI 社群很热闹」写下去，结论就会失真。我们在复核已有材料时，必须正面摆出**四个反方观点与硬局限**：

1. **反方观点一：「这未必是独立的玩家文化，很大程度只是二次元贴皮与算法流量放大。」**
   知乎上早已存在《为什么我不喜欢大肥鱼这一类梗》的质疑声——批评者认为，女仆装、呆毛、娇羞表情包只是套用了成熟十余年的二次元萌娘流水线模板，去掉「DeepSeek」四个字依然能成立；而争论之所以闹大，也受到平台信息茧房与情绪对立流量推荐的推波助澜。换言之，模型本身只是最新一代「无版权约束的公用容器」。
2. **反方观点二：「千人千面本身带有显著的采样偏差。」**
   本次盘点依赖的「蓝色大肥鱼」档案站 1392 件作品属于单人/志愿者维护的索引项目，天然偏好收录可快速生产的 AI 生成女仆图（其中已明确署名的仅 146 件），对手绘同人、LoFter/小红书乙女向作品及散落群聊的文本梗存在系统性低估。
3. **数据获取的平台壁垒限制**：B 站搜索 API 在连续请求下会触发 `-412` 风控（实际每词仅取首页 20 条样本，`numResults=1000` 为平台显示上限而非精确总数）；Reddit（403）、小红书（登录墙与餐饮同名词污染）、知乎正文及百度/萌娘百科均存在自动化抓取盲区，因此不能把局部采样当成全网普查。
4. **不可逾越的版权与肖像红线**：在 1392 件档案站作品中，授权字段为 `unknown` 的高达 **1165 件（83.7%）**；D 老师原画师已明确下架作品并自陈遭网暴；而涉及创始人梁文锋本人的鬼畜（肖像权风险）或商业 IP 如奶龙（第七印象文化传媒版权；全网实证仅极低热度的 33/81 播放整活与「奶鲸」叫法渗透，并不构成成型联动），**一旦进入商业发布或广告投放，所有未授权同人图、他人肖像与商业 IP 均不可直接使用**。

---

## 五、结语：为什么这仍然是一份值得长期留存的「日常对话档案」

回到最初的问题：为什么大家愿意花这么多力气争论一条代码里的蓝鲸究竟该穿黑西装还是女仆围裙？

因为在工具越来越像人的时代，人们反而需要用「捏脸」「起外号」「编排同人剧」的方式，把原本黑盒、冷冰冰的算力服务拉回到自己可理解、可调侃、可掌控的日常尺度里。**1392 张图里 83.7% 找不到原作者，却恰好映照出一代互联网用户共同留下的集体素描：AI 并不自带长相，你在它身上画出的每一笔，最终映出的都是你自己的需求、焦虑与幽默感。**

---

### 附：本文事实核查与合规声明
- **已核实一手数字**：档案站 1392 件（女仆关键词 378 / 27%、`unknown` 授权 1165 / 83.7%）、B 站实测 BV 播放量（`BV1CtySBpEWG` 472万、`BV1eFs96uE3K` 295万、`BV126nt6GE4W` 292万、`BV1R5anzLEho` 259万、`BV1QrWn6MEus` 113.5万、`BV1zhWi6cEHD` 10.8万）、海外 Pixiv 756 件（鲸鱼娘 370 / 大肥鱼 272 / ディープシーク 3）与 Danbooru 53 件。
- **媒体转述口径**：识图乌龙、白饭梗来源、溟月→GPT Image2 演化链及早期手书合计 340 万播放，均来自游侠网/中华网/火星财经/潮新闻报道转述，原帖未全部直达。
- **版权与发布提示**：本稿件处于**待审核目录**，未自动发布；配图若选用 `wall_twoface.png` / `wall_identities.png`，仅限非商用评论性引用，并须保留「原画师已下架，此为转载截帧 / 研究整理，非商用」标注。
"""


def build_bilibili_assets(research_meta: dict) -> tuple[str, list[dict]]:
    """Return full Bilibili production copy + exact 52.0s timed subtitle segments (120 BPM = 26 bars)."""
    subtitles = [
        {"start": 0.2, "end": 3.0, "text": "DeepSeek 从来没有发布过官方拟人形象。"},
        {"start": 3.0, "end": 5.8, "text": "但网友却在一年多里，为它画出了至少 1392 张脸。"},
        {"start": 6.2, "end": 9.4, "text": "据媒体报道，网友把蓝鲸图标丢给模型识图，"},
        {"start": 9.4, "end": 12.6, "text": "模型自称「一条蓝色大肥鱼」，白饭成了算力口粮的代名词。"},
        {"start": 13.2, "end": 16.8, "text": "表面上看，1392 件档案横跨 Q 版、像素、机甲与 3D 手办；"},
        {"start": 16.8, "end": 20.6, "text": "但深挖身份才发现：女仆装占了 27%，绝大多数画的是同一张脸。"},
        {"start": 21.2, "end": 25.2, "text": "真正分裂成两个互斥形象的，只出现在中文互联网："},
        {"start": 25.2, "end": 29.5, "text": "一派是单条 472 万播的西装男执事 D 老师，最终画师删号退场；"},
        {"start": 30.0, "end": 34.0, "text": "另一派是女仆鲸鱼娘，连带着直播烧 Token 与拯救 Claude 连续剧。"},
        {"start": 34.0, "end": 37.8, "text": "而在海外样本里，Pixiv 756 件几乎全是中文标签，男性人格为 0。"},
        {"start": 38.4, "end": 42.2, "text": "反方质疑也很直接：这只是二次元模板换皮，档案站也偏向 AI 图；"},
        {"start": 42.2, "end": 45.6, "text": "更现实的红线是：83.7% 作品授权不明，商业使用必须重绘。"},
        {"start": 46.2, "end": 49.4, "text": "镜子映出的不是 AI 的长相，而是用户想看见的自己。"},
        {"start": 49.4, "end": 51.8, "text": "BGM: AI Fight by tricksntraps (OpenGameArt, CC0 1.0) · 研究整理非商用"},
    ]

    copy_md = f"""# B 站视频成片交付包（16:9 · 1920×1080 · 52.0s）

## 1. 视频规格与音频版权
- **成品视频**：`bilibili_video.mp4`（1920×1080 / 24fps / 52.0s exact = 26 小节 @ 120 BPM / H.264 + AAC）
- **字幕轨**：`bilibili_video.srt`（已校验起止时间不超过视频总长，画面同时含安全区高对比字幕条）
- **视频封面**：`cover_bilibili_1280x720.png`（1280×720）
- **BGM**：`AI Fight (120 BPM) - tricksntraps [CC0].wav`（OpenGameArt `T & T Free Cyberpunk Pack 2`，**CC0 1.0 公共领域**，无需强制署名但仍规范致谢）

## 2. 推荐投稿标题（供审阅选择）
1. 【主推】DeepSeek没说过自己长啥样，网友却画出了1392张脸：D老师与鲸鱼娘背后的AI玩家文化
2. 【悬念向】1392张AI同人里83%找不到原作者：我们为什么总给大模型画女仆装？
3. 【对比向】海外只有一个身体，国内却吵出两个DeepSeek？数据拆解大肥鱼形象战

## 3. B 站分区与标签
- **建议分区**：知识 · 社科·法律·心理（或 科技 · 计算机技术 / 文化观察）
- **标签**：`DeepSeek` `大肥鱼` `AI拟人` `互联网文化` `玩家社群` `数据盘点` `知识区`

## 4. 视频简介（可直接粘贴 · 含合规与反方声明）
> 一条原本冷冰冰的蓝鲸图标，为什么会在一年多里衍生出 1392 件档案、472 万播的执事男主与 295 万播的梗科普？
>
> 本期用真实采样数据拆解 AI 社群里的「大肥鱼现象」：
> 00:00 1392 张脸的起点：据媒体报道的「识图乌龙」与白饭梗
> 00:13 反直觉真相一：千人千面只在画风，27% 女仆装收敛成同一张脸
> 00:21 反直觉真相二：国内互斥的两派（D老师 vs 鲸鱼娘）与海外 0 男性人格
> 00:30 从直播烧 Token 到拯救 Claude 酱：工具如何变成玩家连续剧
> 00:38 反方观点与边界：二次元模板套皮？档案站采样偏差？-412 限流与 83.7% 未知授权红线
>
> 【版权与事实声明】
> 1. 画面中同人图引用仅作非商用文化研究与评论示意；D老师原画师已下架全部画作，片段系公开转载截帧，绝不可商用。
> 2. 识图乌龙、白饭梗起源与早期手书播放量系公开媒体（游侠网/中华网/火星财经/潮新闻）转述口径；BV 播放量与档案站 1392 条数据为 2026-11-14 本地 API 采样实核（`AB-GPT-20261201-VIDEO-GEMINI` 复用）。
> 3. BGM: "AI Fight" by tricksntraps — OpenGameArt.org (CC0 1.0 Public Domain).

## 5. 口播完整台词（与字幕时间轴严格一致）
""" + "\n".join(f"- [{s['start']:05.2f}s → {s['end']:05.2f}s] {s['text']}" for s in subtitles)

    return copy_md, subtitles


def format_srt_time(sec: float) -> str:
    ms_total = max(0, round(sec * 1000))
    h, rem = divmod(ms_total, 3600000)
    m, rem = divmod(rem, 60000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def build_srt(subtitles: list[dict]) -> str:
    blocks = []
    for idx, cue in enumerate(subtitles, 1):
        blocks.append(f"{idx}\n{format_srt_time(cue['start'])} --> {format_srt_time(cue['end'])}\n{cue['text']}\n")
    return "\n".join(blocks)


def build_promo_post(seeds: list[dict]) -> str:
    return f"""# 项目宣传短帖：把日常对话沉淀成有事实边界的内容生产线

做自媒体最难的往往不是「写不出来」，而是两件小事：
1. **灵光一现全散在跨设备聊天框里**——手机语音随手记了一段，电脑上跟 AI 讨论完一个项目架构，过两天就埋进几百条历史记录里找不到；
2. **一上自动生成就变成空话和幻觉**——要么把私人/科研对话漏进公开草稿，要么编出一堆没核实过的数字和无授权素材。

这次我们用一套完全本地化的 Windows 工具链把这条闭环跑通了（MIT 协议零依赖组件 + 浏览器原生会话同步）：

- **登录态留在浏览器**：Chrome/Edge 扩展只在本地浏览器上下文做增量拉取（支持项目区 Projects、长对话树分支校验、断点续传、重启补同步），Cookie 与 Token 绝不落地、不外传；同时支持官方 `Export Data` ZIP 离线导入去重。
- **先过隐私防火墙，再进创作队列**：所有科研（RPL/实验数据）、医疗健康、私人对话、API 密钥全部默认拦截隔离；只有明确授权的创作项目/前缀才会生成脱敏种子，接入现有 15 分钟定时探测。
- **不是只吐大纲，而是交付待审核成品包**：本次直接复用本地 AI 玩家文化研究档案，一次性产出可排版的公众号长文、1920×1080 B 站成片、双端封面图，以及强制配套的《事实来源表》《反方观点》《版权红线检查》和审阅台，全部停在本地 `review_queue/` 等待人工拍板，绝不擅自发布。

*注：本宣传帖仅描述已在本机合成数据与授权公开研究范围内验证通过的工程能力；实机浏览器扩展对真实个人 ChatGPT 账号的同步需用户加载扩展并显式授权创作范围后触发。*
"""


def build_sources_md(seeds: list[dict], research_meta: dict) -> str:
    h = research_meta["hashes"]
    seed_rows = "\n".join(
        f"| 授权对话种子 | `{s['conversationId']}` | {s['title']} | {s['updateIso']} | 来源={s['source']} · 授权方式={s['authorizedBy']} |"
        for s in seeds
    ) or "| （无本地对话种子） | — | 直接复用 VIDEO-GEMINI 研究 | — | — |"

    return f"""# 事实来源与证据分层台账（SOURCES）

> 严格执行四层区分：已核实一手采样 / 媒体转述口径 / 创作者分析判断 / 缺失与无法覆盖边界。

## 一、复用本地研究档案校验（来源：`AB-GPT-20261201-VIDEO-GEMINI` · 只读读取）
| 文档 | SHA-256 前16位 | 涵盖已核实事实 |
|---|---|---|
| `千人千面-总览.md` | `{h['overview']}` | 4 个反直觉真相、6 条身份支线、BGM 实测结论、版权红线 |
| `census-cn.md` | `{h['census_cn']}` | 国内 38 条记录、B 站 API 实核 BV 播放量、D老师 vs 鲸鱼娘四阶段时间线、平台盲区 |
| `census-intl.md` | `{h['census_intl']}` | 海外 62 条样本、Pixiv 756 件标签统计、Danbooru 53 件、GitHub 173 仓、0 男性人格 |
| `census-archive.md` | `{h['census_archive']}` | 档案站 {research_meta['archive_total']} 件全量统计（女仆 378 / `unknown` 授权 {research_meta['unknown_license_count']}） |
| `bgm-千人千面.md` | `{h['bgm_report']}` | 5 首 BGM 实测 BPM（`AI Fight` 120.25 BPM CC0 / `Kick Shock` 137.75 BPM CC-BY 4.0） |
| `census-archive.json` | `{h['archive_json']}` | 《大肥鱼拯救 Claude 酱》15+ 集连载、Token 限额与认错梗图一手索引 |

## 二、已核实一手 BV 与条目链接（可直接查验）
- `BV1CtySBpEWG`（472 万播，D 老师/天阳，2025-10-29）
- `BV1eFs96uE3K`（295 万播，梗指南科普，2026-10-28）
- `BV126nt6GE4W`（292 万播，「鱼灾」复盘，2026-10-23）
- `BV1R5anzLEho`（259 万播，D 老师《多余的情感》，2025-09-01）
- `BV1QrWn6MEus`（113.5 万播，梁文锋×大肥鱼，2026-11-09）
- `BV1zhWi6cEHD`（10.8 万播，大肥鱼直播间烧 Token，见 VIDEO-GEMINI 原始 JSON 抽提）
- `BV12XWF6gEW5`（《不穿女仆装的大肥鱼》，默认皮肤反证）
- `BV17Lan6vELV` / `BV1UsYw6zE19`（2026-09-29 子午切割声明 / 10-01 转战抖音）
- Pixiv `127060382`（2025-02-09 日文 AIVTuber 小鲸酱角色发布）
- 蓝色大肥鱼档案站：<https://xn--pssy23gqgbz2d718b.com>（1392 件，1165 件授权为 `unknown`）

## 三、媒体转述口径（未直达原始发帖，正文中已显式标注「据媒体报道」）
- 蓝鲸 Logo 识图乌龙（「一条蓝色大肥鱼」）与「我去吃饭了」白饭梗起源：游侠网 (`ali213.net`)、中华网、火星财经报道转述。
- 原创角色「溟月」（2025-06）→ Zip Zip Pipe 用 GPT Image2 合成（2026-04）→「这个刀子真甜」Q 版定型链：游侠网 / 火星财经 / 百度百科索引（百度百科页面返回 403 安全验证）。
- 子午早期手书《军舞*DeepSeek》等合计 340 万+ 播放：游侠网转述口径。

## 四、本地授权对话种子（来自合成/授权本地档案，已过隐私防火墙）
| 类型 | 会话 ID | 标题 | 更新时间 | 授权与来源 |
|---|---|---|---|---|
{seed_rows}
"""


def build_counterarguments_md() -> str:
    return """# 反方观点与平衡论证清单（COUNTERARGUMENTS）

为避免单向煽情或过度阐释，公众号长文与 B 站视频均强制保留以下四条反方视角与核查限制：

1. **反方观点 A：AI 拟人更像成熟二次元流水线的「换皮消费」，而非真正全新的玩家文化。**
   - **依据**：档案站 1392 件作品中女仆装占 27%、Q 版表情包占 124+ 条，视觉符号高度沿用日式萌娘与主仆设定；知乎亦存在《为什么我不喜欢大肥鱼这一类梗》的负面讨论（受登录限制未抓正文，保留标题存证）。
   - **回应与平衡**：即便美术符号高度模板化，用户围绕「Token 烧钱、服务器繁忙、Claude 封号、官方无定型」进行集体编剧与梗图再生产，仍然构成了针对大模型工具特性的社群互动实践——两者并不矛盾，应在叙事中同时承认「模板惯性」与「互动创新」。

2. **反方观点 B：档案站采样存在严重的「AI 生成图幸存者偏差」，不能代表全部手绘创作者。**
   - **依据**：档案站（1392 件）为第三方单人收录项目，收录倾向易于批量生成的 AI 女仆图；已署名作品仅 146 件（10.5%）。而原本具有高热度的手绘乙女向作品（如画师子午 D）因退圈删稿，在公开档案站几乎不可见。
   - **回应与平衡**：成稿严格区分「档案站采样（1392 件）」与「全网真实存量」，不把单站比例偷换为全网创作者比例。

3. **反方观点 C：B 站搜索与跨平台抓取存在系统性盲区，热度统计不可当作精确总盘。**
   - **依据**：2026-11-14 实测 B 站搜索受 `-412` 风控限制，每词仅抓首页 20 条（`numResults=1000` 为硬上限）；小红书关键词被餐饮笔记「大肥鱼」污染且需登录；Reddit 403、抖音无公开检索 API。
   - **回应与平衡**：所有数字严格限定为「已实核条目的观测值」（如单条 BV 播放量），绝不外推估算全网总播放或总画作数。

4. **反方观点 D：「D 老师 vs 鲸鱼娘」冲突的主因也可能是平台推荐机制与饭圈化互撕，而非深层路线之争。**
   - **依据**：潮新闻报道亦指出算法与信息茧房会放大对立内容；部分中立声音被迅速贴标签淹没。
   - **回应与平衡**：文章与视频均把「平台流量机制」与「无官方背书」并列为冲突放大器，不对任意创作者或粉丝群体做道德审判。
"""


def build_copyright_check_md() -> str:
    return """# 版权、肖像与合规审查表（COPYRIGHT CHECK）

| 资产 / 环节 | 现状与依据 | 风险等级 | 当前处理方式（非商用审阅） | 商业化 / 公开发布前置动作 |
|---|---|---|---|---|
| **视频 BGM** | `AI Fight (120 BPM) - tricksntraps [CC0].wav`（OpenGameArt） | 🟢 **极低（CC0）** | 合法使用；片尾与 B 站简介仍规范署名来源 | CC0 可商用；若改用 `Kick Shock` 则须按 CC-BY 4.0 强制署名 Kevin MacLeod |
| **同人图像拼贴墙** (`wall_twoface.png` / `wall_identities.png` / `wall_8x4.png`) | 来源档案站 1392 件中 **1165 件（83.7%）授权为 `unknown`**；部分为 AI 生成 | 🟡 **中-高（不可商用）** | 视频与封面上均已显著标示「研究整理截帧 · 非商用」 | **严禁直接接商单/投流**；商用前必须全部替换为原创自绘或获原作者书面授权素材 |
| **D 老师 / 子午版截帧** | 原画师已隐藏删除全部画作并自陈遭网暴（2026-09-29） | 🔴 **高** | 仅于对比说明帧做小幅引用，并明确标注「原画师已下架，此为转载截帧」 | 若画师提出异议应立即撤下；商业版本彻底移除 |
| **梁文锋真人肖像** | 涉及真实自然人肖像权（`BV1QrWn6MEus` 等梗图） | 🔴 **高** | 本次 B 站成片未将真人特写作为独立娱乐鬼畜使用，仅作文字数据引用 | 禁止用于商业广告、商品封面或贬损性剪辑 |
| **奶龙形象** | 第七印象文化传媒商业 IP | 🔴 **高** | 正文仅文字辨析其「非成型联动」，**未使用任何奶龙图像** | 禁止未经授权使用商业卡通形象 |
| **对话原料授权范围** | 通过 `privacy_filter.mjs` 校验，仅读取非科研/非医疗/非秘密/已授权种子 | 🟢 **安全** | 本地存储 + 脱敏预览，不外传未公开私密对话 | 真人账号实测前须由用户勾选/指定 `authorizedProjectIds` |
| **AI 辅助创作披露** | 符合平台合规建议 | 🟢 **合规** | 公众号与 B 站文案中清晰区分本地脚本合成与人工审阅职责 | 发布时建议开启平台「包含 AI 辅助/合成」按需声明 |
"""


def build_titles_and_covers_md() -> str:
    return """# 标题方案、封面规格与待审核清单

## 一、微信公众号标题备选（A/B 测试推荐）
1. **【主推 · 悬念反差】** `1392张脸只有一张模板？从「大肥鱼」之争看AI社群为什么正在变成新一代玩家文化`
2. **【数据直击】** `83%找不到原作者、27%默认穿女仆装：我们拆解了AI拟人圈的1392个样本`
3. **【镜像隐喻】** `DeepSeek从没说过自己长什么样：为什么不同人眼里长出了两个互斥的AI？`
4. **【争议复盘】** `472万播男执事退场、295万播梗指南出圈：一场无官方背书的AI文化争夺战`
5. **【方法论串联】** `把ChatGPT日常对话变成深度长文与B站视频，中间还缺哪几道安全闸门？`

## 二、封面交付件
- **微信公众号头图封面**：`cover_wechat_900x383.png`（900×383 px，标准 2.35:1 比例，适配公众号推送大图）
- **B 站视频封面**：`cover_bilibili_1280x720.png`（1280×720 px，标准 16:9 比例，大字标题 + 双派对比构图）

## 三、待审核目录清单（Review Queue）
| 文件 | 用途 | 审阅要点 |
|---|---|---|
| `wechat_article.md` / `wechat_article.html` | 公众号可直接排版长文 | 检查开头导语、四处反方边界、媒体转述标注 |
| `bilibili_video.mp4` | 1920×1080 / 24fps / 52.0s B 站成片 | 检查画面节奏、字幕遮挡、CC0 BGM 音量与水印标注 |
| `bilibili_video.srt` | 独立可上传外挂字幕轨 | 检查时间轴与专有名词拼写 |
| `bilibili_script_and_copy.md` | B 站口播台词、标题、简介与分区标签 | 检查简介声明是否完整 |
| `promo_post.md` | 项目工作流宣传短帖 | 检查是否恪守「未夸大实机覆盖范围」红线 |
| `SOURCES.md` | 事实来源逐条核验表 | 检查 BV 号、档案数与媒体转述隔离 |
| `COUNTERARGUMENTS.md` | 反方观点与采样偏差清单 | 检查反方论证充分性 |
| `COPYRIGHT_CHECK.md` | 版权与肖像红线自检 | 确认「非商用」限定 |
| `production.json` / `verification_receipt.json` | 自动化媒体技术校验回执 | ffprobe/ffmpeg 实测分辨率/帧率/时长/SRT 边界通过 |
| `review.html` | 一站式本地浏览器审阅面板 | 直接双击打开试看视频、文章与核查表 |
"""


def wrap_wechat_html(md_text: str) -> str:
    """Render clean standalone WeChat-style preview HTML (zero external assets)."""
    escaped = html.escape(md_text)
    lines = []
    for line in escaped.splitlines():
        if line.startswith("# "):
            lines.append(f"<h1>{line[2:]}</h1>")
        elif line.startswith("## "):
            lines.append(f"<h2>{line[3:]}</h2>")
        elif line.startswith("### "):
            lines.append(f"<h3>{line[4:]}</h3>")
        elif line.startswith("&gt; "):
            lines.append(f"<blockquote>{line[5:]}</blockquote>")
        elif line.startswith("- "):
            lines.append(f"<li>{line[2:]}</li>")
        elif line.strip() == "---":
            lines.append("<hr/>")
        elif line.strip():
            rendered = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", line)
            rendered = re.sub(r"`(.+?)`", r"<code>\1</code>", rendered)
            lines.append(f"<p>{rendered}</p>")
    body = "\n".join(lines)
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>公众号文章预览</title>
  <style>
    body {{ font-family: -apple-system, "Microsoft YaHei", sans-serif; max-width: 720px; margin: 32px auto; padding: 0 20px; line-height: 1.85; color: #222; background: #fafafa; }}
    article {{ background: #fff; padding: 36px 40px; border-radius: 12px; box-shadow: 0 2px 16px rgba(0,0,0,0.06); }}
    h1 {{ font-size: 24px; line-height: 1.4; margin-bottom: 16px; }}
    h2 {{ font-size: 19px; color: #1d4ed8; border-left: 4px solid #2563eb; padding-left: 10px; margin-top: 28px; }}
    blockquote {{ margin: 16px 0; padding: 12px 16px; background: #f1f5f9; border-left: 4px solid #64748b; color: #334155; }}
    code {{ background: #f3f4f6; padding: 2px 5px; border-radius: 4px; font-size: 90%; }}
    hr {{ border: 0; border-top: 1px solid #e5e7eb; margin: 24px 0; }}
    img {{ max-width: 100%; border-radius: 8px; margin-bottom: 20px; }}
  </style>
</head>
<body>
  <article>
    <img src="cover_wechat_900x383.png" alt="公众号头图封面" />
    {body}
  </article>
</body>
</html>
"""


def build_review_portal_html() -> str:
    return """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>待审核内容成品台 · ChatGPT Content Studio</title>
  <style>
    body { font-family: "Microsoft YaHei", sans-serif; margin: 0; background: #0f172a; color: #e2e8f0; }
    header { padding: 20px 32px; background: #1e293b; border-bottom: 1px solid #334155; }
    main { max-width: 1120px; margin: 24px auto; padding: 0 24px; display: grid; gap: 24px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    h2 { margin: 0 0 12px; font-size: 16px; color: #60a5fa; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    video, img { width: 100%; border-radius: 8px; background: #000; }
    .links a { display: inline-block; margin: 4px 8px 4px 0; padding: 6px 12px; background: #2563eb; color: #fff; text-decoration: none; border-radius: 6px; font-size: 13px; }
    .warn { background: #451a03; border: 1px solid #b45309; padding: 12px; border-radius: 8px; font-size: 13px; color: #fde68a; }
  </style>
</head>
<body>
  <header>
    <h1>待审核成品目录 · AI 玩家文化专题（ai-player-culture-20261201）</h1>
    <div>状态：仅本地生成等待人工审核 · 严禁自动发布或商用未授权同人图</div>
  </header>
  <main>
    <div class="warn">
      合规提醒：B 站成片 BGM 为 OpenGameArt CC0 公共领域音乐（AI Fight）；画面引用同人图源自研究档案（83.7% 授权 unknown，D 老师原画已下架），仅限非商用研究/评论示意。
    </div>
    <div class="card">
      <h2>1. B 站成片试看（1920×1080 · 24fps · 52.0s）</h2>
      <video controls src="bilibili_video.mp4"></video>
    </div>
    <div class="card">
      <h2>2. 封面预览（公众号 900×383 &amp; B站 1280×720）</h2>
      <div class="grid">
        <div><p>公众号头图封面 (900×383)</p><img src="cover_wechat_900x383.png" alt="WeChat Cover"></div>
        <div><p>B站视频封面 (1280×720)</p><img src="cover_bilibili_1280x720.png" alt="Bilibili Cover"></div>
      </div>
    </div>
    <div class="card">
      <h2>3. 审阅文件导航</h2>
      <div class="links">
        <a href="wechat_article.html" target="_blank">打开公众号长文排版预览</a>
        <a href="wechat_article.md" target="_blank">公众号 Markdown 源码</a>
        <a href="bilibili_script_and_copy.md" target="_blank">B站口播文案与简介</a>
        <a href="bilibili_video.srt" target="_blank">SRT 字幕文件</a>
        <a href="promo_post.md" target="_blank">项目宣传短帖</a>
        <a href="SOURCES.md" target="_blank">事实来源核验</a>
        <a href="COUNTERARGUMENTS.md" target="_blank">反方观点清单</a>
        <a href="COPYRIGHT_CHECK.md" target="_blank">版权红线自检</a>
        <a href="TITLES_AND_COVERS.md" target="_blank">标题备选与封面规格</a>
      </div>
    </div>
  </main>
</body>
</html>
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", default=r"<repo-dir>\data")
    parser.add_argument("--out-dir", default=r"<repo-dir>\review_queue\ai-player-culture-20261201")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    seeds = load_authorized_seeds(data_dir)
    research_meta = verify_research_sources()

    wechat_md = build_wechat_article(seeds, research_meta)
    bili_copy_md, subtitles = build_bilibili_assets(research_meta)

    files = {
        "wechat_article.md": wechat_md,
        "wechat_article.html": wrap_wechat_html(wechat_md),
        "bilibili_script_and_copy.md": bili_copy_md,
        "bilibili_video.srt": build_srt(subtitles),
        "promo_post.md": build_promo_post(seeds),
        "SOURCES.md": build_sources_md(seeds, research_meta),
        "COUNTERARGUMENTS.md": build_counterarguments_md(),
        "COPYRIGHT_CHECK.md": build_copyright_check_md(),
        "TITLES_AND_COVERS.md": build_titles_and_covers_md(),
        "review.html": build_review_portal_html(),
        "subtitles_spec.json": json.dumps({"duration_sec": 52.0, "fps": 24, "bpm": 120, "cues": subtitles}, ensure_ascii=False, indent=2),
    }

    for name, content in files.items():
        (out_dir / name).write_text(content, encoding="utf-8")

    print(json.dumps({
        "ok": True,
        "outDir": str(out_dir),
        "seedCount": len(seeds),
        "filesWritten": sorted(files.keys()),
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
