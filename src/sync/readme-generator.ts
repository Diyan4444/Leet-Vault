import { LeetCodeProblem } from '../shared/types';
import { resolveLanguage } from '../leetcode/language-map';

export interface SolutionRowData {
  number: number;
  name: string;
  filename: string;
  language: string;
  runtime?: string;
  memory?: string;
}

function escapeMarkdownTableCell(value: string): string {
  if (!value) return '';
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export interface RootProblemEntry {
  id: string;
  title: string;
  folder: string;
  difficulty?: string;
  count: number;
}

export interface ParsedSolutionRow {
  name: string;
  filename: string;
  language?: string;
  runtime?: string;
  memory?: string;
}

function unescapeCell(value: string): string {
  return value.replace(/\\\|/g, '|').trim();
}

/** Splits a markdown table row on unescaped pipes. */
function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map(unescapeCell);
}

function isFileReadme(name: string): boolean {
  return name.toLowerCase() === 'readme.md';
}

export interface ProblemReadmeOptions {
  includeRuntime?: boolean;
  includeMemory?: boolean;
  existingContent?: string;
}

export const PROBLEM_SOLUTIONS_START = '<!-- LEETCODE-SOLUTIONS:START -->';
export const PROBLEM_SOLUTIONS_END = '<!-- LEETCODE-SOLUTIONS:END -->';

export class ReadmeGenerator {
  /**
   * Generates or updates the problem-specific README.md.
   * Preserves any manual notes written by the user outside the solutions table,
   * while rendering the structured Solutions table with configurable columns.
   */
  static generateProblemReadme(
    problem: LeetCodeProblem,
    solutions: SolutionRowData[],
    options?: ProblemReadmeOptions
  ): string {
    const includeRuntime = options?.includeRuntime ?? true;
    const includeMemory = options?.includeMemory ?? true;
    const existingContent = options?.existingContent;

    const headers = ['#', 'Solution', 'File', 'Language'];
    if (includeRuntime) headers.push('Runtime');
    if (includeMemory) headers.push('Memory');

    const dividers = headers.map(() => '---');

    let solutionsTable = `## Solutions\n\n`;
    solutionsTable += `| ${headers.join(' | ')} |\n`;
    solutionsTable += `| ${dividers.join(' | ')} |\n`;

    solutions.forEach((sol, idx) => {
      const num = idx + 1;
      const solName = escapeMarkdownTableCell(sol.name || `Solution ${num}`);
      const fileLink = `[${escapeMarkdownTableCell(sol.filename)}](./${sol.filename})`;
      const lang = escapeMarkdownTableCell(sol.language || 'Unknown');

      const row = [String(num), solName, fileLink, lang];
      if (includeRuntime) {
        row.push(escapeMarkdownTableCell(sol.runtime || '-'));
      }
      if (includeMemory) {
        row.push(escapeMarkdownTableCell(sol.memory || '-'));
      }
      solutionsTable += `| ${row.join(' | ')} |\n`;
    });

    const markerBlock = `${PROBLEM_SOLUTIONS_START}\n${solutionsTable}\n${PROBLEM_SOLUTIONS_END}`;

    if (existingContent && existingContent.trim()) {
      // 1. If explicit solution markers exist in the document, replace only that section
      if (
        existingContent.includes(PROBLEM_SOLUTIONS_START) &&
        existingContent.includes(PROBLEM_SOLUTIONS_END)
      ) {
        const regex = new RegExp(`${PROBLEM_SOLUTIONS_START}[\\s\\S]*?${PROBLEM_SOLUTIONS_END}`, 'm');
        return existingContent.replace(regex, markerBlock);
      }

      // 2. If no markers exist but ## Solutions exists, preserve content before and after the table
      const solutionsHeaderRegex = /##\s*Solutions/i;
      const match = solutionsHeaderRegex.exec(existingContent);
      if (match) {
        const preamble = existingContent.slice(0, match.index).trimEnd();
        const afterSolutionsHeader = existingContent.slice(match.index);

        // Find end of old solutions table (scan past markdown table rows)
        const lines = afterSolutionsHeader.split('\n');
        let pastTableIndex = -1;
        let seenTable = false;

        for (let i = 0; i < lines.length; i++) {
          const trimmed = lines[i].trim();
          if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
            seenTable = true;
          } else if (seenTable && trimmed !== '') {
            pastTableIndex = i;
            break;
          }
        }

        let userNotes = '';
        if (pastTableIndex !== -1) {
          const remainingLines = lines.slice(pastTableIndex);
          userNotes = remainingLines.join('\n').replace(/<!-- Generated automatically by Leet-Vault -->/g, '').replace(/<!-- Generated automatically by Leet=Github -->/g, '').trim();
        }

        let result = preamble ? `${preamble}\n\n${markerBlock}` : markerBlock;
        if (userNotes) {
          result += `\n\n${userNotes}`;
        }
        result += `\n\n<!-- Generated automatically by Leet-Vault -->\n`;
        return result;
      }

      // 3. Fallback: preserve existing content as manual notes
      const cleaned = existingContent.replace(/<!-- Generated automatically by Leet-Vault -->/g, '').replace(/<!-- Generated automatically by Leet=Github -->/g, '').trim();
      return `${cleaned}\n\n${markerBlock}\n\n<!-- Generated automatically by Leet-Vault -->\n`;
    }

    // Fresh README generation
    const diffBadge = problem.difficulty
      ? `- **Difficulty:** ${escapeMarkdownTableCell(problem.difficulty)}\n`
      : '';
    const tagsLine = problem.tags && problem.tags.length > 0
      ? `- **Tags:** ${problem.tags.map((t) => `\`${escapeMarkdownTableCell(t)}\``).join(', ')}\n`
      : '';

    let md = `# ${problem.id ? `${escapeMarkdownTableCell(problem.id)}. ` : ''}${problem.title}\n\n`;
    md += diffBadge;
    md += `- **LeetCode Link:** [${escapeMarkdownTableCell(problem.title)}](${problem.url})\n`;
    md += tagsLine;
    md += `\n${markerBlock}\n\n<!-- Generated automatically by Leet-Vault -->\n`;
    return md;
  }

  /**
   * Updates root repository README.md by preserving existing contents
   * and updating the designated `<!-- LEETCODE-SYNC:START --> ... <!-- LEETCODE-SYNC:END -->` marker section.
   */
  static updateRootReadmeContent(
    currentContent: string,
    problemList: RootProblemEntry[]
  ): string {
    const startTag = '<!-- LEETCODE-SYNC:START -->';
    const endTag = '<!-- LEETCODE-SYNC:END -->';

    const sorted = [...problemList].sort((a, b) => {
      const numA = parseInt(a.id, 10);
      const numB = parseInt(b.id, 10);
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      return a.id.localeCompare(b.id);
    });

    const totalSolutions = sorted.reduce((acc, p) => acc + p.count, 0);

    let tableSection = `${startTag}\n`;
    tableSection += `### Synced Problems Overview\n\n`;
    tableSection += `- **Problems Solved:** ${sorted.length}\n`;
    tableSection += `- **Total Solutions:** ${totalSolutions}\n\n`;
    tableSection += `| # | Problem | Difficulty | Solutions |\n`;
    tableSection += `|---|---|---|---|\n`;

    for (const p of sorted) {
      const link = `[${escapeMarkdownTableCell(p.title)}](./${p.folder})`;
      const diff = escapeMarkdownTableCell(p.difficulty || '-');
      tableSection += `| ${escapeMarkdownTableCell(p.id)} | ${link} | ${diff} | ${p.count} |\n`;
    }
    tableSection += `\n${endTag}`;

    if (currentContent.includes(startTag) && currentContent.includes(endTag)) {
      const regex = new RegExp(`${startTag}[\\s\\S]*?${endTag}`, 'm');
      return currentContent.replace(regex, tableSection);
    }

    // If marker tags not present, append to existing content
    if (currentContent.trim()) {
      return `${currentContent.trim()}\n\n${tableSection}\n`;
    }

    return `# LeetCode Solutions\n\n${tableSection}\n`;
  }

  /**
   * Reads the Leet-Vault solutions table of an existing problem README so that
   * names, runtime and memory of older solutions survive a rebuild.
   */
  static parseProblemReadmeRows(content: string | undefined): ParsedSolutionRow[] {
    if (!content) return [];
    let section = content;
    const start = content.indexOf(PROBLEM_SOLUTIONS_START);
    const end = content.indexOf(PROBLEM_SOLUTIONS_END);
    if (start !== -1 && end > start) {
      section = content.slice(start, end);
    }

    const lines = section.split(/\r?\n/).map((l) => l.trim());
    const headerIdx = lines.findIndex((l) => l.startsWith('|') && /\|\s*File\s*\|/i.test(l));
    if (headerIdx === -1) return [];

    const headers = splitRow(lines[headerIdx]).map((h) => h.toLowerCase());
    const col = (name: string) => headers.indexOf(name);
    const iName = col('solution');
    const iFile = col('file');
    const iLang = col('language');
    const iRuntime = col('runtime');
    const iMemory = col('memory');

    const rows: ParsedSolutionRow[] = [];
    for (let i = headerIdx + 2; i < lines.length; i++) {
      const line = lines[i];
      if (!line.startsWith('|')) break;
      const cells = splitRow(line);
      const fileCell = cells[iFile] || '';
      const link = fileCell.match(/\]\(\.\/([^)]+)\)/);
      const filename = link ? decodeURIComponent(link[1]) : fileCell.replace(/^\[|\]$/g, '');
      if (!filename) continue;
      const clean = (v?: string) => (v && v !== '-' ? v : undefined);
      rows.push({
        filename,
        name: clean(cells[iName]) || filename.replace(/\.[^/.]+$/, ''),
        language: iLang >= 0 ? clean(cells[iLang]) : undefined,
        runtime: iRuntime >= 0 ? clean(cells[iRuntime]) : undefined,
        memory: iMemory >= 0 ? clean(cells[iMemory]) : undefined,
      });
    }
    return rows;
  }

  /**
   * Builds the solutions table rows from the files actually present in the folder.
   * Order: rows already in the README (in their order), then untracked files by name,
   * then the newly saved solution. Numbering is always 1..N.
   */
  static buildSolutionRows(
    folderFileNames: string[],
    existingRows: ParsedSolutionRow[],
    current: { filename: string; name: string; language: string; runtime?: string; memory?: string },
    languageOf: (filename: string) => string
  ): SolutionRowData[] {
    const present = new Set(folderFileNames.filter((n) => !isFileReadme(n)).map((n) => n.toLowerCase()));
    present.add(current.filename.toLowerCase());

    const ordered: ParsedSolutionRow[] = [];
    const seen = new Set<string>();
    for (const row of existingRows) {
      const key = row.filename.toLowerCase();
      if (!present.has(key) || seen.has(key)) continue;
      seen.add(key);
      ordered.push(row);
    }
    for (const name of [...folderFileNames].sort((a, b) => a.localeCompare(b))) {
      const key = name.toLowerCase();
      if (isFileReadme(name) || seen.has(key) || key === current.filename.toLowerCase()) continue;
      seen.add(key);
      ordered.push({ filename: name, name: name.replace(/\.[^/.]+$/, '').replace(/-/g, ' ') });
    }

    const currentKey = current.filename.toLowerCase();
    const currentRow: ParsedSolutionRow = { ...current };
    const existingIndex = ordered.findIndex((r) => r.filename.toLowerCase() === currentKey);
    if (existingIndex >= 0) {
      ordered[existingIndex] = currentRow; // replaced file keeps its position
    } else {
      ordered.push(currentRow);
    }

    return ordered.map((row, idx) => ({
      number: idx + 1,
      name: row.name,
      filename: row.filename,
      language: row.language || languageOf(row.filename),
      runtime: row.runtime,
      memory: row.memory,
    }));
  }

  /** Parses the problem rows of the root README overview table. */
  static parseRootReadmeRows(content: string): Map<string, RootProblemEntry> {
    const map = new Map<string, RootProblemEntry>();
    const rowRegex = /^\|\s*([^|]+?)\s*\|\s*\[([^\]]+)\]\(\.\/([^)]+)\)\s*\|\s*([^|]*?)\s*\|\s*(\d+)\s*\|\s*$/gm;
    let match: RegExpExecArray | null;
    while ((match = rowRegex.exec(content)) !== null) {
      const id = match[1].trim();
      if (id === '#' || /^-+$/.test(id)) continue;
      map.set(id, {
        id,
        title: match[2].trim(),
        folder: match[3].trim(),
        difficulty: match[4].trim() && match[4].trim() !== '-' ? match[4].trim() : undefined,
        count: parseInt(match[5], 10) || 1,
      });
    }
    return map;
  }
}
