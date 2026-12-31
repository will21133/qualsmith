# Qualsmith：访谈和质性资料编码

访谈做完了，十几份转录稿摊在面前，接下来怎么办？Qualsmith 用来做这一步：给段落贴码，把码归成主题，再把引文按主题整理好，注明是谁说的。免费，打开网页就能用，也有 Mac、Windows 和 Linux 版。

[**在线使用**](https://will21133.github.io/qualsmith/online/?lang=zh) · [**下载**](https://github.com/will21133/qualsmith/releases/latest) · [数字是怎么核对的](https://will21133.github.io/zh/checks/) · [English](../README.md)

![给访谈的一段话贴码，查看某个主题的全部段落，比较不同群体，导出](images/demo-zh.gif)

NVivo、ATLAS.ti 和 MAXQDA 也能做，功能更多，但每年都要付费。Qualsmith 只管学生项目最常用的那部分，转录稿也只留在你自己的电脑上。

## 从转录稿到论文

1. **拖进转录稿**：Word、能选中文字的 PDF、纯文本，或者 Zoom、Teams、转写软件导出的字幕（`.vtt`、`.srt`）。
2. **边读边编码**：选中一句话，输入码名，回车。码可以重叠，之后可以改名、合并、拖到主题下面，都能撤销。读到错字可以当场改，编码会留在原来的文字上。
3. **跨访谈阅读**：选一个主题，相关段落全部列在一起，写明是谁、在第几段。
4. **小心地数**：有几个人提到？大一和大四有没有差别？表格里有，点任何一个数字都能看到背后的原话。
5. **写作**：引文和码本导出到 Word，码本可以直接放进附录。

**焦点小组**：按“小李：”这样的标签识别发言人，每个人分开统计。

**两人编码**：第二位编码者默认看不到第一位的编码。每个码都有 Cohen kappa，按字符计算，和 NVivo 的做法相同，还会列出两人不一致的段落。

## 用之前先知道

- **不能**把录音转成文字，也不能给音频、视频和图片编码。
- 这是早期版本。内容边写边保存，也会自动备份，但重要的资料请自己再留一份。
- 可以用 REFI-QDA 文件（`.qdpx`）和 NVivo、ATLAS.ti、MAXQDA 交换。导入用真实的 MAXQDA 和 ATLAS.ti 项目测试过，导出的文件符合官方格式，但还没有在 NVivo 里实际打开过，正式依赖之前请先试一次。

其他免费选择：[QualCoder](https://github.com/ccbogel/QualCoder) 能处理音频和视频，功能更多；[Taguette](https://www.taguette.org) 更简单，适合只做标注和导出。

## 安装

在[下载页](https://github.com/will21133/qualsmith/releases/latest)选文件：M 系列芯片的 Mac 用 `arm64.dmg`，Intel 的 Mac 用 `x86_64.dmg`，Windows 10 / 11 用 `x64-setup.exe`。Linux 有 `.deb`（Ubuntu 22.04 或更新）和 `.AppImage`。装好后先打开示例，里面有三段虚构的短访谈，可以随便试。

第一次打开时系统会警告，因为我没有买开发者证书。Mac 请到“系统设置 → 隐私与安全性”点“仍要打开”；Windows 点“更多信息 → 仍要运行”。安装包由 [GitHub Actions](https://github.com/will21133/qualsmith/actions) 公开构建。只有在你让它检查新版本时才会联网，向 GitHub 问一下版本号，别的什么都不发。

## AI 是可选的

默认情况下，资料不会给任何人看。如果伦理审批和受访者的知情同意允许，你可以为某个项目打开权限，让 Claude 这类助手**提建议**。每条建议都附上原文和理由，你接受了才算数。它做过什么都有记录，可以导出来写进方法部分。[具体怎么用](ai-assistants.zh-CN.md)。

## 常见问题

**真的能代替 NVivo 吗？** 文本编码、主题、计数、编码者一致性和引文可以。音视频、大规模问卷、图表和概念图不行。

**资料存在哪里？** 在“文稿/Qualsmith”里，一个项目一个文件。不上传，也没有账号。

**kappa 是怎么算的？** 文档的每个字符，看两个人各自有没有用这个码编过。原始计数就列在结果旁边，可以手工验算。

**有错误，或者缺功能？** 欢迎[提 issue](https://github.com/will21133/qualsmith/issues)，中文就行。那里是公开的，附件里请先去掉姓名等个人信息。

<details>
<summary><b>完整功能清单</b></summary>

- **导入**：Word（.docx）、PDF（需有文字层）、纯文本、RTF、OpenDocument（.odt）、字幕（.vtt、.srt，按说话人合并成段并保留时间）；自动识别 UTF-8、UTF-16、GB18030（中文 Windows 常见编码）等；可直接拖入。
- **编码**：选中文字后输入码名（或按 1–9 选最近用过的码）；选中文字后点左侧的码；用选中的原话作码名（原话编码）。码可以重叠，页边有编码条，段落有编号，可在文档内查找，所有操作都能撤销和重做。
- **改正文字**：选中一段就能改，可以只改这一处，也可以改整份文档里相同的文字。编码留在原来的文字上，修改写进项目记录。
- **码本**：分层的码（拖动即可移动）、颜色、定义（包括什么、不包括什么）；合并、移动、删除码。可导出为 Word、Excel 或 REFI-QDA 码本（.qdc）。
- **备忘**：可以写在项目、文档、码、个案或某一处编码上，可以全部导出为一份 Word 文件。
- **个案与属性**：一位受访者一个个案，带性别、年龄、学校等属性；属性表可以从 Excel 或 CSV 导入。**焦点小组**：自动识别说话人标签（“小李：”、“[00:12:31] 小李：”、“小李 0:12”），每段话算到说这句话的人名下。
- **已编码段落**：按码列出所有段落（可含子码），附上下文、文档、个案和段落号；可按属性或编码者筛选；导出引文到 Word 或 Excel。
- **文字搜索**：在所有文档里查找一个词或短语，列出每一处的上下文、说话人和已有编码。
- **频次**：每个码涉及的个案（受访者）数、段落数、文档数，可选是否包括子码。
- **矩阵**：码 × 个案，或码 × 属性取值（例如男女各有多少人提到某主题）。
- **共现**：哪些码常常编在重叠的段落上。
- **编码者一致性**：按字符计算每个码的 Cohen kappa（与 NVivo 的“编码比较”方法相同），并列出背后的计数、每份文档的明细和合并 kappa；可以选择参与比较的文档，并直接跳到两人编码不一致的段落。可用于两位研究者之间，也可用于研究者与 AI 编码者之间。
- **词频**：中文自动分词；排除常用词和说话人标签；点击一个词可以查看它出现的位置；可以统计全部文字或某个码下的文字。
- **交换**：导入和导出 REFI-QDA 项目（.qdpx），可与 NVivo、ATLAS.ti、MAXQDA、QualCoder 等互通。
- **AI（MCP）**：按项目开关 AI 访问；建议附原文和理由；逐条接受或拒绝；AI 记为单独的编码者；审计日志；AI 使用声明草稿。
- **语言**：界面有英文和简体中文；文档可以是中文、英文或任何语言。

</details>

## 从源码运行

需要 Node.js 22.18 或更新版本。

```bash
git clone https://github.com/will21133/qualsmith.git
cd qualsmith && npm install
npm run app     # 在浏览器里打开
npm test
```

## 怎么做出来的

我是学生，开发时大量借助了 AI 编程工具，提交记录里都看得到。必须算对的地方都有测试：kappa 对照 NVivo 公布的算例，导出文件对照 REFI-QDA 官方格式，导入用其他软件的真实项目检验。

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Plotsmith](https://github.com/will21133/plotsmith)（科研绘图与曲线拟合）、[Semsmith](https://github.com/will21133/semsmith)（结构方程模型）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[DOEsmith](https://github.com/will21133/doesmith)（试验设计与响应面）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tidysmith](https://github.com/will21133/tidysmith)（数据清洗）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

[GPL-3.0](../LICENSE)。引用请用[这个文件](../CITATION.cff)。`tests/fixtures/refi` 里的 REFI-QDA 格式文件和 MAXQDA 测试项目遵循各自的许可。
