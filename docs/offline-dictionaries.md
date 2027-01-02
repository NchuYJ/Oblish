# 在桌面转换词典，在手机离线查词

VocabLab 已能读取 Vault 内的 MDX 和配套 MDD。转换留在桌面完成，只同步词典成品与笔记；手机无需 Python、Calibre 或转换模型。词典无需安装成另一个 Obsidian 插件。

## 先分清源格式

[Bookfere 页面](https://en.bookfere.com/dict)主要整理 Kindle 词典，文件常见为 `.mobi`、`.prc`，不能当作现成 MDX。文件可下载也不等于可以重新分发，具体来源的授权需单独确认。

| 已有文件 | 可行路径 | 注意 |
| --- | --- | --- |
| UTF-8 TSV/Tabfile、JSON | 本仓库脚本生成 MDict 文本，再用 mdict-utils 写 MDX2 | 最简单、可检查；纯文本释义默认 HTML 转义 |
| StarDict、DSL、DICT、FreeDict、XDXF 等 | PyGlossary 读取 → Tabfile → 本仓库脚本 → mdict-utils | 是否保留音频、样式和别名，取决于源格式与导出插件 |
| MDX/MDD | 直接复制到 Vault 后配置路径 | 不必重新转换；资源文件配套保存 |
| 无 DRM 的 Kindle MOBI/PRC 词典 | KindleUnpack 提取 → 专门提取词条、屈折与资源 → MDX/MDD | KindleUnpack 只负责解包，不是完整 MDX 转换器；需实际样本才能验证词条与别名，不提供“万能转换”承诺 |

**PyGlossary 当前能读 MDX，不能写 MDX；能写 MOBI，不能读 MOBI。**所以不能使用 `pyglossary input.mobi output.mdx`。MDX 写入使用 [mdict-utils](https://github.com/liuyug/mdict-utils)，其官方命令支持 MDX2 打包。

## 可直接使用的脚本

脚本位置：[scripts/dictionary_to_mdx.py](../scripts/dictionary_to_mdx.py)。只依赖 Python 标准库生成文本；加 `--pack` 时调用用户安装的 `mdict`。不下载词典、不访问网络、不覆写已有输出目录。

JSON 格式为词头到释义的对象，例如：

```json
{"annotation": "A note added to explain a passage.", "精读": "Careful, detailed reading."}
```

TSV/Tabfile 无表头，每行两个字段：`词头<TAB>释义`；支持 PyGlossary 常见的字面 `\n`／`\t` 转义。相同词头的多条释义合并，不静默丢弃。JSON 对象应使用唯一词头。脚本不会自动推导屈折、同义词或发音。

```powershell
# 在 Vault 外建立环境，避免把 Python 环境同步到手机
py -m venv "D:\Tools\dict-env"
& "D:\Tools\dict-env\Scripts\python.exe" -m pip install mdict-utils

# 输出父目录须存在；Personal-build 必须尚不存在
& "D:\Tools\dict-env\Scripts\python.exe" ".\scripts\dictionary_to_mdx.py" ".\personal.json" ".\Personal-build" --title "Personal dictionary" --pack --mdict "D:\Tools\dict-env\Scripts\mdict.exe"
```

输出 `dictionary.txt`、`title.html`、`description.html` 和 `dictionary.mdx`。不加 `--pack` 可以先检查文本。打包失败保留本次输出供检查，重试换一个新目录。脚本测试覆盖 Unicode、重复释义、转义、非法输入、拒绝覆盖和调用参数。

另用 `mdict-utils 1.3.14` 实际生成了一个含英文、中文、德文的三词头 MDX2（1,015 字节），并通过 VocabLab 的移动端读取路径，在真实浏览器、模拟 Vault adapter 中成功查回三条释义；重复查询只读取一次原始文件。此检查不代表大型词典、MDD 资源或真实 iOS／Android 已验证，仍需用自己的成品测试。

已有 HTML 释义可使用 `--html`，应只用于信任且已检查的 HTML；它不会自动清理外链或搬运图片。带图片/音频的源词典，需要另外保留相对资源路径。可使用 mdict-utils 的官方方式打包 MDD：

```powershell
mdict --title title.html --description description.html -a assets dictionary.mdd
```

`assets` 目录内部的路径须与词条 HTML 引用一致；MDX/MDD 的文件主名须配对。多媒体和复杂样式不会因转换为 MDX 就自动兼容手机，先检查少量词条。

StarDict 等可先在另一个环境安装 [PyGlossary](https://github.com/ilius/pyglossary)，通过 GUI 将词典导出为 Tabfile，再交给脚本。PyGlossary 的 Python 版本要求与插件依赖随版本变化，按官方安装文档操作。此流程不解锁受保护文件，也不包含 Kindle 词典专用词条适配器。

## 同步与移动端设置

建议目录：

```text
Dictionaries/
  Personal/
    dictionary.mdx
    dictionary.mdd    # 可选，配套图片/音频
    dictionary.css    # 可选，原词典需要时
```

在 **Settings → VocabLab → Dictionaries** 添加本地词典；手机设备的根目录设为 Vault 相对路径 `Dictionaries`，对应词典相对路径设为 `Personal/dictionary.mdx` 或 `Personal`。也可用 Direct path 填写 `Dictionaries/Personal/dictionary.mdx`。运行 **Check paths**，确认同步工具确实复制了 `.mdx`、`.mdd`、CSS 和散装资源；有些同步配置会排除这些扩展名。桌面可继续使用自己的外部词典根目录。

MDX 压缩不等于手机内存占用小。当前移动端每个 MDX/MDD 文件有 **128 MiB 硬上限**，并有 **48 MiB 原始文件缓存上限**；读取仍可能暂存整个文件，解压、词条索引与 HTML 还会增加内存。不要把硬上限当作推荐大小：先用小型纯文字词典，无需音频时不带 MDD。大词典应按语言或词典内容合理拆分，不能简单按字节切开 MDX。首次测试选择少量词条，检查离线释义、跳转、图片和发音，再扩大规模。

Vault 例句与词典是两个独立数据源：前者索引普通 Markdown，后者读取配置的 MDX。无需把每个词条变成 Markdown 文件，也不会把大型词典正文纳入例句索引。

## 格式依据

- [PyGlossary 格式支持矩阵](https://github.com/ilius/pyglossary#supported-formats)。
- [mdict-utils 打包说明](https://github.com/liuyug/mdict-utils/blob/64e15b99aca786dbf65e5a2274f85547f8029f2e/README.rst)、[文本词条解析实现](https://github.com/liuyug/mdict-utils/blob/64e15b99aca786dbf65e5a2274f85547f8029f2e/mdict_utils/writer.py)：词头、释义、独占行 `</>` 分隔。
- [KindleUnpack](https://github.com/kevinhendricks/KindleUnpack)：只处理无 DRM 文件，后续词典结构转换仍需适配。
