/**
 * VintageMarkdown — Editorial Markdown & Macro Renderer
 *
 * Tailored for the 1959 Blue Note LP & Aged Manuscript aesthetic:
 * - Zero border radius, theme tokens only, RN-safe Text/View nesting
 * - Editorial H1-H6 hierarchy with Blue Note rules
 * - All Obsidian & Jazz Callouts (collapsible + / - and nested blocks)
 * - GFM Tables with column alignment and horizontal scroll
 * - Interactive task checklists (- [ ] / - [x]) with haptic toggle
 * - Continuous nested ordered/unordered lists
 * - Chord charts with barline highlighting & 1-tap Copy
 * - Code blocks with language header & 1-tap Copy
 * - Embedded notes (![[Note]] / ![[Note#Section]])
 * - Live Shed Engine & Obsidian macros ({{toc}}, {{song}}, {{bpm}}, {{keys}}, {{exercise}}, {{chord}}, {{date}}, etc.)
 * - Footnotes, highlights (==text==), <kbd>, and [[WikiLinks]] / #tags
 */
import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Image,
  StyleSheet,
  ViewStyle,
  Linking,
  Platform,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../../theme/ThemeContext';
import {
  parseMarkdownDocument,
  parseInlineTokens,
  extractSectionFromMarkdown,
  MarkdownBlock,
  InlineToken,
  CalloutType,
  TocHeading,
} from '../../services/markdownParser';
import { KnowledgeNote } from '../../types/knowledge';
import { ActiveStandard, CIRCLE_OF_FIFTHS, Exercise } from '../../types/models';
import { StampBadge } from '../StampBadge';
import { StampButton } from '../StampButton';
import { formatDateStamp, formatTimeOfDay } from '../../utils/format';

export interface VintageMarkdownProps {
  content: string;
  noteTitle?: string;
  allNotes?: KnowledgeNote[];
  exercises?: Exercise[];
  activeStandard?: ActiveStandard | null;
  onPressWikiLink?: (targetTitle: string) => void;
  onPressTag?: (tag: string) => void;
  onToggleTask?: (bodyLineIndex: number) => void;
  onStartExercise?: (exerciseId: string) => void;
  embedDepth?: number;
  style?: ViewStyle;
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.focus();
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch {}
  }
  return false;
}

function normalizeMatch(str: string): string {
  return (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isChordLanguage(lang: string, code: string): boolean {
  const l = (lang || '').toLowerCase();
  if (['chord', 'chords', 'progression', 'changes', 'lead'].includes(l)) return true;
  if (l && !['text', 'txt', ''].includes(l)) return false;
  return (
    code.includes('|') &&
    (/\b[A-G](?:#|b)?(?:maj|min|m|dim|aug|sus|add|alt)?\d*/.test(code) || code.includes('°'))
  );
}

interface CalloutMeta {
  stamp: string;
  glyph: string;
  tone: 'primary' | 'secondary' | 'tertiary' | 'olive' | 'ink';
}

function getCalloutMeta(type: CalloutType): CalloutMeta {
  switch (type) {
    case 'TIP':
    case 'HINT':
      return { stamp: 'JAZZ TIP', glyph: '◆', tone: 'primary' };
    case 'WARNING':
    case 'CAUTION':
    case 'ATTENTION':
      return { stamp: 'CAUTION', glyph: '!', tone: 'secondary' };
    case 'DANGER':
    case 'ERROR':
    case 'BUG':
    case 'FAILURE':
    case 'FAIL':
    case 'MISSING':
      return { stamp: type, glyph: '✕', tone: 'secondary' };
    case 'CHORD':
    case 'HARMONY':
      return { stamp: type === 'CHORD' ? 'HARMONY' : type, glyph: '♫', tone: 'tertiary' };
    case 'SOLO':
    case 'TRANSCRIPTION':
      return { stamp: type, glyph: '♩', tone: 'primary' };
    case 'COMPING':
      return { stamp: 'COMPING', glyph: '♫', tone: 'tertiary' };
    case 'EXERCISE':
    case 'PRACTICE':
    case 'TODO':
      return { stamp: type, glyph: '▸', tone: 'olive' };
    case 'SUCCESS':
    case 'CHECK':
    case 'DONE':
      return { stamp: type, glyph: '✓', tone: 'olive' };
    case 'QUOTE':
    case 'CITE':
    case 'LYRIC':
      return { stamp: type, glyph: '»', tone: 'olive' };
    case 'IMPORTANT':
      return { stamp: 'CRITICAL', glyph: '★', tone: 'primary' };
    case 'QUESTION':
    case 'HELP':
    case 'FAQ':
      return { stamp: type, glyph: '?', tone: 'tertiary' };
    case 'ABSTRACT':
    case 'SUMMARY':
    case 'TLDR':
    case 'INFO':
    case 'EXAMPLE':
      return { stamp: type, glyph: '•', tone: 'ink' };
    case 'NOTE':
    default:
      return { stamp: 'NOTE', glyph: '▪', tone: 'ink' };
  }
}

/**
 * Collapsible / Static Callout Card
 */
const CalloutCard: React.FC<{
  block: Extract<MarkdownBlock, { type: 'callout' }>;
  renderInnerBlocks: (blocks: MarkdownBlock[], prefix: string) => React.ReactNode;
  blockKey: string;
}> = ({ block, renderInnerBlocks, blockKey }) => {
  const { colors, typography } = useTheme();
  const [isOpen, setIsOpen] = useState(block.defaultOpen);
  const meta = getCalloutMeta(block.calloutType);

  const toneColor =
    meta.tone === 'primary'
      ? colors.primary
      : meta.tone === 'secondary'
      ? colors.secondary
      : meta.tone === 'tertiary'
      ? colors.tertiary
      : meta.tone === 'olive'
      ? colors.olive
      : colors.inkBlack;

  const showCustomTitle =
    Boolean(block.title) && block.title.toUpperCase() !== block.calloutType;

  const headerContent = (
    <View
      style={[
        styles.calloutHeader,
        {
          borderBottomWidth: isOpen ? 1.5 : 0,
          borderBottomColor: toneColor,
          backgroundColor: colors.recessedSurface,
        },
      ]}
    >
      <View style={styles.calloutHeaderLeft}>
        <Text style={[typography.stamp, { color: toneColor }]}>
          {meta.glyph} [ {meta.stamp} ]
        </Text>
        {showCustomTitle ? (
          <Text
            numberOfLines={1}
            style={[typography.heading, styles.calloutTitle, { color: colors.inkBlack }]}
          >
            {block.title}
          </Text>
        ) : null}
      </View>
      {block.collapsible ? (
        <Text style={[typography.stampSmall, { color: toneColor }]}>
          {isOpen ? '▾ HIDE' : '▸ SHOW'}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View
      style={[
        styles.calloutCard,
        {
          borderColor: colors.inkBlack,
          borderLeftColor: toneColor,
          backgroundColor: colors.cardSurface,
        },
      ]}
    >
      {block.collapsible ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Toggle ${meta.stamp} callout`}
          accessibilityState={{ expanded: isOpen }}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setIsOpen((prev) => !prev);
          }}
        >
          {headerContent}
        </Pressable>
      ) : (
        headerContent
      )}

      {isOpen && (
        <View style={styles.calloutBody}>
          {block.blocks.length > 0 ? (
            renderInnerBlocks(block.blocks, `${blockKey}_inner`)
          ) : (
            <Text style={[typography.mono, styles.bodyText, { color: colors.inkBlack }]}>
              {block.content}
            </Text>
          )}
        </View>
      )}
    </View>
  );
};

/**
 * Code & Chord Chart Block with 1-tap Copy & Barline Highlighting
 */
const CodeOrChordCard: React.FC<{
  language: string;
  code: string;
}> = ({ language, code }) => {
  const { colors, typography } = useTheme();
  const [copied, setCopied] = useState(false);
  const isChord = isChordLanguage(language, code);

  const handleCopy = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const renderChordStyledLines = () => {
    const lines = code.split('\n');
    return lines.map((line, lineIdx) => {
      const parts = line.split(/(\||%)/g);
      return (
        <Text
          key={`cl_${lineIdx}`}
          style={[typography.monoBold, styles.codeTextLine, { color: colors.inkBlack }]}
        >
          {parts.map((part, pIdx) => {
            if (part === '|') {
              return (
                <Text key={`p_${pIdx}`} style={{ color: colors.primary }}>
                  |
                </Text>
              );
            }
            if (part === '%') {
              return (
                <Text key={`p_${pIdx}`} style={{ color: colors.tertiary }}>
                  %
                </Text>
              );
            }
            return <Text key={`p_${pIdx}`}>{part}</Text>;
          })}
        </Text>
      );
    });
  };

  return (
    <View
      style={[
        styles.codeBlockCard,
        {
          borderColor: isChord ? colors.tertiary : colors.inkBlack,
          backgroundColor: colors.recessedSurface,
        },
      ]}
    >
      <View
        style={[
          styles.codeBlockHeader,
          {
            borderBottomColor: isChord ? colors.tertiary : colors.inkBlack,
            backgroundColor: colors.cardSurface,
          },
        ]}
      >
        <Text
          style={[
            typography.stampSmall,
            { color: isChord ? colors.tertiary : colors.inkMuted },
          ]}
        >
          {isChord ? '♫ CHORD CHART' : language ? language.toUpperCase() : 'MONO BLOCK'}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy block content"
          onPress={handleCopy}
          style={[
            styles.copyBtn,
            {
              borderColor: copied ? colors.olive : colors.inkBlack,
              backgroundColor: copied ? colors.olive : colors.recessedSurface,
            },
          ]}
        >
          <Text
            style={[
              typography.stampSmall,
              { color: copied ? colors.onAccent : colors.inkBlack },
            ]}
          >
            {copied ? '✓ COPIED' : 'COPY'}
          </Text>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.codeScrollContent}
      >
        {isChord ? (
          <View style={styles.chordLinesWrap}>{renderChordStyledLines()}</View>
        ) : (
          <Text style={[typography.mono, styles.codeText, { color: colors.inkBlack }]}>
            {code}
          </Text>
        )}
      </ScrollView>
    </View>
  );
};

/**
 * Embedded Image Card with Graceful Fallback
 */
const MarkdownImageCard: React.FC<{ alt: string; url: string }> = ({ alt, url }) => {
  const { colors, typography } = useTheme();
  const [failed, setFailed] = useState(false);

  return (
    <View
      style={[
        styles.imageCard,
        { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
      ]}
    >
      {!failed ? (
        <Image
          source={{ uri: url }}
          resizeMode="contain"
          style={styles.imagePreview}
          onError={() => setFailed(true)}
        />
      ) : (
        <Pressable
          accessibilityRole="link"
          onPress={() => Linking.openURL(url)}
          style={styles.imageFallback}
        >
          <Text style={[typography.stamp, { color: colors.primary }]}>
            ↗ OPEN EXTERNAL IMAGE
          </Text>
          <Text style={[typography.mono, { color: colors.inkMuted, fontSize: 11 }]}>
            {url}
          </Text>
        </Pressable>
      )}
      {alt ? (
        <View style={[styles.imageCaption, { borderTopColor: colors.inkBlack }]}>
          <Text style={[typography.stampSmall, { color: colors.inkMuted }]}>{alt}</Text>
        </View>
      ) : null}
    </View>
  );
};

export const VintageMarkdown: React.FC<VintageMarkdownProps> = ({
  content,
  noteTitle,
  allNotes = [],
  exercises = [],
  activeStandard,
  onPressWikiLink,
  onPressTag,
  onToggleTask,
  onStartExercise,
  embedDepth = 0,
  style,
}) => {
  const { colors, typography } = useTheme();

  const parsed = useMemo(() => parseMarkdownDocument(content || ''), [content]);
  const { frontmatter, blocks, footnotes } = parsed;

  const resolveMacroValue = (macroName: string, arg?: string): string => {
    switch (macroName) {
      case 'date':
      case 'today':
        return formatDateStamp(new Date());
      case 'time':
        return formatTimeOfDay(new Date().toISOString());
      case 'title':
        return noteTitle || (typeof frontmatter.title === 'string' ? frontmatter.title : 'Untitled');
      case 'song':
      case 'standard':
        return activeStandard
          ? `${activeStandard.title} (${activeStandard.defaultKey})`
          : arg || 'No active song';
      case 'key':
        return arg || (typeof frontmatter.key === 'string' ? frontmatter.key : activeStandard?.defaultKey || 'C');
      case 'bpm':
      case 'tempo':
        return arg || (frontmatter.bpm ? String(frontmatter.bpm) : '120');
      case 'prop': {
        if (!arg) return '';
        const val = frontmatter[arg];
        if (Array.isArray(val)) return val.join(', ');
        return val !== undefined ? String(val) : '—';
      }
      default:
        return arg || macroName;
    }
  };

  const renderInlineTokensList = (
    tokens: InlineToken[],
    baseTextStyle: any,
    inlineKeyPrefix: string
  ): React.ReactNode => {
    return tokens.map((token: InlineToken, idx: number) => {
      const key = `${inlineKeyPrefix}_${idx}`;

      switch (token.type) {
        case 'wikilink': {
          return (
            <Text
              key={key}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                if (onPressWikiLink && token.target) {
                  onPressWikiLink(token.target);
                }
              }}
              style={[
                typography.monoBold,
                styles.wikiLinkText,
                {
                  color: colors.primary,
                  textDecorationLine: 'underline',
                },
              ]}
            >
              {`[[${token.text}]]`}
            </Text>
          );
        }

        case 'embed': {
          return (
            <Text
              key={key}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                if (onPressWikiLink && token.target) {
                  onPressWikiLink(token.target);
                }
              }}
              style={[
                typography.monoBold,
                styles.wikiLinkText,
                {
                  color: colors.tertiary,
                  textDecorationLine: 'underline',
                },
              ]}
            >
              {`☍ ${token.text}`}
            </Text>
          );
        }

        case 'tag': {
          return (
            <Text
              key={key}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                if (onPressTag && token.target) {
                  onPressTag(token.target);
                }
              }}
              style={[
                typography.stampSmall,
                styles.tagText,
                {
                  color: colors.tertiary,
                  textDecorationLine: onPressTag ? 'underline' : 'none',
                },
              ]}
            >
              {token.text.toUpperCase()}
            </Text>
          );
        }

        case 'bolditalic': {
          const innerStyle = [
            baseTextStyle,
            {
              fontFamily: typography.fontHeading,
              fontWeight: '700' as const,
              fontStyle: 'italic' as const,
              color: colors.inkBlack,
            },
          ];
          return (
            <Text key={key} style={innerStyle}>
              {token.children
                ? renderInlineTokensList(token.children, innerStyle, `${key}_bi`)
                : token.text}
            </Text>
          );
        }

        case 'bold': {
          const innerStyle = [
            baseTextStyle,
            {
              fontFamily: typography.fontHeading,
              fontWeight: '700' as const,
              color: colors.inkBlack,
            },
          ];
          return (
            <Text key={key} style={innerStyle}>
              {token.children
                ? renderInlineTokensList(token.children, innerStyle, `${key}_b`)
                : token.text}
            </Text>
          );
        }

        case 'italic': {
          const innerStyle = [
            baseTextStyle,
            {
              fontStyle: 'italic' as const,
              color: colors.inkBlack,
            },
          ];
          return (
            <Text key={key} style={innerStyle}>
              {token.children
                ? renderInlineTokensList(token.children, innerStyle, `${key}_i`)
                : token.text}
            </Text>
          );
        }

        case 'highlight': {
          const innerStyle = [
            baseTextStyle,
            {
              backgroundColor: colors.tertiary,
              color: colors.onAccent,
            },
          ];
          return (
            <Text key={key} style={innerStyle}>
              {token.children
                ? renderInlineTokensList(token.children, innerStyle, `${key}_hl`)
                : ` ${token.text} `}
            </Text>
          );
        }

        case 'code': {
          return (
            <Text
              key={key}
              style={[
                typography.monoBold,
                styles.inlineCode,
                {
                  backgroundColor: colors.recessedSurface,
                  color: colors.primary,
                },
              ]}
            >
              {` ${token.text} `}
            </Text>
          );
        }

        case 'kbd': {
          return (
            <Text
              key={key}
              style={[
                typography.stampSmall,
                {
                  backgroundColor: colors.recessedSurface,
                  color: colors.inkBlack,
                },
              ]}
            >
              {` [ ${token.text.toUpperCase()} ] `}
            </Text>
          );
        }

        case 'strikethrough': {
          const innerStyle = [
            baseTextStyle,
            {
              textDecorationLine: 'line-through' as const,
              color: colors.inkMuted,
            },
          ];
          return (
            <Text key={key} style={innerStyle}>
              {token.children
                ? renderInlineTokensList(token.children, innerStyle, `${key}_del`)
                : token.text}
            </Text>
          );
        }

        case 'footnoteRef': {
          return (
            <Text
              key={key}
              style={[
                typography.stampSmall,
                { color: colors.primary },
              ]}
            >
              {token.text}
            </Text>
          );
        }

        case 'link': {
          return (
            <Text
              key={key}
              onPress={() => {
                if (token.target) Linking.openURL(token.target);
              }}
              style={[
                baseTextStyle,
                {
                  color: colors.primary,
                  textDecorationLine: 'underline',
                },
              ]}
            >
              {`${token.text} ↗`}
            </Text>
          );
        }

        case 'macro': {
          const name = token.macroName || '';
          const val = resolveMacroValue(name, token.target);

          if (name === 'bpm' || name === 'tempo') {
            return (
              <Text
                key={key}
                style={[
                  typography.stampSmall,
                  { backgroundColor: colors.recessedSurface, color: colors.primary },
                ]}
              >
                {` ♩ ${val} BPM `}
              </Text>
            );
          }
          if (name === 'chord' || name === 'chords') {
            return (
              <Text
                key={key}
                style={[
                  typography.monoBold,
                  { backgroundColor: colors.recessedSurface, color: colors.tertiary },
                ]}
              >
                {` ♫ ${val} `}
              </Text>
            );
          }
          if (name === 'key') {
            return (
              <Text
                key={key}
                style={[
                  typography.stampSmall,
                  { backgroundColor: colors.tertiary, color: colors.onAccent },
                ]}
              >
                {` KEY ${val} `}
              </Text>
            );
          }
          if (name === 'song' || name === 'standard') {
            return (
              <Text
                key={key}
                style={[
                  typography.monoBold,
                  { backgroundColor: colors.recessedSurface, color: colors.primary },
                ]}
              >
                {` ♩ ${val} `}
              </Text>
            );
          }
          if (name === 'badge' || name === 'stamp') {
            const tone = (token.alias || 'primary').toLowerCase();
            const bg =
              tone === 'brass'
                ? colors.tertiary
                : tone === 'olive'
                ? colors.olive
                : tone === 'alert' || tone === 'secondary'
                ? colors.secondary
                : colors.primary;
            const fg = tone === 'alert' || tone === 'secondary' ? colors.onDark : colors.onAccent;
            return (
              <Text
                key={key}
                style={[typography.stampSmall, { backgroundColor: bg, color: fg }]}
              >
                {` ${val.toUpperCase()} `}
              </Text>
            );
          }
          if (name === 'kbd') {
            return (
              <Text
                key={key}
                style={[
                  typography.stampSmall,
                  { backgroundColor: colors.recessedSurface, color: colors.inkBlack },
                ]}
              >
                {` [ ${val.toUpperCase()} ] `}
              </Text>
            );
          }
          return (
            <Text
              key={key}
              style={[
                typography.monoBold,
                { backgroundColor: colors.recessedSurface, color: colors.inkBlack },
              ]}
            >
              {` ${val} `}
            </Text>
          );
        }

        default:
          return (
            <Text key={key} style={baseTextStyle}>
              {token.text}
            </Text>
          );
      }
    });
  };

  const renderInline = (text: string, baseTextStyle: any, keyPrefix: string) => {
    const tokens = parseInlineTokens(text);
    return renderInlineTokensList(tokens, baseTextStyle, keyPrefix);
  };

  const renderTocBlock = (headings: TocHeading[], blockKey: string) => {
    return (
      <View
        key={blockKey}
        style={[
          styles.tocCard,
          { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
        ]}
      >
        <View style={[styles.tocHeader, { borderBottomColor: colors.inkBlack }]}>
          <Text style={[typography.stamp, { color: colors.inkBlack }]}>
            ☰ TABLE OF CONTENTS
          </Text>
          <Text style={[typography.stampSmall, { color: colors.inkMuted }]}>
            {headings.length} SECTIONS
          </Text>
        </View>
        {headings.length === 0 ? (
          <Text style={[typography.mono, styles.tocEmpty, { color: colors.inkMuted }]}>
            No headings found in this note.
          </Text>
        ) : (
          <View style={styles.tocList}>
            {headings.map((h, idx) => (
              <View
                key={`${blockKey}_toc_${idx}`}
                style={[styles.tocItemRow, { marginLeft: Math.max(0, h.level - 1) * 12 }]}
              >
                <Text style={[typography.stampSmall, { color: colors.primary }]}>
                  {h.level === 1 ? '◆' : h.level === 2 ? '▪' : '▸'}
                </Text>
                <Text
                  style={[
                    h.level === 1 ? typography.monoBold : typography.mono,
                    styles.tocItemText,
                    { color: colors.inkBlack },
                  ]}
                >
                  {h.text}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    );
  };

  const renderEmbedBlock = (
    block: Extract<MarkdownBlock, { type: 'embed' }>,
    blockKey: string
  ) => {
    const targetNorm = normalizeMatch(block.target);
    const matched = allNotes.find((n) => {
      const nNorm = normalizeMatch(n.title);
      return nNorm === targetNorm || nNorm.includes(targetNorm) || targetNorm.includes(nNorm);
    });

    if (!matched || embedDepth >= 2) {
      return (
        <Pressable
          key={blockKey}
          accessibilityRole="button"
          accessibilityLabel={`Open or create ${block.target}`}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onPressWikiLink?.(block.target);
          }}
          style={[
            styles.embedMissingCard,
            { borderColor: colors.inkMuted, backgroundColor: colors.recessedSurface },
          ]}
        >
          <Text style={[typography.stampSmall, { color: colors.primary }]}>
            ☍ EMBEDDED NOTE {embedDepth >= 2 ? '(NEST LIMIT)' : '(NOT FOUND)'}
          </Text>
          <Text style={[typography.monoBold, { color: colors.inkBlack }]}>
            ![[{block.alias || block.target}{block.section ? `#${block.section}` : ''}]]
          </Text>
        </Pressable>
      );
    }

    const sectionExcerpt = block.section
      ? extractSectionFromMarkdown(matched.content, block.section)
      : null;
    const rawPreview = sectionExcerpt || matched.content;
    // Limit embedded preview length cleanly
    const previewLines = rawPreview.split('\n').slice(0, 14).join('\n');

    return (
      <View
        key={blockKey}
        style={[
          styles.embedCard,
          { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
        ]}
      >
        <View
          style={[
            styles.embedHeader,
            { borderBottomColor: colors.inkBlack, backgroundColor: colors.cardSurface },
          ]}
        >
          <View style={styles.embedHeaderLeft}>
            <StampBadge label={matched.category || 'THEORY'} type={matched.category as any} />
            <Text
              numberOfLines={1}
              style={[typography.heading, styles.embedTitle, { color: colors.inkBlack }]}
            >
              {block.alias || matched.title}
              {block.section ? ` › ${block.section}` : ''}
            </Text>
          </View>
          {onPressWikiLink ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open embedded note ${matched.title}`}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onPressWikiLink(matched.title);
              }}
              style={[
                styles.embedOpenBtn,
                { borderColor: colors.primary, backgroundColor: colors.recessedSurface },
              ]}
            >
              <Text style={[typography.stampSmall, { color: colors.primary }]}>OPEN →</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.embedBody}>
          <VintageMarkdown
            content={previewLines}
            noteTitle={matched.title}
            allNotes={allNotes}
            exercises={exercises}
            activeStandard={activeStandard}
            onPressWikiLink={onPressWikiLink}
            onPressTag={onPressTag}
            onStartExercise={onStartExercise}
            embedDepth={embedDepth + 1}
          />
        </View>
      </View>
    );
  };

  const renderMacroBlock = (
    block: Extract<MarkdownBlock, { type: 'macroBlock' }>,
    blockKey: string
  ) => {
    if (block.macroName === 'keys') {
      const keysList = block.arg
        ? block.arg
            .split(/[,|\s]+/)
            .map((k) => k.trim())
            .filter(Boolean)
        : CIRCLE_OF_FIFTHS;
      return (
        <View
          key={blockKey}
          style={[
            styles.macroBox,
            { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
          ]}
        >
          <Text style={[typography.stampSmall, styles.macroBoxLabel, { color: colors.inkMuted }]}>
            ♫ KEY MATRIX ({keysList.length})
          </Text>
          <View style={styles.keysStrip}>
            {keysList.map((k, idx) => (
              <View
                key={`${blockKey}_k_${idx}`}
                style={[
                  styles.keyStampBox,
                  { borderColor: colors.inkBlack, backgroundColor: colors.cardSurface },
                ]}
              >
                <Text style={[typography.monoBold, { color: colors.inkBlack, fontSize: 12 }]}>
                  {k}
                </Text>
              </View>
            ))}
          </View>
        </View>
      );
    }

    if (block.macroName === 'exercise') {
      const query = normalizeMatch(block.arg);
      const matchedEx = exercises.find(
        (ex) =>
          ex.id === block.arg ||
          normalizeMatch(ex.title) === query ||
          normalizeMatch(ex.title).includes(query)
      );

      if (!matchedEx) {
        return (
          <View
            key={blockKey}
            style={[
              styles.macroBox,
              { borderColor: colors.inkMuted, backgroundColor: colors.recessedSurface },
            ]}
          >
            <Text style={[typography.stampSmall, { color: colors.inkMuted }]}>
              ▸ LINKED EXERCISE: {block.arg || 'UNSPECIFIED'}
            </Text>
          </View>
        );
      }

      return (
        <View
          key={blockKey}
          style={[
            styles.macroExerciseCard,
            { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
          ]}
        >
          <View style={styles.macroExInfo}>
            <View style={styles.macroExBadges}>
              <StampBadge label={matchedEx.context} type={matchedEx.context} />
              <StampBadge label={matchedEx.category.replace('_', ' ')} type={matchedEx.category} />
            </View>
            <Text style={[typography.heading, { color: colors.inkBlack, marginTop: 4 }]}>
              {matchedEx.title}
            </Text>
            <Text style={[typography.mono, { color: colors.inkMuted, fontSize: 11, marginTop: 2 }]}>
              {matchedEx.durationMinutes} MIN • ♩{matchedEx.currentBpm} BPM
            </Text>
          </View>
          {onStartExercise ? (
            <StampButton
              label="PRACTICE ▶"
              variant="primary"
              size="sm"
              onPress={() => onStartExercise(matchedEx.id)}
            />
          ) : null}
        </View>
      );
    }

    if (block.macroName === 'song') {
      return (
        <View
          key={blockKey}
          style={[
            styles.macroBox,
            { borderColor: colors.tertiary, backgroundColor: colors.recessedSurface },
          ]}
        >
          <Text style={[typography.stampSmall, { color: colors.tertiary }]}>
            ♩ CURRENT SONG IN SHED ENGINE
          </Text>
          <Text style={[typography.heading, { color: colors.inkBlack, marginTop: 4 }]}>
            {activeStandard
              ? `${activeStandard.title} (${activeStandard.defaultKey})`
              : 'No active standard set'}
          </Text>
        </View>
      );
    }

    // bpm macro block
    const bpmVal = resolveMacroValue('bpm', block.arg);
    return (
      <View
        key={blockKey}
        style={[
          styles.macroBox,
          { borderColor: colors.primary, backgroundColor: colors.recessedSurface },
        ]}
      >
        <Text style={[typography.stamp, { color: colors.primary }]}>
          ♩ TARGET TEMPO: {bpmVal} BPM
        </Text>
      </View>
    );
  };

  const renderBlocks = (blockList: MarkdownBlock[], keyPrefix: string): React.ReactNode => {
    return blockList.map((block, blockIdx) => {
      const blockKey = `${keyPrefix}_${blockIdx}`;

      switch (block.type) {
        case 'heading': {
          if (block.level === 1) {
            return (
              <View
                key={blockKey}
                style={[styles.h1Container, { borderBottomColor: colors.primary }]}
              >
                <Text style={[typography.title, styles.h1, { color: colors.inkBlack }]}>
                  {renderInline(block.text, [typography.title, styles.h1, { color: colors.inkBlack }], `${blockKey}_h1`)}
                </Text>
              </View>
            );
          }
          if (block.level === 2) {
            return (
              <View
                key={blockKey}
                style={[styles.h2Container, { borderBottomColor: colors.inkBlack }]}
              >
                <Text style={[typography.heading, styles.h2, { color: colors.inkBlack }]}>
                  {renderInline(block.text, [typography.heading, styles.h2, { color: colors.inkBlack }], `${blockKey}_h2`)}
                </Text>
              </View>
            );
          }
          if (block.level === 3) {
            return (
              <Text
                key={blockKey}
                style={[typography.heading, styles.h3, { color: colors.primary }]}
              >
                ▪ {renderInline(block.text, [typography.heading, styles.h3, { color: colors.primary }], `${blockKey}_h3`)}
              </Text>
            );
          }
          return (
            <Text
              key={blockKey}
              style={[
                typography.stamp,
                styles.h4,
                { color: block.level === 4 ? colors.inkBlack : colors.inkMuted },
              ]}
            >
              ▸ {block.text.toUpperCase()}
            </Text>
          );
        }

        case 'callout': {
          return (
            <CalloutCard
              key={blockKey}
              block={block}
              renderInnerBlocks={renderBlocks}
              blockKey={blockKey}
            />
          );
        }

        case 'code': {
          return <CodeOrChordCard key={blockKey} language={block.language} code={block.code} />;
        }

        case 'table': {
          return (
            <View
              key={blockKey}
              style={[
                styles.tableCard,
                { borderColor: colors.inkBlack, backgroundColor: colors.cardSurface },
              ]}
            >
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.tableInner}>
                  {/* Table Header */}
                  <View
                    style={[
                      styles.tableRow,
                      styles.tableHeaderRow,
                      {
                        backgroundColor: colors.recessedSurface,
                        borderBottomColor: colors.inkBlack,
                      },
                    ]}
                  >
                    {block.headers.map((headerText, cIdx) => {
                      const align = block.alignments[cIdx] || 'left';
                      return (
                        <View
                          key={`${blockKey}_th_${cIdx}`}
                          style={[
                            styles.tableCell,
                            cIdx < block.headers.length - 1 && {
                              borderRightWidth: 1,
                              borderRightColor: colors.inkBlack,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              typography.stamp,
                              { color: colors.inkBlack, textAlign: align },
                            ]}
                          >
                            {headerText.toUpperCase()}
                          </Text>
                        </View>
                      );
                    })}
                  </View>

                  {/* Table Body Rows */}
                  {block.rows.map((row, rIdx) => (
                    <View
                      key={`${blockKey}_tr_${rIdx}`}
                      style={[
                        styles.tableRow,
                        rIdx < block.rows.length - 1 && {
                          borderBottomWidth: 1,
                          borderBottomColor: colors.recessedSurface,
                        },
                        rIdx % 2 === 1 && { backgroundColor: colors.recessedSurface },
                      ]}
                    >
                      {row.map((cellText, cIdx) => {
                        const align = block.alignments[cIdx] || 'left';
                        const cellTextStyle = [
                          typography.mono,
                          styles.tableCellText,
                          { color: colors.inkBlack, textAlign: align },
                        ];
                        return (
                          <View
                            key={`${blockKey}_td_${rIdx}_${cIdx}`}
                            style={[
                              styles.tableCell,
                              cIdx < row.length - 1 && {
                                borderRightWidth: 1,
                                borderRightColor: colors.inkMuted,
                              },
                            ]}
                          >
                            <Text style={cellTextStyle}>
                              {renderInline(
                                cellText,
                                cellTextStyle,
                                `${blockKey}_cell_${rIdx}_${cIdx}`
                              )}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  ))}
                </View>
              </ScrollView>
            </View>
          );
        }

        case 'list': {
          return (
            <View key={blockKey} style={styles.listContainer}>
              {block.items.map((item, itemIdx) => {
                const indentPx = Math.min(item.indent, 4) * 18;
                const itemTextStyle = [
                  typography.mono,
                  styles.listItemText,
                  { color: colors.inkBlack },
                  item.checked && {
                    textDecorationLine: 'line-through' as const,
                    color: colors.inkMuted,
                  },
                ];

                return (
                  <View
                    key={`${blockKey}_item_${itemIdx}`}
                    style={[styles.listItemRow, { marginLeft: indentPx }]}
                  >
                    {item.isTask ? (
                      onToggleTask ? (
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityLabel={item.text}
                          accessibilityState={{ checked: Boolean(item.checked) }}
                          hitSlop={6}
                          onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            onToggleTask(item.lineIndex);
                          }}
                          style={[
                            styles.taskCheckbox,
                            {
                              borderColor: colors.inkBlack,
                              backgroundColor: item.checked
                                ? colors.primary
                                : colors.cardSurface,
                            },
                          ]}
                        >
                          {item.checked ? (
                            <Text
                              style={[
                                typography.stampSmall,
                                { color: colors.onAccent, fontSize: 10 },
                              ]}
                            >
                              ✓
                            </Text>
                          ) : null}
                        </Pressable>
                      ) : (
                        <View
                          style={[
                            styles.taskCheckbox,
                            {
                              borderColor: colors.inkBlack,
                              backgroundColor: item.checked
                                ? colors.primary
                                : colors.cardSurface,
                            },
                          ]}
                        >
                          {item.checked ? (
                            <Text
                              style={[
                                typography.stampSmall,
                                { color: colors.onAccent, fontSize: 10 },
                              ]}
                            >
                              ✓
                            </Text>
                          ) : null}
                        </View>
                      )
                    ) : item.ordered ? (
                      <Text
                        style={[
                          typography.stamp,
                          styles.bulletMarker,
                          { color: colors.primary },
                        ]}
                      >
                        {item.index}.
                      </Text>
                    ) : item.indent === 0 ? (
                      <View style={[styles.bulletDot, { backgroundColor: colors.primary }]} />
                    ) : item.indent === 1 ? (
                      <View
                        style={[
                          styles.bulletDotHollow,
                          { borderColor: colors.primary },
                        ]}
                      />
                    ) : (
                      <Text style={[typography.monoBold, styles.bulletSubGlyph, { color: colors.inkMuted }]}>
                        •
                      </Text>
                    )}

                    <Text style={itemTextStyle}>
                      {renderInline(
                        item.text,
                        itemTextStyle,
                        `${blockKey}_li_${itemIdx}`
                      )}
                    </Text>
                  </View>
                );
              })}
            </View>
          );
        }

        case 'quote': {
          return (
            <View
              key={blockKey}
              style={[
                styles.quoteContainer,
                {
                  borderLeftColor: colors.primary,
                  backgroundColor: colors.recessedSurface,
                },
              ]}
            >
              {block.blocks.length > 0 ? (
                renderBlocks(block.blocks, `${blockKey}_q`)
              ) : (
                <Text
                  style={[
                    typography.heading,
                    styles.quoteText,
                    { color: colors.inkBlack, fontStyle: 'italic' },
                  ]}
                >
                  “{block.text}”
                </Text>
              )}
            </View>
          );
        }

        case 'toc': {
          return renderTocBlock(block.headings, blockKey);
        }

        case 'embed': {
          return renderEmbedBlock(block, blockKey);
        }

        case 'image': {
          return <MarkdownImageCard key={blockKey} alt={block.alt} url={block.url} />;
        }

        case 'macroBlock': {
          return renderMacroBlock(block, blockKey);
        }

        case 'divider': {
          return (
            <View key={blockKey} style={styles.dividerRow}>
              <View style={[styles.dividerLine, { backgroundColor: colors.inkBlack }]} />
              <Text style={[typography.stampSmall, { color: colors.primary }]}>◆</Text>
              <View style={[styles.dividerLine, { backgroundColor: colors.inkBlack }]} />
            </View>
          );
        }

        case 'paragraph': {
          const paraStyle = [
            typography.mono,
            styles.paragraph,
            { color: colors.inkBlack },
          ];
          return (
            <Text key={blockKey} style={paraStyle}>
              {renderInline(block.text, paraStyle, blockKey)}
            </Text>
          );
        }

        default:
          return null;
      }
    });
  };

  return (
    <View style={[styles.root, style]}>
      {renderBlocks(blocks, 'b')}

      {footnotes.length > 0 && (
        <View style={[styles.footnotesSection, { borderTopColor: colors.inkBlack }]}>
          <Text style={[typography.stampSmall, styles.footnotesHeader, { color: colors.inkMuted }]}>
            FOOTNOTES
          </Text>
          {footnotes.map((fn, idx) => (
            <View key={`fn_${idx}`} style={styles.footnoteRow}>
              <Text style={[typography.stampSmall, { color: colors.primary }]}>
                [{fn.id}]
              </Text>
              <Text style={[typography.mono, styles.footnoteText, { color: colors.inkMuted }]}>
                {renderInline(
                  fn.text,
                  [typography.mono, styles.footnoteText, { color: colors.inkMuted }],
                  `fn_${idx}`
                )}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    gap: 10,
  },
  h1Container: {
    borderBottomWidth: 2.5,
    paddingBottom: 6,
    marginTop: 12,
    marginBottom: 2,
  },
  h1: {
    fontSize: 22,
    letterSpacing: -0.4,
  },
  h2Container: {
    borderBottomWidth: 1.5,
    paddingBottom: 4,
    marginTop: 14,
    marginBottom: 2,
  },
  h2: {
    fontSize: 16,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  h3: {
    fontSize: 14.5,
    marginTop: 10,
    marginBottom: 1,
  },
  h4: {
    fontSize: 11.5,
    letterSpacing: 1.1,
    marginTop: 8,
  },
  paragraph: {
    lineHeight: 22,
    fontSize: 13.5,
  },
  bodyText: {
    fontSize: 13,
    lineHeight: 20,
  },
  inlineCode: {
    fontSize: 12,
  },
  wikiLinkText: {
    fontSize: 12.5,
    letterSpacing: 0.3,
  },
  tagText: {
    fontSize: 10.5,
    letterSpacing: 0.8,
  },
  calloutCard: {
    borderWidth: 1.5,
    borderLeftWidth: 4,
    marginVertical: 4,
  },
  calloutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 8,
  },
  calloutHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  calloutTitle: {
    fontSize: 13,
    flex: 1,
  },
  calloutBody: {
    padding: 10,
    gap: 8,
  },
  codeBlockCard: {
    borderWidth: 2,
    marginVertical: 4,
  },
  codeBlockHeader: {
    borderBottomWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  copyBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  codeScrollContent: {
    padding: 12,
    minWidth: '100%',
  },
  chordLinesWrap: {
    gap: 4,
  },
  codeTextLine: {
    fontSize: 13,
    lineHeight: 21,
  },
  codeText: {
    fontSize: 12.5,
    lineHeight: 19,
  },
  tableCard: {
    borderWidth: 1.5,
    marginVertical: 4,
  },
  tableInner: {
    minWidth: '100%',
  },
  tableRow: {
    flexDirection: 'row',
  },
  tableHeaderRow: {
    borderBottomWidth: 2,
  },
  tableCell: {
    minWidth: 110,
    maxWidth: 240,
    paddingHorizontal: 10,
    paddingVertical: 7,
    justifyContent: 'center',
  },
  tableCellText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  listContainer: {
    gap: 6,
    marginVertical: 2,
  },
  listItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  bulletDot: {
    width: 6,
    height: 6,
    marginTop: 8,
  },
  bulletDotHollow: {
    width: 6,
    height: 6,
    borderWidth: 1.5,
    marginTop: 8,
  },
  bulletSubGlyph: {
    fontSize: 13,
    lineHeight: 21,
  },
  bulletMarker: {
    fontSize: 12,
    minWidth: 18,
    marginTop: 2,
  },
  taskCheckbox: {
    width: 18,
    height: 18,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  listItemText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 21,
  },
  quoteContainer: {
    borderLeftWidth: 4,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginVertical: 4,
    gap: 6,
  },
  quoteText: {
    fontSize: 14,
    lineHeight: 21,
  },
  tocCard: {
    borderWidth: 1.5,
    marginVertical: 4,
  },
  tocHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tocEmpty: {
    padding: 10,
    fontSize: 12,
    fontStyle: 'italic',
  },
  tocList: {
    padding: 10,
    gap: 5,
  },
  tocItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tocItemText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  embedCard: {
    borderWidth: 1.5,
    marginVertical: 4,
  },
  embedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 8,
  },
  embedHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  embedTitle: {
    fontSize: 13,
    flex: 1,
  },
  embedOpenBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  embedBody: {
    padding: 10,
  },
  embedMissingCard: {
    borderWidth: 1.5,
    padding: 10,
    gap: 4,
    marginVertical: 4,
  },
  imageCard: {
    borderWidth: 1.5,
    marginVertical: 4,
  },
  imagePreview: {
    width: '100%',
    height: 220,
  },
  imageFallback: {
    padding: 14,
    gap: 4,
    alignItems: 'center',
  },
  imageCaption: {
    borderTopWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  macroBox: {
    borderWidth: 1.5,
    padding: 10,
    marginVertical: 4,
  },
  macroBoxLabel: {
    marginBottom: 8,
  },
  keysStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  keyStampBox: {
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    minWidth: 32,
    alignItems: 'center',
  },
  macroExerciseCard: {
    borderWidth: 1.5,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginVertical: 4,
  },
  macroExInfo: {
    flex: 1,
  },
  macroExBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 10,
  },
  dividerLine: {
    flex: 1,
    height: 1.5,
  },
  footnotesSection: {
    borderTopWidth: 1.5,
    paddingTop: 10,
    marginTop: 12,
    gap: 6,
  },
  footnotesHeader: {
    marginBottom: 2,
  },
  footnoteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  footnoteText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
});
