# VocabLab 1.2 使用手册

## 从查词到第一次听写

1. 在 **Settings → VocabLab → Dictionaries** 添加本地 MDX 或网络词典，勾选 **In use**。每台设备可以单独设置词典文件夹。手机端请把本地词典和配套资源放在库内。
2. 运行 **Open lookup view**，在 **Lookup** 里选语言，输入单词。也可以在笔记里选中词组并运行 **Look up selection**。阅读视图默认支持双击单词查词。
3. 选择 **Save to word list**。检查单词、语言、释义、例句和标签，再选择当前笔记里的表或独立单词本。勾选 **Include note tags** 会在保存时复制来源笔记的标签。
4. 在阅读视图里打开单词表，点击 **Practice this table**。先检查题目和音频，再选择 **Interactive** 键盘作答或 **Listen only** 只听不评分。

## 按书籍、章节和主题建立词库

假设你正在读一本德语教材，笔记保存在 `Books/German`。可以按章节建表，复习时跨章节选词。

| 笔记 | 表名 | 整表标签 | 示例词条 |
| --- | --- | --- | --- |
| `Books/German/01 Station.md` | 车站 | `#旅行/交通 #课程/第一周` | der Zug |
| `Books/German/02 Hotel.md` | 酒店 | `#旅行/住宿 #课程/第一周` | das Zimmer |
| `Books/German/Review/03.md` | 复习 | `#课程/第二周` | der Bahnhof |

在编辑模式下把光标放在段落下方。打开 **Word lists → New list at cursor**，输入表名和 **List tags**，选择 **Insert table**。同一篇笔记可以插入多张独立的表。已有单词表通过 **List tags** 修改主题，清空输入并保存即可移除整表标签。

用 **Add word** 直接录入新词。以 `der Zug` 为例，语言选 German，释义填“火车”，复数填 `Züge`。如果这个词特别容易忘，可以单独给它加 `#易错`。整表标签只保存一份，后来加入的词也能按该主题筛选。单词标签只影响该词。标签可用空格或逗号分开。

### 汇总与筛选

打开 **Word lists → All word lists**。每个词条都显示所在笔记、表名和起始行。相同单词出现在不同章节时，会保留各自的例句和来源。

| 想复习的内容 | 操作 |
| --- | --- |
| 整本教材 | 文件夹选 `Books/German`，包含 `Review` 子文件夹 |
| 只看一个章节 | 继续选择具体笔记，同篇笔记里的多张表都会参与筛选 |
| 跨章节练习旅行主题 | 选择 `#旅行`，同时匹配 `#旅行/交通` 和 `#旅行/住宿` |
| 只练易错词 | 选择 `#易错`，还可叠加语言、目录、笔记和关键词 |
| 练习全部命中词 | 点击 **Select all matches → Practice selected**，覆盖所有分页 |

切换筛选条件会清空勾选。在听写页重新执行 **Scan vocabulary** 会换成新扫描的词库。想保留筛选结果时，直接使用带入的题目。

### 编辑与写回

汇总页按需读取原始 Markdown，不生成重复的总表。在汇总里选中一行，用 **Open note** 可以回到原文。添加单词时有多个目标就需选择具体表格。若同一张表已有同语言、同拼写的词，新增内容将补充进已有行。

- **单条编辑**：在侧栏展开词条，点击 **Edit word**，或在笔记阅读视图选择 **Details → Edit word**。多条释义、例句和备注各占一行。保存后另一处会同步刷新。
- **批量操作**：选择多个词，使用 **Edit selected** 批量添加或移除词条标签、追加备注、调整语言或查找替换。删除前用 **Preview changes** 核对行数和 **Affected notes**。
- **冲突和撤销**：预览期间原文被修改时，先复制尚未保存的内容，再关闭面板刷新。写入中途失败会尝试回滚，并指出未能恢复的笔记。管理页仍打开且原文未再修改时，可以 **Undo** 最近一次符合条件的操作。大量修改前建议备份。
- **合并**：如果需要真正生成一张新表，使用 **Merge / append lists**。可以追加到已有表、新建独立笔记或在已有笔记末尾增加一张表。检查重复词策略和目标路径后，预览并确认。

## 阅读、例句和发音

在 **Word lists** 设置中按语言控制显示列，调整间距和字号。笔记内还可设置宽度、表格位置、文字对齐、换行和预览行数。**Word popup content** 独立控制查词浮窗。隐藏列会保留 Markdown 原始信息。

查词后展开 **Vault examples**，首次使用将在当前设备索引库内 Markdown。可限定教材文件夹、排除私人笔记，或在笔记属性中加入 `vocablab-exclude: true`。点击来源回到原段落。SMN 字幕全文可以提供时间定位，书籍需要先转换为 Markdown。清除索引不会删除笔记。

发音录音按词和语言使用，个人语音备注跟随词条。不要删除表格里的 `%%vl-audio:…%%`、单词表标记或列标题。侧栏未刷新时，先结束录音或关闭编辑面板，再用 **Refresh** 检查 **Skipped notes**。

## 听写模式与设备迁移

**Topic dictation** 可以扫描普通 Markdown 表格和 VocabLab 表格。仅想使用插件格式时，勾选 **VocabLab lists only**。德语可分开练冠词和复数，英语应填入想练的原形。**Listen & write on paper** 支持纸笔自评，**Markdown worksheet** 可以保存练习单。继续未完成的练习请在原设备打开 **Resume & history**。

导入导出单词文件在桌面端完成。手机端可以查词、浏览汇总、编辑和听写。同步时请保留笔记、词典资源和所需附件。例句索引和练习进度按设备保存。`voice.db` 和 `.dictation-local/` 应保持私密。启用发音同步前请阅读[录音与同步说明](../README.md#storage-and-recordings)。

手动升级请替换原目录中的 `main.js`、`manifest.json`、`styles.css`，保留 `data.json` 和附件。插件界面名称是 VocabLab，内部 ID 沿用 `oblish` 以兼容旧安装。更多内容见[离线词典配置](offline-dictionaries.md)和[英文手册](user-guide.md)。
