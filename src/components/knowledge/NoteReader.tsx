/**
 * NoteReader — Obsidian-Style Note Detail & Reading View
 *
 * Displays full rendered markdown along with:
 * - Reading stats (word count, estimated read time) & collapsible Outline
 * - Structured YAML Frontmatter Properties strip
 * - Interactive task checklist toggling
 * - Bidirectional Backlinks ("Mentioned In") & Outgoing WikiLinks
 * - Related Shed Engine practice exercises
 * - Quick Action Buttons (Edit, Pin, Export Markdown, Delete)
 */
import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  Platform,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../../theme/ThemeContext';
import { KnowledgeNote } from '../../types/knowledge';
import {
  getBacklinks,
  getOutgoingLinks,
  exportNoteAsMarkdown,
} from '../../db/knowledgeRepository';
import {
  parseMarkdownDocument,
  toggleMarkdownTask,
} from '../../services/markdownParser';
import { VintageMarkdown } from './VintageMarkdown';
import { ActionSheet } from '../ActionSheet';
import { StampBadge } from '../StampBadge';
import { StampButton } from '../StampButton';
import { StampInput } from '../StampInput';
import { StampModal } from '../StampModal';
import { CreamBlock } from '../CreamBlock';
import { ActiveStandard, Exercise } from '../../types/models';

interface NoteReaderProps {
  note: KnowledgeNote;
  allNotes: KnowledgeNote[];
  exercises?: Exercise[];
  activeStandard?: ActiveStandard | null;
  onBack: () => void;
  onEdit: (note: KnowledgeNote) => void;
  onDelete: (noteId: string) => void;
  onTogglePin: (noteId: string) => void;
  onUpdateContent?: (noteId: string, nextContent: string) => void;
  onNavigateToNote: (noteTitleOrId: string) => void;
  onSelectTag?: (tag: string) => void;
  onStartExercise?: (exerciseId: string) => void;
}

const RESERVED_FRONTMATTER_KEYS = new Set([
  'title',
  'category',
  'tags',
  'updated',
  'created',
]);

export const NoteReader: React.FC<NoteReaderProps> = ({
  note,
  allNotes,
  exercises = [],
  activeStandard,
  onBack,
  onEdit,
  onDelete,
  onTogglePin,
  onUpdateContent,
  onNavigateToNote,
  onSelectTag,
  onStartExercise,
}) => {
  const { colors, typography } = useTheme();

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);

  const noteTitle = note.title || 'Untitled Note';
  const noteContent = note.content || '';
  const noteTags = useMemo(
    () => (Array.isArray(note.tags) ? note.tags : []),
    [note.tags]
  );

  const parsedDoc = useMemo(() => parseMarkdownDocument(noteContent), [noteContent]);

  const customProperties = useMemo(() => {
    return Object.entries(parsedDoc.frontmatter).filter(
      ([k, v]) =>
        !RESERVED_FRONTMATTER_KEYS.has(k.toLowerCase()) &&
        v !== undefined &&
        v !== '' &&
        !(Array.isArray(v) && v.length === 0)
    );
  }, [parsedDoc.frontmatter]);

  const wordCount = useMemo(() => {
    const clean = parsedDoc.body.trim();
    return clean ? clean.split(/\s+/).length : 0;
  }, [parsedDoc.body]);

  const readMinutes = Math.max(1, Math.round(wordCount / 180));

  const backlinks = useMemo(
    () => getBacklinks(noteTitle, allNotes || []),
    [noteTitle, allNotes]
  );
  const outgoingLinks = useMemo(
    () => getOutgoingLinks(noteContent, allNotes || []),
    [noteContent, allNotes]
  );

  // Find related exercises
  const relatedExerciseIds = note?.relatedExerciseIds;
  const relatedExercises = useMemo(() => {
    return (exercises || []).filter((ex) => {
      if (!ex) return false;
      if (relatedExerciseIds?.includes(ex.id)) return true;
      const normNoteTitle = noteTitle.toLowerCase();
      const normExTitle = (ex.title || '').toLowerCase();
      return (
        normExTitle.includes(normNoteTitle) ||
        normNoteTitle.includes(normExTitle) ||
        noteTags.some((t) => t && normExTitle.includes(t.toLowerCase()))
      );
    });
  }, [exercises, relatedExerciseIds, noteTitle, noteTags]);

  const copyTextToWebClipboard = async (text: string): Promise<boolean> => {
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
  };

  const exportedMarkdown = exportNoteAsMarkdown(note);

  const handleCopyMarkdown = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const didCopy = await copyTextToWebClipboard(exportedMarkdown);
    setCopiedMd(didCopy);
    if (didCopy) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    setExportModalOpen(true);
  };

  const handleDeletePrompt = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setConfirmDeleteOpen(true);
  };

  const handleWikiLinkPress = (targetTitle: string) => {
    onNavigateToNote(targetTitle);
  };

  const handleToggleTask = (bodyLineIndex: number) => {
    if (!onUpdateContent) return;
    const nextContent = toggleMarkdownTask(noteContent, bodyLineIndex);
    if (nextContent !== noteContent) {
      onUpdateContent(note.id, nextContent);
    }
  };

  const formattedDate = new Date(note.updatedAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  return (
    <ScrollView style={styles.scrollRoot} contentContainerStyle={styles.content}>
      {/* Top Navigation & Action Header */}
      <View style={[styles.navHeader, { borderBottomColor: colors.inkBlack }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to knowledge codex"
          onPress={onBack}
          style={[
            styles.backBtn,
            { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
          ]}
        >
          <Text style={[typography.stamp, { color: colors.inkBlack }]}>← CODEX</Text>
        </Pressable>

        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={note.pinned ? 'Unpin note' : 'Pin note'}
            accessibilityState={{ selected: Boolean(note.pinned) }}
            onPress={() => onTogglePin(note.id)}
            style={[
              styles.actionIconBtn,
              {
                borderColor: colors.inkBlack,
                backgroundColor: note.pinned ? colors.tertiary : colors.recessedSurface,
              },
            ]}
          >
            <Text
              style={[
                typography.stampSmall,
                { color: note.pinned ? colors.onAccent : colors.inkBlack },
              ]}
            >
              {note.pinned ? '★ PINNED' : '☆ PIN'}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Export markdown"
            onPress={handleCopyMarkdown}
            style={[
              styles.actionIconBtn,
              { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
            ]}
          >
            <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>EXPORT .MD</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit note"
            onPress={() => onEdit(note)}
            style={[
              styles.actionIconBtn,
              { borderColor: colors.inkBlack, backgroundColor: colors.primary },
            ]}
          >
            <Text style={[typography.stampSmall, { color: colors.onAccent }]}>EDIT</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete note"
            onPress={handleDeletePrompt}
            style={[
              styles.actionIconBtn,
              { borderColor: colors.secondary, backgroundColor: colors.cardSurface },
            ]}
          >
            <Text style={[typography.stampSmall, { color: colors.secondary }]}>✕ DEL</Text>
          </Pressable>
        </View>
      </View>

      {/* Main Note Card */}
      <CreamBlock>
        <View style={styles.metaTopRow}>
          <View style={styles.metaBadges}>
            <StampBadge
              label={note.category || 'THEORY'}
              type={(note.category || 'THEORY') as any}
            />
            {parsedDoc.headings.length >= 2 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toggle document outline"
                accessibilityState={{ expanded: outlineOpen }}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setOutlineOpen((prev) => !prev);
                }}
                style={[
                  styles.outlineToggleBtn,
                  {
                    borderColor: colors.inkBlack,
                    backgroundColor: outlineOpen
                      ? colors.inkBlack
                      : colors.recessedSurface,
                  },
                ]}
              >
                <Text
                  style={[
                    typography.stampSmall,
                    { color: outlineOpen ? colors.cardSurface : colors.inkBlack },
                  ]}
                >
                  OUTLINE ({parsedDoc.headings.length}) {outlineOpen ? '▴' : '▾'}
                </Text>
              </Pressable>
            )}
          </View>

          <Text style={[typography.stampSmall, { color: colors.inkMuted }]}>
            {readMinutes}M READ • {wordCount} WORDS • {formattedDate}
          </Text>
        </View>

        {/* Collapsible Outline Drawer */}
        {outlineOpen && parsedDoc.headings.length >= 2 && (
          <View
            style={[
              styles.outlineDrawer,
              { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
            ]}
          >
            <Text style={[typography.stampSmall, { color: colors.inkMuted, marginBottom: 4 }]}>
              DOCUMENT OUTLINE
            </Text>
            {parsedDoc.headings.map((h, idx) => (
              <View
                key={`ol_${idx}`}
                style={[styles.outlineRow, { marginLeft: Math.max(0, h.level - 1) * 12 }]}
              >
                <Text style={[typography.stampSmall, { color: colors.primary }]}>
                  {h.level === 1 ? '◆' : h.level === 2 ? '▪' : '▸'}
                </Text>
                <Text
                  style={[
                    h.level === 1 ? typography.monoBold : typography.mono,
                    { color: colors.inkBlack, fontSize: 12 },
                  ]}
                >
                  {h.text}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* YAML Frontmatter Properties Strip */}
        {customProperties.length > 0 && (
          <View
            style={[
              styles.propertiesStrip,
              { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
            ]}
          >
            {customProperties.map(([propKey, propVal]) => (
              <View
                key={propKey}
                style={[styles.propertyCell, { borderColor: colors.inkMuted }]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkMuted }]}>
                  {propKey.toUpperCase()}
                </Text>
                <Text style={[typography.monoBold, { color: colors.inkBlack, fontSize: 11.5 }]}>
                  {Array.isArray(propVal) ? propVal.join(', ') : String(propVal)}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* Tags */}
        {noteTags.length > 0 && (
          <View style={styles.tagsRow}>
            {noteTags.map((tag) => (
              <Pressable
                key={tag}
                accessibilityRole="button"
                accessibilityLabel={`Filter by tag ${tag}`}
                onPress={() => {
                  if (onSelectTag) {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    onSelectTag(tag);
                  }
                }}
                style={[
                  styles.tagBadge,
                  { borderColor: colors.inkMuted, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.tertiary }]}>
                  #{tag.toUpperCase()}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {/* Rendered Markdown Content */}
        <View style={styles.markdownWrapper}>
          <VintageMarkdown
            content={noteContent}
            noteTitle={noteTitle}
            allNotes={allNotes}
            exercises={exercises}
            activeStandard={activeStandard}
            onPressWikiLink={handleWikiLinkPress}
            onPressTag={onSelectTag}
            onToggleTask={onUpdateContent ? handleToggleTask : undefined}
            onStartExercise={onStartExercise}
          />
        </View>

        {/* Outgoing Links */}
        {outgoingLinks.length > 0 && (
          <View style={[styles.sectionDividerBlock, { borderTopColor: colors.inkBlack }]}>
            <Text style={[typography.stamp, styles.sectionTitle, { color: colors.inkBlack }]}>
              CONNECTED NOTES IN THIS NOTE ({outgoingLinks.length}):
            </Text>
            <View style={styles.linkChipsWrap}>
              {outgoingLinks.map((link) => (
                <Pressable
                  key={link.targetTitle}
                  accessibilityRole="button"
                  accessibilityLabel={`Open linked note ${link.targetTitle}`}
                  onPress={() => onNavigateToNote(link.targetTitle)}
                  style={[
                    styles.linkChip,
                    {
                      borderColor: link.exists ? colors.primary : colors.inkMuted,
                      backgroundColor: link.exists ? colors.recessedSurface : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.monoBold,
                      styles.linkChipText,
                      { color: link.exists ? colors.primary : colors.inkMuted },
                    ]}
                  >
                    {link.exists ? '☍' : '+'} [[{link.displayText}]]
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Backlinks / Mentioned In */}
        <View style={[styles.sectionDividerBlock, { borderTopColor: colors.inkBlack }]}>
          <Text style={[typography.stamp, styles.sectionTitle, { color: colors.inkBlack }]}>
            MENTIONED IN / BACKLINKS ({backlinks.length}):
          </Text>
          {backlinks.length === 0 ? (
            <Text style={[typography.mono, styles.emptyText, { color: colors.inkMuted }]}>
              No other notes link to this note yet. Use `[[{note.title}]]` in another note to create a connection.
            </Text>
          ) : (
            <View style={styles.backlinksList}>
              {backlinks.map((bl) => (
                <Pressable
                  key={bl.sourceNoteId}
                  accessibilityRole="button"
                  accessibilityLabel={`Open backlink ${bl.sourceNoteTitle}`}
                  onPress={() => onNavigateToNote(bl.sourceNoteTitle)}
                  style={[
                    styles.backlinkCard,
                    { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                  ]}
                >
                  <View style={styles.backlinkHeader}>
                    <Text
                      style={[
                        typography.heading,
                        styles.backlinkTitle,
                        { color: colors.inkBlack },
                      ]}
                    >
                      ☍ {bl.sourceNoteTitle}
                    </Text>
                    <StampBadge label={bl.sourceCategory} type={bl.sourceCategory as any} />
                  </View>
                  <Text
                    numberOfLines={2}
                    style={[
                      typography.mono,
                      styles.backlinkSnippet,
                      { color: colors.inkMuted },
                    ]}
                  >
                    “...{bl.contextSnippet}...”
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* Related Shed Engine Exercises */}
        {relatedExercises.length > 0 && onStartExercise && (
          <View style={[styles.sectionDividerBlock, { borderTopColor: colors.inkBlack }]}>
            <Text style={[typography.stamp, styles.sectionTitle, { color: colors.primary }]}>
              RELATED PRACTICE DRILLS IN LIBRARY:
            </Text>
            {relatedExercises.map((ex) => (
              <View
                key={ex.id}
                style={[
                  styles.exerciseCard,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <View style={styles.exInfo}>
                  <Text style={[typography.heading, styles.exTitle, { color: colors.inkBlack }]}>
                    {ex.title}
                  </Text>
                  <Text style={[typography.mono, styles.exMeta, { color: colors.inkMuted }]}>
                    {ex.durationMinutes} MIN • ♩{ex.currentBpm} • {ex.context}
                  </Text>
                </View>
                <StampButton
                  label="PRACTICE ▶"
                  variant="primary"
                  size="sm"
                  onPress={() => onStartExercise(ex.id)}
                />
              </View>
            ))}
          </View>
        )}
      </CreamBlock>

      <ActionSheet
        visible={confirmDeleteOpen}
        title={`Delete "${noteTitle}"?`}
        onClose={() => setConfirmDeleteOpen(false)}
        actions={[
          {
            label: 'DELETE NOTE',
            variant: 'alert',
            onPress: () => {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              onDelete(note.id);
            },
          },
        ]}
      />

      <StampModal
        visible={exportModalOpen}
        title="EXPORT MARKDOWN"
        subtitle={
          copiedMd
            ? 'Copied to clipboard. You can also select and copy the raw markdown below.'
            : 'Select and copy the Obsidian-compatible markdown below.'
        }
        onClose={() => setExportModalOpen(false)}
        actions={
          <>
            <StampButton
              label={copiedMd ? '✓ COPIED' : 'COPY TO CLIPBOARD'}
              variant={copiedMd ? 'tertiary' : 'primary'}
              size="sm"
              onPress={async () => {
                const ok = await copyTextToWebClipboard(exportedMarkdown);
                setCopiedMd(ok);
                if (ok) {
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                }
              }}
            />
            <StampButton
              label="CLOSE"
              variant="tertiary"
              size="sm"
              onPress={() => setExportModalOpen(false)}
            />
          </>
        }
      >
        <StampInput
          label="MARKDOWN (.MD)"
          value={exportedMarkdown}
          onChangeText={() => {}}
          multiline
        />
      </StampModal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scrollRoot: {
    flex: 1,
  },
  content: {
    padding: 14,
    paddingBottom: 40,
  },
  navHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingBottom: 12,
    marginBottom: 14,
    borderBottomWidth: 2,
  },
  backBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  actionIconBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 9,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: 'center',
  },
  metaTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  metaBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  outlineToggleBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  outlineDrawer: {
    borderWidth: 1.5,
    padding: 10,
    marginBottom: 12,
    gap: 4,
  },
  outlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  propertiesStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderWidth: 1.5,
    padding: 8,
    gap: 8,
    marginBottom: 12,
  },
  propertyCell: {
    borderLeftWidth: 2,
    paddingLeft: 8,
    paddingRight: 8,
    gap: 1,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 14,
  },
  tagBadge: {
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  markdownWrapper: {
    marginBottom: 16,
  },
  sectionDividerBlock: {
    borderTopWidth: 2,
    paddingTop: 12,
    marginTop: 16,
    gap: 10,
  },
  sectionTitle: {
    fontSize: 11,
    letterSpacing: 1,
  },
  linkChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  linkChip: {
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  linkChipText: {
    fontSize: 12,
  },
  emptyText: {
    fontSize: 12,
    fontStyle: 'italic',
  },
  backlinksList: {
    gap: 8,
  },
  backlinkCard: {
    borderWidth: 1.5,
    padding: 10,
    gap: 4,
  },
  backlinkHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  backlinkTitle: {
    fontSize: 14,
  },
  backlinkSnippet: {
    fontSize: 11,
    lineHeight: 16,
  },
  exerciseCard: {
    borderWidth: 1.5,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  exInfo: {
    flex: 1,
  },
  exTitle: {
    fontSize: 13,
  },
  exMeta: {
    fontSize: 10,
    marginTop: 2,
  },
});
