<p align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="Qualsmith icon">
</p>

<h1 align="center">Qualsmith</h1>

<p align="center">
  <b>Free, open-source qualitative data analysis (QDA) software for Mac and Windows, a modern alternative to NVivo, ATLAS.ti and MAXQDA, with an MCP server so AI assistants can suggest codes that you review.</b><br>
  Code interview transcripts, build a codebook, write memos, retrieve quotes, count codes by participant, compare coders with Cohen's kappa, and exchange projects through REFI-QDA (.qdpx).
</p>

<p align="center">
  <a href="https://github.com/will21133/qualsmith/releases/latest">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#use-with-ai-assistants-mcp">AI / MCP</a> ·
  <a href="#exchange-with-nvivo-atlasti-and-maxqda">REFI-QDA</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="docs/README.zh-CN.md">中文说明</a>
</p>

<p align="center">
  <img src="docs/images/screenshot.jpg" width="900" alt="Qualsmith: an interview transcript with highlighted codes, coding stripes in the margin, the code tree on the left and an AI suggestion with its quote and reason on the right">
</p>

## What is Qualsmith?

Qualsmith is a desktop app for **coding qualitative data**: interview and focus-group transcripts, open survey answers, field notes and documents. You highlight a passage, give it a code, and build up a codebook of themes; then you read everything coded with a theme, see how many participants mentioned it, compare groups, and export quotes for your thesis or article.

It is made for students and researchers in sociology, education, psychology, nursing, communication, management and other fields who would otherwise need a paid licence for NVivo, ATLAS.ti or MAXQDA (about US$100–140 a year for students), or who find free tools hard to install. Qualsmith is free, open source, runs offline, and keeps your data on your computer.

It is also the first QDA tool designed around **AI assistance that the researcher controls**: an AI assistant (for example Claude) connected through MCP can read the projects you allow and suggest codings. Every suggestion quotes the passage and gives a reason, and counts only after you accept it. All of it is recorded in an audit log, which Qualsmith turns into a draft statement of AI use for your methods section.

## Features

| | |
|---|---|
| **Import** | Word (.docx), PDF (text layer), plain text, RTF, OpenDocument (.odt); UTF-8, UTF-16, GB18030 (Chinese Windows) and Windows-1252 text. Drag and drop. |
| **Coding** | Select text and type a code name (or pick a recent one with 1–9); select text and click a code; in vivo codes from the selected words. Overlapping codes, coding stripes in the margin, paragraph numbers, find in document. Full undo and redo. |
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

## Download

Get the installer from the [latest release](https://github.com/will21133/qualsmith/releases/latest):

- **macOS** (Apple silicon and Intel): `Qualsmith_x.y.z_arm64.dmg` or `_x86_64.dmg`. Open the disk image and drag Qualsmith to Applications. The app is not notarised yet, so the first time, right-click Qualsmith and choose **Open**.
- **Windows 10 and 11**: `Qualsmith_x.y.z_x64-setup.exe`. Installs for the current user, no administrator rights needed.

Projects are saved in `Documents/Qualsmith`, with automatic backups in its `.backups` folder. Every Windows build is installed and started automatically on GitHub Actions, which opens the example project, extracts text and exports a Word report and a REFI-QDA project before the installer is published.

## Use with AI assistants (MCP)

1. In Qualsmith, open the project and switch on **AI access** (the AI tab). Projects without it stay invisible to AI.
2. Click **Connect AI**. It shows the exact configuration for your computer. For **Claude Desktop**, add it under *Settings → Developer → Edit Config*:

```json
{
  "mcpServers": {
    "qualsmith": {
      "command": "/Applications/Qualsmith.app/Contents/Resources/resources/node",
      "args": ["/Applications/Qualsmith.app/Contents/Resources/resources/server/mcp.mjs"]
    }
  }
}
```

For **Claude Code**:

```bash
claude mcp add qualsmith -- /Applications/Qualsmith.app/Contents/Resources/resources/node /Applications/Qualsmith.app/Contents/Resources/resources/server/mcp.mjs
```

Then ask, for example:

> In my Qualsmith project "Thesis", read the interview with P03 and suggest codes from my codebook, with a reason for each.

> Which themes come up most often among the participants who work part-time? Quote them with document and paragraph.

The suggestions appear in Qualsmith, where you accept or reject each one. The assistant cannot code by itself, and anything it reports (quotes, counts, kappa) comes from Qualsmith's own queries.

| Tool | What it does |
|---|---|
| `list_projects`, `create_project`, `project_overview` | Projects, and whether AI access is on |
| `import_documents`, `list_documents`, `read_document`, `search_text` | Documents as numbered paragraphs, with their codings |
| `list_codes`, `create_codes`, `update_code` | The codebook with definitions and counts |
| `suggest_codings`, `list_suggestions`, `review_suggestions`, `suggestion_history` | Suggestions with exact quotes and reasons, for the researcher to review; what happened to each |
| `get_coded_segments`, `code_frequencies`, `codes_by_case`, `co_occurrence`, `coder_agreement`, `word_frequency` | Queries: coded passages with document, case and paragraph; counts by case and attribute; kappa |
| `write_memo`, `list_memos`, `set_cases` | Memos, cases and attributes |
| `export`, `ai_use_statement` | Word, Excel and REFI-QDA files; a draft statement of AI use |

**Why suggestions only?** Methodologists ask that AI use in qualitative research be transparent and that decisions stay with the researcher; some reject generative AI for reflexive thematic analysis altogether. Qualsmith keeps AI off unless you switch it on, records who did what, and lets you compare the AI's coding with yours (kappa), so you can report exactly how it was used.

## Exchange with NVivo, ATLAS.ti and MAXQDA

Qualsmith reads and writes **REFI-QDA** project files (`.qdpx`), the exchange standard supported by NVivo, ATLAS.ti, MAXQDA, QualCoder, Quirkos and others, and REFI-QDA codebooks (`.qdc`).

- Export is validated against the official QDA-XML schema in the test suite.
- Positions are written in Unicode code points as the standard requires, so text with emoji or rare Chinese characters stays aligned; Windows line endings and byte-order marks are handled, including ATLAS.ti's way of counting them.
- Import was tested with real exports from MAXQDA 2020 and ATLAS.ti 26 published on Zenodo (every coded passage lands on the right text). What cannot be imported (audio, video, images, sets) is listed after import.

## FAQ

**Is there a free alternative to NVivo?**
Yes. Qualsmith is free and open source (GPL-3.0) and covers what most theses need: importing transcripts, coding, a nested codebook, memos, cases and attributes, retrieving coded passages, frequencies, matrices, coder agreement and exporting quotes. Projects can be moved to and from NVivo with REFI-QDA files.

**Does it work on a Mac with Apple silicon?**
Yes, natively, and on Intel Macs and Windows.

**How do I do thematic analysis in Qualsmith?**
Import your transcripts, read and code them (create codes as you go, or start from a codebook), write memos about patterns, group codes under broader themes by dragging them in the code tree, and use **Coded passages** to review everything under a theme. **Frequencies** and **Matrix** show how many participants, and which groups, mention each theme.

**How do I calculate inter-coder reliability (Cohen's kappa)?**
Add a second coder ("Coding as…" at the top), let them code the same documents under their own name ("Only mine" is ticked for them, so they do not see your codes), then open **Analysis → Agreement**. Qualsmith reports kappa for each code, computed on characters as in NVivo, with the counts behind it.

**Can AI code my interviews?**
An AI assistant can suggest codings through MCP, but you decide: each suggestion shows the quote and a reason, and counts only after you accept it. Turn AI access on only if your ethics approval and consent allow the text to be processed by the AI service you use.

**Is my data uploaded anywhere?**
No. Qualsmith runs on your computer and does not send your data anywhere. Only if you connect an AI assistant and switch on AI access for a project can that assistant read the project.

**How do I cite Qualsmith?**
Use the metadata in [CITATION.cff](CITATION.cff) (GitHub shows a "Cite this repository" button).

## Build from source

Requirements: Node.js 22.18 or newer; for the desktop app also Rust (stable).

```bash
git clone https://github.com/will21133/qualsmith.git
cd qualsmith
npm install
npm test          # model, analysis, kappa, REFI-QDA (schema + real files), file formats, HTTP service, a full MCP session
npm run app       # opens Qualsmith in your browser at http://127.0.0.1:5588
npm run desktop   # macOS app and disk image
npm run desktop:win   # Windows installer (run on Windows)
```

Project layout: `core/` project model, coding operations, analysis, REFI-QDA (pure TypeScript); `app/` local service, file import and export; `mcp/` MCP server; `web/` React interface; `src-tauri/` desktop shell.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Contributing

Bug reports and feature requests are welcome in [Issues](https://github.com/will21133/qualsmith/issues). If a REFI-QDA file from another program does not import correctly, please say which program and version made it. Pull requests should keep `npm test` and `npm run typecheck` passing.

## Citing Qualsmith

If Qualsmith helped your work, you can cite it using the metadata in [CITATION.cff](CITATION.cff).

## License

[GNU General Public License v3.0 or later](LICENSE). Third-party components are listed in the desktop app under `resources/licenses`. The REFI-QDA schemas and the MAXQDA test project in `tests/fixtures/refi` keep their own licences (see the README there).
