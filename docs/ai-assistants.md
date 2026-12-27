# Using Qualsmith with an AI assistant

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
