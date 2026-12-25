/**
 * Obsidian-Style Markdown & Macro Parser for Shed Engine
 *
 * Lightweight, zero-dependency AST parser supporting:
 * - YAML Frontmatter (scalars, inline arrays, multi-line lists, numbers, booleans)
 * - Obsidian Comments: %%hidden comment%%
 * - Headings: # .. ###### + Setext (=== / ---) + Heading Slugs
 * - All Obsidian & Jazz Callouts: > [!NOTE], [!TIP], [!CHORD], [!WARNING], [!IMPORTANT],
 *   [!QUOTE], [!INFO], [!TODO], [!EXAMPLE], [!SUCCESS], [!QUESTION], [!DANGER], [!EXERCISE], etc.
 *   including collapsible flags (+ / -) and recursive inner blocks
 * - Tables: | Header | Header | with :---: alignment and inline formatting
 * - Nested Lists: Bullets, Ordered (continuous numbering across sub-lists), Interactive Tasks (- [ ] / - [x])
 * - Fenced Code & Chord Blocks: ```chord / ```progression / ```lang / ~~~lang
 * - Note Embeds / Transclusions: ![[Note Title]] and ![[Note Title#Section]]
 * - WikiLinks: [[Target Note]], [[Target#Heading|Alias]], and #tags
 * - Macros: {{toc}} / [TOC], {{date}}, {{time}}, {{title}}, {{song}}, {{bpm: 120}},
 *   {{key: Bb}}, {{keys: C, F, Bb}}, {{chord: Cmaj7}}, {{progression: ...}},
 *   {{exercise: ...}}, {{badge: TEXT | tone}}, {{kbd: Key}}, {{prop: field}}, {{callout: ...}}
 * - Inline Formatting: escapes, nested bold/italic/strikethrough/highlight (==text==),
 *   inline code, <kbd>, footnotes [^1], web links, and bare autolinks
 */

export type CalloutType =
  | 'NOTE'
  | 'ABSTRACT'
  | 'SUMMARY'
  | 'TLDR'
  | 'INFO'
  | 'TODO'
  | 'TIP'
  | 'HINT'
  | 'IMPORTANT'
  | 'SUCCESS'
  | 'CHECK'
  | 'DONE'
  | 'QUESTION'
  | 'HELP'
  | 'FAQ'
  | 'WARNING'
  | 'CAUTION'
  | 'ATTENTION'
  | 'FAILURE'
  | 'FAIL'
  | 'MISSING'
  | 'DANGER'
  | 'ERROR'
  | 'BUG'
  | 'EXAMPLE'
  | 'QUOTE'
  | 'CITE'
  | 'CHORD'
  | 'HARMONY'
  | 'SOLO'
  | 'COMPING'
  | 'EXERCISE'
  | 'PRACTICE'
  | 'LYRIC'
  | 'TRANSCRIPTION';

export type InlineTokenType =
  | 'text'
  | 'bold'
  | 'italic'
  | 'bolditalic'
  | 'code'
  | 'strikethrough'
  | 'highlight'
  | 'kbd'
  | 'wikilink'
  | 'embed'
  | 'tag'
  | 'link'
  | 'footnoteRef'
  | 'macro';

export interface InlineToken {
  type: InlineTokenType;
  text: string;
  target?: string; // WikiLink target, URL, footnote id, or macro argument
  alias?: string; // WikiLink alias or macro secondary parameter
  section?: string; // WikiLink #Heading section
  macroName?: string; // Normalized macro name (date, bpm, chord, key, song, badge, etc.)
  children?: InlineToken[]; // Nested inline tokens for bold/italic/highlight/strikethrough
}

export interface ListItemToken {
  text: string;
  isTask: boolean;
  checked?: boolean;
  index?: number;
  indent: number; // Nesting depth (0, 1, 2...)
  ordered: boolean;
  lineIndex: number; // 0-based line index inside the body for interactive task toggling
}

export type TableAlign = 'left' | 'center' | 'right';

export interface TocHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  slug: string;
}

export interface FootnoteItem {
  id: string;
  text: string;
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string; slug: string }
  | {
      type: 'callout';
      calloutType: CalloutType;
      title: string;
      content: string;
      blocks: MarkdownBlock[];
      collapsible: boolean;
      defaultOpen: boolean;
    }
  | { type: 'code'; language: string; code: string }
  | { type: 'table'; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; items: ListItemToken[] }
  | { type: 'quote'; text: string; blocks: MarkdownBlock[] }
  | { type: 'embed'; target: string; section?: string; alias?: string }
  | { type: 'image'; alt: string; url: string }
  | { type: 'toc'; headings: TocHeading[] }
  | {
      type: 'macroBlock';
      macroName: 'keys' | 'exercise' | 'progression' | 'song' | 'bpm';
      arg: string;
      raw: string;
    }
  | { type: 'divider' }
  | { type: 'paragraph'; text: string };

export interface ParsedMarkdownDocument {
  frontmatter: Record<string, any>;
  body: string;
  blocks: MarkdownBlock[];
  headings: TocHeading[];
  footnotes: FootnoteItem[];
}

const KNOWN_CALLOUT_TYPES = new Set<string>([
  'NOTE',
  'ABSTRACT',
  'SUMMARY',
  'TLDR',
  'INFO',
  'TODO',
  'TIP',
  'HINT',
  'IMPORTANT',
  'SUCCESS',
  'CHECK',
  'DONE',
  'QUESTION',
  'HELP',
  'FAQ',
  'WARNING',
  'CAUTION',
  'ATTENTION',
  'FAILURE',
  'FAIL',
  'MISSING',
  'DANGER',
  'ERROR',
  'BUG',
  'EXAMPLE',
  'QUOTE',
  'CITE',
  'CHORD',
  'HARMONY',
  'SOLO',
  'COMPING',
  'EXERCISE',
  'PRACTICE',
  'LYRIC',
  'TRANSCRIPTION',
]);

/**
 * Generate a URL/safe slug from note title or heading
 */
export function generateSlug(title: string): string {
  return (title || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Strip Obsidian comments (%% ... %%) outside of fenced code blocks and inline code.
 */
export function stripObsidianComments(markdown: string): string {
  const safe = markdown || '';
  const lines = safe.split('\n');
  let inFence = false;
  let fenceChar = '';

  const processedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const marker = trimmed.slice(0, 3);
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      return line;
    }
    if (inFence) return line;
    // Remove single-line %%comment%% outside inline backticks
    return line.replace(/%%[^%\n]*%%/g, '');
  });

  // Remove multi-line %% ... %% blocks outside fenced blocks
  const joined = processedLines.join('\n');
  // Protect fenced code blocks before stripping multi-line %% blocks
  const fencedSegments: string[] = [];
  const placeholderText = joined.replace(/(^|\n)(```|~~~)[\s\S]*?\n\2[^\n]*/g, (match) => {
    const idx = fencedSegments.length;
    fencedSegments.push(match);
    return `\n__SHED_FENCE_${idx}__`;
  });

  const stripped = placeholderText.replace(/%%[\s\S]*?%%/g, (m) => m.replace(/[^\n]/g, ''));
  return stripped.replace(/__SHED_FENCE_(\d+)__/g, (_, idx) => fencedSegments[Number(idx)] || '');
}

/**
 * Parse YAML-style Frontmatter at the top of markdown
 */
export function extractFrontmatter(markdown: string): {
  frontmatter: Record<string, any>;
  body: string;
} {
  const frontmatter: Record<string, any> = {};
  const raw = markdown || '';
  const normalized = raw.replace(/\r\n/g, '\n');
  const trimmedStart = normalized.replace(/^\uFEFF/, '').trimStart();

  if (!trimmedStart.startsWith('---')) {
    return { frontmatter, body: normalized };
  }

  // Must be --- followed by newline
  const firstNewline = trimmedStart.indexOf('\n');
  if (firstNewline === -1 || trimmedStart.slice(0, firstNewline).trim() !== '---') {
    return { frontmatter, body: normalized };
  }

  const endMarkerIndex = trimmedStart.indexOf('\n---', firstNewline);
  if (endMarkerIndex === -1) {
    return { frontmatter, body: normalized };
  }

  const rawYaml = trimmedStart.slice(firstNewline + 1, endMarkerIndex);
  const afterEnd = trimmedStart.slice(endMarkerIndex + 4);
  const body = afterEnd.replace(/^\n+/, '');

  const yamlLines = rawYaml.split('\n');
  let currentListKey: string | null = null;

  for (const line of yamlLines) {
    // Multi-line YAML list item: "  - value"
    const listMatch = /^\s*-\s+(.+)$/.exec(line);
    if (listMatch && currentListKey) {
      const itemVal = listMatch[1].trim().replace(/^['"]|['"]$/g, '');
      if (!Array.isArray(frontmatter[currentListKey])) {
        frontmatter[currentListKey] = [];
      }
      if (itemVal) {
        frontmatter[currentListKey].push(itemVal);
      }
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx > 0) {
      const key = line.substring(0, colonIdx).trim();
      let val = line.substring(colonIdx + 1).trim();

      if (!val) {
        // Expecting multi-line list below
        currentListKey = key;
        frontmatter[key] = [];
        continue;
      }

      currentListKey = null;

      if (val.startsWith('[') && val.endsWith(']')) {
        const arr = val
          .slice(1, -1)
          .split(',')
          .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
          .filter(Boolean);
        frontmatter[key] = arr;
      } else if (val === 'true' || val === 'false') {
        frontmatter[key] = val === 'true';
      } else if (/^-?\d+(\.\d+)?$/.test(val)) {
        frontmatter[key] = Number(val);
      } else {
        val = val.replace(/^['"]|['"]$/g, '');
        frontmatter[key] = val;
      }
    }
  }

  return { frontmatter, body };
}

/**
 * Parse WikiLink inner content: "Target Note#Section|Custom Alias"
 */
function parseWikiLinkInner(inner: string): {
  title: string;
  section?: string;
  alias?: string;
} {
  let mainPart = inner.trim();
  let alias: string | undefined;

  const pipeIdx = mainPart.indexOf('|');
  if (pipeIdx !== -1) {
    alias = mainPart.slice(pipeIdx + 1).trim() || undefined;
    mainPart = mainPart.slice(0, pipeIdx).trim();
  }

  let title = mainPart;
  let section: string | undefined;
  const hashIdx = mainPart.indexOf('#');
  if (hashIdx !== -1) {
    title = mainPart.slice(0, hashIdx).trim();
    section = mainPart.slice(hashIdx + 1).trim() || undefined;
  }

  return { title, section, alias };
}

/**
 * Extract all WikiLinks (and embeds ![[...]]) from markdown string:
 * [[Target]], [[Target|Alias]], [[Target#Section|Alias]], ![[Target]]
 */
export function extractWikiLinks(
  content: string
): { raw: string; title: string; alias?: string; section?: string; isEmbed?: boolean }[] {
  const regex = /(!?)\[\[(.*?)\]\]/g;
  const links: {
    raw: string;
    title: string;
    alias?: string;
    section?: string;
    isEmbed?: boolean;
  }[] = [];
  const safeContent = stripObsidianComments(content || '');
  let match: RegExpExecArray | null;

  while ((match = regex.exec(safeContent)) !== null) {
    const isEmbed = match[1] === '!';
    const raw = match[0];
    const inner = match[2].trim();
    if (!inner) continue;

    const { title, section, alias } = parseWikiLinkInner(inner);
    if (!title) continue;

    links.push({
      raw,
      title,
      alias,
      section,
      isEmbed,
    });
  }

  return links;
}

/**
 * Extract all hashtags: #jazz, #bebop (ignoring headings, code blocks, and hex codes)
 */
export function extractTags(content: string): string[] {
  const tagSet = new Set<string>();
  const { body } = extractFrontmatter(stripObsidianComments(content || ''));
  const lines = body.split('\n');
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^#{1,6}\s+/.test(trimmed)) continue;

    // Strip inline code and [[wikilinks#section]] so #section isn't treated as a tag
    const sanitized = line
      .replace(/`[^`]*`/g, ' ')
      .replace(/!?\[\[[^\]]*\]\]/g, ' ');

    const regex = /(?:^|\s)#([a-zA-Z0-9_\-\/]+)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(sanitized)) !== null) {
      const tag = match[1].toLowerCase();
      if (!/^\d+$/.test(tag) && !/^[0-9a-fA-F]{3,6}$/.test(tag)) {
        tagSet.add(tag);
      }
    }
  }

  return Array.from(tagSet);
}

/**
 * Parse macro expression inside {{ ... }}
 */
function parseMacroExpression(rawInner: string): {
  macroName: string;
  arg: string;
  alias?: string;
} {
  const inner = rawInner.trim();
  const colonIdx = inner.indexOf(':');
  if (colonIdx === -1) {
    return { macroName: inner.toLowerCase(), arg: '' };
  }
  const macroName = inner.slice(0, colonIdx).trim().toLowerCase();
  const rest = inner.slice(colonIdx + 1).trim();
  const pipeIdx = rest.indexOf('|');
  if (pipeIdx !== -1) {
    return {
      macroName,
      arg: rest.slice(0, pipeIdx).trim(),
      alias: rest.slice(pipeIdx + 1).trim(),
    };
  }
  return { macroName, arg: rest };
}

/**
 * Parse inline markdown tokens (escapes, WikiLinks, embeds, macros, tags,
 * nested bold/italic/strikethrough/highlight, kbd, code, footnotes, links, autolinks)
 */
export function parseInlineTokens(text: string, depth: number = 0): InlineToken[] {
  const tokens: InlineToken[] = [];
  const safeText = text || '';
  let cursor = 0;
  const len = safeText.length;

  const parseNested = (inner: string): InlineToken[] => {
    if (depth >= 4) return [{ type: 'text', text: inner }];
    return parseInlineTokens(inner, depth + 1);
  };

  while (cursor < len) {
    // 1. Backslash escape: \* \[ \# \` \\ \{
    if (safeText[cursor] === '\\' && cursor + 1 < len) {
      const nextChar = safeText[cursor + 1];
      if ('\\`*_{}[]()#+-.!~=|<>'.includes(nextChar)) {
        tokens.push({ type: 'text', text: nextChar });
        cursor += 2;
        continue;
      }
    }

    // 2. Inline Embed: ![[Target#Section|Alias]]
    if (safeText.startsWith('![[', cursor)) {
      const endIdx = safeText.indexOf(']]', cursor + 3);
      if (endIdx !== -1) {
        const rawInner = safeText.slice(cursor + 3, endIdx).trim();
        const { title, section, alias } = parseWikiLinkInner(rawInner);
        if (title) {
          tokens.push({
            type: 'embed',
            text: alias || (section ? `${title} › ${section}` : title),
            target: title,
            section,
            alias,
          });
          cursor = endIdx + 2;
          continue;
        }
      }
    }

    // 3. Inline Image: ![alt](url) -> treat as link/image reference inline
    if (safeText.startsWith('![', cursor)) {
      const closeBracket = safeText.indexOf(']', cursor + 2);
      if (closeBracket !== -1 && safeText[closeBracket + 1] === '(') {
        const closeParen = safeText.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const alt = safeText.slice(cursor + 2, closeBracket).trim();
          const url = safeText.slice(closeBracket + 2, closeParen).trim();
          tokens.push({
            type: 'link',
            text: alt || url,
            target: url,
          });
          cursor = closeParen + 1;
          continue;
        }
      }
    }

    // 4. WikiLink: [[Target#Section|Alias]] or [[Target]]
    if (safeText.startsWith('[[', cursor)) {
      const endIdx = safeText.indexOf(']]', cursor + 2);
      if (endIdx !== -1) {
        const rawContent = safeText.slice(cursor + 2, endIdx).trim();
        const { title, section, alias } = parseWikiLinkInner(rawContent);
        const display = alias || (section ? `${title} › ${section}` : title);
        tokens.push({
          type: 'wikilink',
          text: display,
          target: title,
          section,
          alias,
        });
        cursor = endIdx + 2;
        continue;
      }
    }

    // 5. Inline Macro: {{macro}} or {{macro: arg | tone}}
    if (safeText.startsWith('{{', cursor)) {
      const endIdx = safeText.indexOf('}}', cursor + 2);
      if (endIdx !== -1) {
        const rawMacro = safeText.slice(cursor + 2, endIdx);
        const { macroName, arg, alias } = parseMacroExpression(rawMacro);
        if (macroName) {
          tokens.push({
            type: 'macro',
            text: arg || macroName,
            macroName,
            target: arg,
            alias,
          });
          cursor = endIdx + 2;
          continue;
        }
      }
    }

    // 6. Footnote reference: [^id]
    if (safeText.startsWith('[^', cursor)) {
      const endIdx = safeText.indexOf(']', cursor + 2);
      if (endIdx !== -1 && endIdx > cursor + 2) {
        const fnId = safeText.slice(cursor + 2, endIdx).trim();
        if (fnId && !/\s/.test(fnId)) {
          tokens.push({
            type: 'footnoteRef',
            text: `[${fnId}]`,
            target: fnId,
          });
          cursor = endIdx + 1;
          continue;
        }
      }
    }

    // 7. Inline Code: ``code`` or `code`
    if (safeText[cursor] === '`') {
      if (safeText.startsWith('``', cursor)) {
        const endIdx = safeText.indexOf('``', cursor + 2);
        if (endIdx !== -1) {
          tokens.push({ type: 'code', text: safeText.slice(cursor + 2, endIdx).trim() });
          cursor = endIdx + 2;
          continue;
        }
      }
      const endIdx = safeText.indexOf('`', cursor + 1);
      if (endIdx !== -1) {
        tokens.push({ type: 'code', text: safeText.slice(cursor + 1, endIdx) });
        cursor = endIdx + 1;
        continue;
      }
    }

    // 8. <kbd>Key</kbd>
    if (safeText.slice(cursor, cursor + 5).toLowerCase() === '<kbd>') {
      const closeIdx = safeText.toLowerCase().indexOf('</kbd>', cursor + 5);
      if (closeIdx !== -1) {
        tokens.push({
          type: 'kbd',
          text: safeText.slice(cursor + 5, closeIdx).trim(),
        });
        cursor = closeIdx + 6;
        continue;
      }
    }

    // 9. Highlight: ==highlighted==
    if (safeText.startsWith('==', cursor)) {
      const endIdx = safeText.indexOf('==', cursor + 2);
      if (endIdx !== -1 && endIdx > cursor + 2) {
        const inner = safeText.slice(cursor + 2, endIdx);
        tokens.push({
          type: 'highlight',
          text: inner,
          children: parseNested(inner),
        });
        cursor = endIdx + 2;
        continue;
      }
    }

    // 10. Strikethrough: ~~deleted~~
    if (safeText.startsWith('~~', cursor)) {
      const endIdx = safeText.indexOf('~~', cursor + 2);
      if (endIdx !== -1 && endIdx > cursor + 2) {
        const inner = safeText.slice(cursor + 2, endIdx);
        tokens.push({
          type: 'strikethrough',
          text: inner,
          children: parseNested(inner),
        });
        cursor = endIdx + 2;
        continue;
      }
    }

    // 11. Bold + Italic: ***text*** or ___text___
    if (safeText.startsWith('***', cursor) || safeText.startsWith('___', cursor)) {
      const marker = safeText.slice(cursor, cursor + 3);
      const endIdx = safeText.indexOf(marker, cursor + 3);
      if (endIdx !== -1 && endIdx > cursor + 3) {
        const inner = safeText.slice(cursor + 3, endIdx);
        tokens.push({
          type: 'bolditalic',
          text: inner,
          children: parseNested(inner),
        });
        cursor = endIdx + 3;
        continue;
      }
    }

    // 12. Bold: **bold** or __bold__
    if (safeText.startsWith('**', cursor) || safeText.startsWith('__', cursor)) {
      const marker = safeText.slice(cursor, cursor + 2);
      const singleCh = marker[0];
      let endIdx = safeText.indexOf(marker, cursor + 2);
      if (endIdx !== -1 && endIdx > cursor + 2) {
        // Handle nested italic ending with *** / ___ (e.g. **bold *inner***)
        if (safeText[endIdx + 2] === singleCh) {
          const candidateInner = safeText.slice(cursor + 2, endIdx);
          const singleCount = candidateInner.split(singleCh).length - 1;
          if (singleCount % 2 === 1) {
            endIdx += 1;
          }
        }
        const inner = safeText.slice(cursor + 2, endIdx);
        tokens.push({
          type: 'bold',
          text: inner,
          children: parseNested(inner),
        });
        cursor = endIdx + 2;
        continue;
      }
    }

    // 13. Italic: *italic* or _italic_ (underscore only when not mid-identifier)
    if (
      (safeText[cursor] === '*' || safeText[cursor] === '_') &&
      !safeText.startsWith('**', cursor) &&
      !safeText.startsWith('__', cursor)
    ) {
      const marker = safeText[cursor];
      const prevChar = cursor > 0 ? safeText[cursor - 1] : '';
      const nextChar = cursor + 1 < len ? safeText[cursor + 1] : '';
      const isWordInternalUnderscore = marker === '_' && /[a-zA-Z0-9]/.test(prevChar);

      if (!isWordInternalUnderscore && nextChar && !/\s/.test(nextChar)) {
        const endIdx = safeText.indexOf(marker, cursor + 1);
        if (endIdx !== -1 && endIdx > cursor + 1) {
          const charBeforeEnd = safeText[endIdx - 1];
          const charAfterEnd = endIdx + 1 < len ? safeText[endIdx + 1] : '';
          const isValidEnd =
            !/\s/.test(charBeforeEnd) &&
            !(marker === '_' && /[a-zA-Z0-9]/.test(charAfterEnd));

          if (isValidEnd) {
            const inner = safeText.slice(cursor + 1, endIdx);
            tokens.push({
              type: 'italic',
              text: inner,
              children: parseNested(inner),
            });
            cursor = endIdx + 1;
            continue;
          }
        }
      }
    }

    // 14. Hashtag: #tag (preceded by start or whitespace)
    if (safeText[cursor] === '#' && (cursor === 0 || /\s/.test(safeText[cursor - 1]))) {
      const rest = safeText.slice(cursor + 1);
      const match = /^([a-zA-Z0-9_\-\/]+)/.exec(rest);
      if (match && !/^\d+$/.test(match[1]) && !/^[0-9a-fA-F]{3,6}$/.test(match[1])) {
        const tagName = match[1];
        tokens.push({
          type: 'tag',
          text: '#' + tagName,
          target: tagName.toLowerCase(),
        });
        cursor += 1 + tagName.length;
        continue;
      }
    }

    // 15. Web link: [title](url)
    if (safeText[cursor] === '[') {
      const closeBracket = safeText.indexOf(']', cursor + 1);
      if (closeBracket !== -1 && safeText[closeBracket + 1] === '(') {
        const closeParen = safeText.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const title = safeText.slice(cursor + 1, closeBracket);
          const url = safeText.slice(closeBracket + 2, closeParen).trim();
          tokens.push({
            type: 'link',
            text: title,
            target: url,
          });
          cursor = closeParen + 1;
          continue;
        }
      }
    }

    // 16. Bare URL autolink: https://... or http://...
    if (safeText.startsWith('https://', cursor) || safeText.startsWith('http://', cursor)) {
      const urlMatch = /^(https?:\/\/[^\s<>\)\]]+)/.exec(safeText.slice(cursor));
      if (urlMatch) {
        const rawUrl = urlMatch[1].replace(/[.,;:!?]+$/, '');
        tokens.push({
          type: 'link',
          text: rawUrl,
          target: rawUrl,
        });
        cursor += rawUrl.length;
        continue;
      }
    }

    // 17. Accumulate plain text until next special token
    let nextSpecial = len;
    const triggers = ['\\', '!', '[', '{', '`', '<', '=', '~', '*', '_', '#', 'h'];
    for (const ch of triggers) {
      let searchFrom = cursor + 1;
      const idx = safeText.indexOf(ch, searchFrom);
      if (idx !== -1 && idx < nextSpecial) {
        if (ch === 'h' && !safeText.startsWith('http://', idx) && !safeText.startsWith('https://', idx)) {
          continue;
        }
        nextSpecial = idx;
      }
    }

    if (nextSpecial > cursor) {
      tokens.push({
        type: 'text',
        text: safeText.slice(cursor, nextSpecial),
      });
      cursor = nextSpecial;
    } else {
      tokens.push({
        type: 'text',
        text: safeText[cursor],
      });
      cursor++;
    }
  }

  // Merge adjacent plain text tokens
  const merged: InlineToken[] = [];
  for (const t of tokens) {
    if (merged.length > 0 && merged[merged.length - 1].type === 'text' && t.type === 'text') {
      merged[merged.length - 1].text += t.text;
    } else {
      merged.push(t);
    }
  }

  return merged;
}

/**
 * Helper: split a Markdown table row into trimmed cells
 */
function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Helper: detect GFM table separator line like | :--- | :---: | ---: |
 */
function parseTableSeparator(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;

  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(':') && cell.endsWith(':')) {
      alignments.push('center');
    } else if (cell.endsWith(':')) {
      alignments.push('right');
    } else {
      alignments.push('left');
    }
  }
  return alignments;
}

/**
 * Helper: calculate indentation level (2 spaces or 1 tab = 1 indent depth)
 */
function getListIndent(line: string): number {
  let spaces = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === ' ') spaces += 1;
    else if (line[i] === '\t') spaces += 2;
    else break;
  }
  return Math.floor(spaces / 2);
}

function isUnorderedListLine(line: string): boolean {
  return /^\s*[-*+]\s+/.test(line);
}

function isOrderedListLine(line: string): boolean {
  return /^\s*\d+[.)]\s+/.test(line);
}

function isAnyListLine(line: string): boolean {
  return isUnorderedListLine(line) || isOrderedListLine(line);
}

function isDividerLine(trimmed: string): boolean {
  return /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed);
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const headerLine = lines[index].trim();
  const sepLine = lines[index + 1].trim();
  if (!headerLine.includes('|')) return false;
  const alignments = parseTableSeparator(sepLine);
  if (!alignments) return false;
  const headerCells = splitTableRow(headerLine);
  return headerCells.length >= 1 && alignments.length >= 1;
}

/**
 * Parse block-level AST from lines (supports recursive callouts & blockquotes)
 */
function parseLinesToBlocks(
  lines: string[],
  lineOffset: number = 0,
  collectHeadings?: TocHeading[],
  collectFootnotes?: FootnoteItem[]
): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // 1. Blank lines
    if (!trimmed) {
      i++;
      continue;
    }

    // 2. Footnote definition: [^id]: definition text
    const fnMatch = /^\[\^([^\s\]]+)\]:\s*(.+)$/.exec(trimmed);
    if (fnMatch) {
      const fnId = fnMatch[1];
      const fnLines = [fnMatch[2].trim()];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() &&
        /^\s{2,}/.test(lines[i]) &&
        !/^\[\^[^\s\]]+\]:/.test(lines[i].trim())
      ) {
        fnLines.push(lines[i].trim());
        i++;
      }
      if (collectFootnotes) {
        collectFootnotes.push({ id: fnId, text: fnLines.join(' ') });
      }
      continue;
    }

    // 3. Fenced Code / Chord Block: ```lang or ~~~lang
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const fence = trimmed.slice(0, 3);
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: 'code',
        language,
        code: codeLines.join('\n'),
      });
      continue;
    }

    // 4. Table Block
    if (isTableStart(lines, i)) {
      const headers = splitTableRow(lines[i]);
      const alignments = parseTableSeparator(lines[i + 1]) || headers.map(() => 'left' as TableAlign);
      const colCount = Math.max(headers.length, alignments.length);
      const normalizedHeaders = Array.from({ length: colCount }, (_, idx) => headers[idx] || '');
      const normalizedAligns = Array.from(
        { length: colCount },
        (_, idx) => alignments[idx] || 'left'
      );
      const rows: string[][] = [];
      i += 2;

      while (i < lines.length) {
        const rowTrimmed = lines[i].trim();
        if (!rowTrimmed || !rowTrimmed.includes('|')) break;
        const cells = splitTableRow(rowTrimmed);
        rows.push(Array.from({ length: colCount }, (_, idx) => cells[idx] || ''));
        i++;
      }

      blocks.push({
        type: 'table',
        headers: normalizedHeaders,
        alignments: normalizedAligns,
        rows,
      });
      continue;
    }

    // 5. Horizontal Rule: ---, ***, ___
    if (isDividerLine(trimmed)) {
      blocks.push({ type: 'divider' });
      i++;
      continue;
    }

    // 6. ATX Headings: # H1 .. ###### H6
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const text = headingMatch[2].replace(/\s+#+\s*$/, '').trim();
      const slug = generateSlug(text);
      if (collectHeadings) {
        collectHeadings.push({ level, text, slug });
      }
      blocks.push({ type: 'heading', level, text, slug });
      i++;
      continue;
    }

    // 7. Setext Headings (Line followed by === or ---)
    if (
      i + 1 < lines.length &&
      !trimmed.startsWith('>') &&
      !isAnyListLine(rawLine) &&
      /^(=+|-+)\s*$/.test(lines[i + 1].trim()) &&
      lines[i + 1].trim().length >= 2
    ) {
      const isH1 = lines[i + 1].trim().startsWith('=');
      const level = (isH1 ? 1 : 2) as 1 | 2;
      const slug = generateSlug(trimmed);
      if (collectHeadings) {
        collectHeadings.push({ level, text: trimmed, slug });
      }
      blocks.push({ type: 'heading', level, text: trimmed, slug });
      i += 2;
      continue;
    }

    // 8. Standalone Table of Contents Macro: {{toc}}, [TOC], [[_TOC_]]
    if (/^(?:\{\{\s*toc\s*\}\}|\[toc\]|\[\[_toc_\]\])$/i.test(trimmed)) {
      blocks.push({ type: 'toc', headings: [] });
      i++;
      continue;
    }

    // 9. Standalone Block Macros: {{callout: ...}}, {{progression: ...}}, {{keys: ...}}, {{exercise: ...}}, {{song}}, {{bpm: ...}}
    const standaloneMacroMatch = /^\{\{([a-zA-Z0-9_-]+)(?::\s*([\s\S]*?))?\}\}$/.exec(trimmed);
    if (standaloneMacroMatch) {
      const macroName = standaloneMacroMatch[1].toLowerCase();
      const rawArg = (standaloneMacroMatch[2] || '').trim();

      if (macroName === 'callout') {
        const parts = rawArg.split('|').map((p) => p.trim());
        const rawType = (parts[0] || 'NOTE').toUpperCase();
        const calloutType = (
          KNOWN_CALLOUT_TYPES.has(rawType) ? rawType : 'NOTE'
        ) as CalloutType;
        const title = parts[1] || calloutType;
        const bodyContent = parts.slice(2).join(' | ');
        blocks.push({
          type: 'callout',
          calloutType,
          title,
          content: bodyContent,
          blocks: parseLinesToBlocks(bodyContent.split('\n'), lineOffset + i),
          collapsible: false,
          defaultOpen: true,
        });
        i++;
        continue;
      }

      if (macroName === 'progression' || macroName === 'chords') {
        blocks.push({
          type: 'code',
          language: 'chord',
          code: rawArg,
        });
        i++;
        continue;
      }

      if (
        macroName === 'keys' ||
        macroName === 'exercise' ||
        macroName === 'song' ||
        macroName === 'bpm'
      ) {
        blocks.push({
          type: 'macroBlock',
          macroName,
          arg: rawArg,
          raw: trimmed,
        });
        i++;
        continue;
      }
    }

    // 10. Standalone Note Embed: ![[Note Title#Section|Alias]]
    const embedMatch = /^!\[\[([^\]]+)\]\]$/.exec(trimmed);
    if (embedMatch) {
      const { title, section, alias } = parseWikiLinkInner(embedMatch[1]);
      if (title) {
        blocks.push({
          type: 'embed',
          target: title,
          section,
          alias,
        });
        i++;
        continue;
      }
    }

    // 11. Standalone Image: ![alt](url)
    const imageMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imageMatch) {
      blocks.push({
        type: 'image',
        alt: imageMatch[1].trim(),
        url: imageMatch[2].trim(),
      });
      i++;
      continue;
    }

    // 12. Obsidian Callouts: > [!TYPE][+-]? Title
    const calloutHeaderMatch = /^>\s*\[!([a-zA-Z0-9_-]+)\]([+-])?(?:\s+(.*))?$/.exec(trimmed);
    if (calloutHeaderMatch) {
      const rawType = calloutHeaderMatch[1].toUpperCase();
      const calloutType = (
        KNOWN_CALLOUT_TYPES.has(rawType) ? rawType : 'NOTE'
      ) as CalloutType;
      const foldFlag = calloutHeaderMatch[2];
      const collapsible = foldFlag === '+' || foldFlag === '-';
      const defaultOpen = foldFlag !== '-';
      const customTitle = (calloutHeaderMatch[3] || '').trim();

      const contentLines: string[] = [];
      const startLine = i;
      i++;
      while (i < lines.length) {
        const nextTrim = lines[i].trim();
        if (nextTrim.startsWith('>')) {
          contentLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        } else if (!nextTrim) {
          if (i + 1 < lines.length && lines[i + 1].trim().startsWith('>')) {
            contentLines.push('');
            i++;
          } else {
            break;
          }
        } else {
          break;
        }
      }

      const innerContent = contentLines.join('\n').trim();
      const innerBlocks = parseLinesToBlocks(contentLines, lineOffset + startLine + 1);
      blocks.push({
        type: 'callout',
        calloutType,
        title: customTitle || calloutType,
        content: innerContent,
        blocks: innerBlocks,
        collapsible,
        defaultOpen,
      });
      continue;
    }

    // 13. Regular Blockquote: > quote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      const startLine = i;
      while (i < lines.length) {
        const nextTrim = lines[i].trim();
        if (nextTrim.startsWith('>')) {
          // Stop if a new callout starts mid-quote
          if (/^>\s*\[!([a-zA-Z0-9_-]+)\]/.test(nextTrim) && quoteLines.length > 0) {
            break;
          }
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        } else if (!nextTrim) {
          if (
            i + 1 < lines.length &&
            lines[i + 1].trim().startsWith('>') &&
            !/^>\s*\[!([a-zA-Z0-9_-]+)\]/.test(lines[i + 1].trim())
          ) {
            quoteLines.push('');
            i++;
          } else {
            break;
          }
        } else {
          break;
        }
      }
      const innerBlocks = parseLinesToBlocks(quoteLines, lineOffset + startLine);
      blocks.push({
        type: 'quote',
        text: quoteLines.join('\n').trim(),
        blocks: innerBlocks,
      });
      continue;
    }

    // 14. Nested & Mixed Lists (Unordered, Ordered, Task Checklists)
    if (isAnyListLine(rawLine)) {
      const rootOrdered = isOrderedListLine(rawLine);
      const items: ListItemToken[] = [];
      const counters = new Map<number, number>();

      while (i < lines.length) {
        const currLine = lines[i];
        const currTrimmed = currLine.trim();

        if (!currTrimmed) {
          // Continue list across a single blank line only if next line is indented or same list type
          if (i + 1 < lines.length && isAnyListLine(lines[i + 1])) {
            const nextLine = lines[i + 1];
            const nextIndent = getListIndent(nextLine);
            const nextOrdered = isOrderedListLine(nextLine);
            if (nextIndent === 0 && nextOrdered !== rootOrdered) {
              break;
            }
            i++;
            continue;
          }
          break;
        }

        if (isAnyListLine(currLine)) {
          const indent = getListIndent(currLine);
          const ordered = isOrderedListLine(currLine);
          if (items.length > 0 && indent === 0 && ordered !== rootOrdered) {
            break;
          }
          let itemBody = '';

          if (ordered) {
            const ordMatch = /^\s*(\d+)[.)]\s+(.*)$/.exec(currLine);
            const explicitNum = ordMatch ? parseInt(ordMatch[1], 10) : 1;
            const prevCount = counters.get(indent);
            const nextNum = prevCount === undefined ? explicitNum : prevCount + 1;
            counters.set(indent, nextNum);
            // Reset deeper indent counters
            for (const depthKey of Array.from(counters.keys())) {
              if (depthKey > indent) counters.delete(depthKey);
            }
            itemBody = ordMatch ? ordMatch[2].trim() : currTrimmed;

            items.push({
              text: itemBody,
              isTask: false,
              indent,
              ordered: true,
              index: nextNum,
              lineIndex: lineOffset + i,
            });
          } else {
            itemBody = currTrimmed.replace(/^[-*+]\s+/, '');
            const taskMatch = /^\[([ xX\-])\]\s+(.*)$/.exec(itemBody);
            if (taskMatch) {
              items.push({
                text: taskMatch[2],
                isTask: true,
                checked: taskMatch[1].toLowerCase() === 'x',
                indent,
                ordered: false,
                lineIndex: lineOffset + i,
              });
            } else {
              items.push({
                text: itemBody,
                isTask: false,
                indent,
                ordered: false,
                lineIndex: lineOffset + i,
              });
            }
          }
          i++;
          continue;
        }

        // Indented continuation text belonging to previous list item
        if (/^\s{2,}/.test(currLine) && items.length > 0 && !currTrimmed.startsWith('```')) {
          items[items.length - 1].text += ` ${currTrimmed}`;
          i++;
          continue;
        }

        break;
      }

      blocks.push({
        type: 'list',
        ordered: rootOrdered,
        items,
      });
      continue;
    }

    // 15. Paragraph: accumulate lines until blank line or block boundary
    const paraLines: string[] = [];
    while (i < lines.length) {
      const curr = lines[i];
      const currTrim = curr.trim();
      if (!currTrim) break;
      if (
        currTrim.startsWith('#') ||
        currTrim.startsWith('```') ||
        currTrim.startsWith('~~~') ||
        currTrim.startsWith('>') ||
        isAnyListLine(curr) ||
        isDividerLine(currTrim) ||
        isTableStart(lines, i) ||
        /^\[\^[^\s\]]+\]:/.test(currTrim) ||
        /^!\[\[[^\]]+\]\]$/.test(currTrim) ||
        /^(?:\{\{\s*toc\s*\}\}|\[toc\]|\[\[_toc_\]\])$/i.test(currTrim)
      ) {
        break;
      }
      paraLines.push(curr);
      i++;
    }

    if (paraLines.length > 0) {
      blocks.push({
        type: 'paragraph',
        text: paraLines.join('\n'),
      });
    } else {
      i++;
    }
  }

  return blocks;
}

/**
 * Parse a complete markdown document including frontmatter, blocks, headings (for TOC), and footnotes.
 */
export function parseMarkdownDocument(content: string): ParsedMarkdownDocument {
  const { frontmatter, body } = extractFrontmatter(content || '');
  const cleanBody = stripObsidianComments(body);
  const lines = cleanBody.split('\n');
  const headings: TocHeading[] = [];
  const footnotes: FootnoteItem[] = [];

  const blocks = parseLinesToBlocks(lines, 0, headings, footnotes);

  // Hydrate any TOC blocks with the document's collected headings
  for (const block of blocks) {
    if (block.type === 'toc') {
      block.headings = headings;
    }
  }

  return {
    frontmatter,
    body: cleanBody,
    blocks,
    headings,
    footnotes,
  };
}

/**
 * Parse full markdown document into structured blocks (backward-compatible entrypoint)
 */
export function parseMarkdown(content: string): MarkdownBlock[] {
  return parseMarkdownDocument(content).blocks;
}

/**
 * Toggle a task checkbox (- [ ] <-> - [x]) at a given body lineIndex inside full markdown.
 */
export function toggleMarkdownTask(markdown: string, bodyLineIndex: number): string {
  const raw = (markdown || '').replace(/\r\n/g, '\n');
  const { body } = extractFrontmatter(raw);
  const bodyLines = body.split('\n');

  if (bodyLineIndex < 0 || bodyLineIndex >= bodyLines.length) {
    return markdown;
  }

  const targetLine = bodyLines[bodyLineIndex];
  const toggled = targetLine.replace(
    /^(\s*[-*+]\s+\[)([ xX\-])(\]\s+.*)$/,
    (_, prefix, state, suffix) => {
      const nextState = state.toLowerCase() === 'x' ? ' ' : 'x';
      return `${prefix}${nextState}${suffix}`;
    }
  );

  if (toggled === targetLine) return markdown;

  bodyLines[bodyLineIndex] = toggled;
  const trimmedStart = raw.replace(/^\uFEFF/, '').trimStart();
  if (trimmedStart.startsWith('---')) {
    const firstNewline = trimmedStart.indexOf('\n');
    const endMarkerIndex = firstNewline !== -1 ? trimmedStart.indexOf('\n---', firstNewline) : -1;
    if (endMarkerIndex !== -1) {
      const afterEnd = trimmedStart.slice(endMarkerIndex + 4);
      const leadingNewlines = /^(\n*)/.exec(afterEnd)?.[1] || '';
      const frontmatterSection = trimmedStart.slice(0, endMarkerIndex + 4) + leadingNewlines;
      return frontmatterSection + bodyLines.join('\n');
    }
  }
  return bodyLines.join('\n');
}

/**
 * Extract a specific heading section from another note for ![[Note#Section]] embeds.
 */
export function extractSectionFromMarkdown(
  markdown: string,
  headingQuery: string
): string | null {
  const { body } = extractFrontmatter(stripObsidianComments(markdown || ''));
  const lines = body.split('\n');
  const normQuery = generateSlug(headingQuery);
  let captureLevel: number | null = null;
  const captured: string[] = [];

  for (const line of lines) {
    const m = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (m) {
      const level = m[1].length;
      const headingText = m[2].trim();
      if (captureLevel === null) {
        if (generateSlug(headingText) === normQuery || headingText.toLowerCase() === headingQuery.toLowerCase()) {
          captureLevel = level;
          captured.push(line);
        }
        continue;
      } else {
        if (level <= captureLevel) break;
      }
    }
    if (captureLevel !== null) {
      captured.push(line);
    }
  }

  return captured.length > 0 ? captured.join('\n').trim() : null;
}

/**
 * Convert markdown into clean plain-text preview snippet for note cards.
 */
export function stripMarkdownToPlainText(markdown: string): string {
  const { body } = extractFrontmatter(stripObsidianComments(markdown || ''));
  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !/^#{1,6}\s+/.test(l) &&
        !isDividerLine(l) &&
        !l.startsWith('```') &&
        !l.startsWith('~~~') &&
        !/^\{\{\s*toc\s*\}\}$/i.test(l) &&
        !/^\[toc\]$/i.test(l) &&
        !/^>\s*\[![^\]]+\]/.test(l)
    );

  return lines
    .slice(0, 3)
    .join(' ')
    .replace(/!\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\{\{([^}]+)\}\}/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[>*_`~=]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
