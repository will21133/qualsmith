# Qualsmith: code interviews and focus groups

A free alternative to NVivo for the stage where the interviews are done and someone has to make sense of them. You mark passages, give them codes, group the codes into themes, and get your quotes back sorted, with who said them. Free, in the browser or on Mac, Windows and Linux.

[**Use it in the browser**](https://will21133.github.io/qualsmith/online/) · [**Download**](https://github.com/will21133/qualsmith/releases/latest) · [How the numbers are checked](https://will21133.github.io/checks/) · [中文](docs/README.zh-CN.md)

![Coding a passage of an interview, reading all passages of a theme, comparing groups, exporting](docs/images/demo.gif)

NVivo, ATLAS.ti and MAXQDA do this too, and more. They also cost money every year. Qualsmith covers the part that most student projects need, and your transcripts stay on your computer.

## From transcript to chapter

1. **Drop in the transcripts.** Word, PDF with selectable text, plain text, or the subtitle file from Zoom, Teams or a transcription program (`.vtt`, `.srt`).
2. **Read and code.** Select a sentence, type a name, press Enter. Codes can overlap, be renamed, merged, or dragged under a theme later. Everything can be undone. If you find a typing error on the way, correct it there; the codes stay on their words.
3. **Read across interviews.** Pick a theme and all its passages stand in one list, with the person and the paragraph.
4. **Count carefully.** How many participants mention it? Do first-years differ from final-years? A table says so, and a click on any number shows the passages behind it.
5. **Write.** Quotes and codebook go to Word. The codebook can go straight into the appendix.

**Focus groups:** speakers are recognised from labels such as `Ana:` and counted as separate people.

**Two coders:** the second one starts without seeing the first one's codes. You get Cohen's kappa for each code, calculated on characters as NVivo does, and a list of the passages you disagree on.

## Before you rely on it

- It does **not** transcribe recordings, and it cannot code audio, video or pictures.
- It is an early version. Your work is saved as you type and backed up automatically, but keep your own copies as well.
- Projects can be exchanged with NVivo, ATLAS.ti and MAXQDA as REFI-QDA files (`.qdpx`). Reading was tested with real MAXQDA and ATLAS.ti projects, and exported files follow the official format, but I have not opened one in NVivo itself. Try it before you depend on it.

Other free options: [QualCoder](https://github.com/ccbogel/QualCoder) handles audio and video and does more; [Taguette](https://www.taguette.org) is simpler, for highlighting and exporting.

## Install

[Download](https://github.com/will21133/qualsmith/releases/latest) `arm64.dmg` for a Mac with an M-series chip, `x86_64.dmg` for a Mac with Intel, or `x64-setup.exe` for Windows 10 or 11. For Linux there is a `.deb` (Ubuntu 22.04 or newer) and an `.AppImage`. Then choose **Try the example** to look around with three short invented interviews.

The first start brings a warning, because I have not bought a developer certificate. Mac: **System Settings → Privacy & Security → Open Anyway**. Windows: **More info → Run anyway**. The installers are built in public by [GitHub Actions](https://github.com/will21133/qualsmith/actions). It goes online only when you ask it to check for a new version, and then it asks GitHub for the version number and nothing more.

## AI, only if you want it

By default nothing is shared with anyone. If your ethics approval and your participants' consent allow it, you can switch on access for one project and let an assistant such as Claude **suggest** codes. Each suggestion quotes the passage and gives a reason, and counts only after you accept it. The log of what it did can be exported for your methods section. [How that works](docs/ai-assistants.md).

## FAQ

**Is this really a replacement for NVivo?** For coding text, themes, counts, coder agreement and quotes, yes. For audio, video, surveys at scale, charts and maps, no.

**Where is my data?** In `Documents/Qualsmith`, one file for each project. Nothing is uploaded and there is no account.

**How is kappa calculated?** Every character of a document counts as coded or not coded with a code by each person. The counts are shown next to the result, so you can check it by hand.

**Something is wrong or missing.** [Open an issue](https://github.com/will21133/qualsmith/issues). Please remove names and other personal details from anything you attach: issues are public.

<details>
<summary><b>Everything it can do, in detail</b></summary>

| | |
|---|---|
| **Import** | Word (.docx), PDF (text layer), plain text, RTF, OpenDocument (.odt), subtitles (.vtt, .srt; joined into turns with speaker and time); UTF-8, UTF-16, GB18030 (Chinese Windows) and Windows-1252 text. Drag and drop. |
| **Coding** | Select text and type a code name (or pick a recent one with 1–9); select text and click a code; in vivo codes from the selected words. Overlapping codes, coding stripes in the margin, paragraph numbers, find in document. Full undo and redo. |
| **Corrections** | Select a passage and correct it, in one place or everywhere in the document. Codes stay on their words, and the change is written to the project log. |
| **Codebook** | Nested codes (drag to move), colours, definitions with inclusion and exclusion criteria; merge, move and delete codes. Export as Word, Excel or REFI-QDA codebook (.qdc). |
| **Memos** | On the project, a document, a code, a case or a single coded passage; all of them as one Word file. |
| **Cases and attributes** | One case per participant, with attributes such as gender, age or school; import the attribute table from Excel or CSV. **Focus groups**: speaker labels (`Leo:`, `[00:12:31] Leo:`, `Leo 0:12`) are recognised, and each passage counts for the person who said it. |
| **Text search** | Every place where a word or phrase occurs in all documents, with its context, speaker and codes. |
| **Coded passages** | Everything coded with a code (and its subcodes), with context, document, case and paragraph; filter by attribute or coder; export quotes to Word or Excel. |
| **Frequencies** | For each code: cases (participants), passages and documents, with or without subcodes. |
| **Matrix** | Codes × cases, or codes × attribute values (how many women and men mentioned each theme). |
| **Co-occurrence** | Which codes are applied to overlapping passages. |
| **Coder agreement** | Cohen's kappa per code on characters, the same method as NVivo's coding comparison, with the counts behind it, per-document detail and a pooled kappa; choose the documents to compare, and jump to the passages the coders disagree on. Works between two researchers, or between a researcher and an AI coder. |
| **Word frequency** | With Chinese word segmentation; common words and speaker labels left out; click a word to see where it occurs; for all text or only text coded with a code. |
| **Exchange** | REFI-QDA project import and export (.qdpx) for NVivo, ATLAS.ti, MAXQDA, QualCoder and others. |
| **AI (MCP)** | AI access switched on per project; suggestions with quotes and reasons; accept or reject one by one; separate AI coder; audit log; draft statement of AI use. |
| **Languages** | English and Simplified Chinese interface; Chinese, English and any other language in documents. |

</details>

## Running from source

Node.js 22.18 or newer.

```bash
git clone https://github.com/will21133/qualsmith.git
cd qualsmith && npm install
npm run app     # opens in your browser
npm test
```

## How it was made

I am a student and wrote this with a lot of help from AI coding tools; the commit history shows it. What has to be right is tested: kappa against NVivo's published example, exports against the official REFI-QDA schema, imports against real projects from other programs.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Licence

[GPL-3.0](LICENSE). To cite it, use the [citation file](CITATION.cff). The REFI-QDA schemas and the MAXQDA test project in `tests/fixtures/refi` keep their own licences.
