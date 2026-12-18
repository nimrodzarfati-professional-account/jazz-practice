/**
 * NoteReader — Obsidian-Style Note Detail & Reading View
 *
 * Displays full rendered markdown along with:
 * - Bidirectional Backlinks ("Mentioned In")
 * - Connected Outgoing WikiLinks
 * - Related Shed Engine practice exercises
 * - Quick Action Buttons (Edit, Pin, Copy Markdown, Delete)
 */
import React, { useState } from 'react';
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
import { VintageMarkdown } from './VintageMarkdown';
import { ActionSheet } from '../ActionSheet';
import { StampBadge } from '../StampBadge';
import { StampButton } from '../StampButton';
import { StampInput } from '../StampInput';
import { StampModal } from '../StampModal';
import { CreamBlock } from '../CreamBlock';
import { Exercise } from '../../types/models';

interface NoteReaderProps {
  note: KnowledgeNote;
  allNotes: KnowledgeNote[];
  exercises?: Exercise[];
  onBack: () => void;
  onEdit: (note: KnowledgeNote) => void;
  onDelete: (noteId: string) => void;
  onTogglePin: (noteId: string) => void;
  onNavigateToNote: (noteTitleOrId: string) => void;
  onStartExercise?: (exerciseId: string) => void;
}

export const NoteReader: React.FC<NoteReaderProps> = ({
  note,
  allNotes,
  exercises = [],
  onBack,
  onEdit,
  onDelete,
  onTogglePin,
  onNavigateToNote,
  onStartExercise,
}) => {
  const { colors, typography } = useTheme();

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  const noteTitle = note?.title || 'Untitled Note';
  const noteContent = note?.content || '';
  const noteTags = Array.isArray(note?.tags) ? note.tags : [];

  const backlinks = getBacklinks(noteTitle, allNotes || []);
  const outgoingLinks = getOutgoingLinks(noteContent, allNotes || []);

  // Find related exercises
  const relatedExercises = (exercises || []).filter((ex) => {
    if (!ex) return false;
    if (note?.relatedExerciseIds?.includes(ex.id)) return true;
    const normNoteTitle = noteTitle.toLowerCase();
    const normExTitle = (ex.title || '').toLowerCase();
    return (
      normExTitle.includes(normNoteTitle) ||
      normNoteTitle.includes(normExTitle) ||
      noteTags.some((t) => (t && normExTitle.includes(t.toLowerCase())))
    );
  });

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
          onPress={onBack}
          style={[
            styles.backBtn,
            { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
          ]}
        >
          <Text style={[typography.stamp, { color: colors.inkBlack }]}>◀ VAULT</Text>
        </Pressable>

        <View style={styles.headerActions}>
          <Pressable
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
            <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>EXPORT MD</Text>
          </Pressable>

          <Pressable
            onPress={() => onEdit(note)}
            style={[
              styles.actionIconBtn,
              { borderColor: colors.inkBlack, backgroundColor: colors.primary },
            ]}
          >
            <Text style={[typography.stampSmall, { color: colors.onAccent }]}>✎ EDIT</Text>
          </Pressable>

          <Pressable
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
          <StampBadge label={note.category || 'THEORY'} type={(note.category || 'THEORY') as any} />
          <Text style={[typography.stampSmall, { color: colors.inkMuted }]}>
            UPDATED {formattedDate}
          </Text>
        </View>

        {/* Tags */}
        {noteTags.length > 0 && (
          <View style={styles.tagsRow}>
            {noteTags.map((tag) => (
              <View
                key={tag}
                style={[
                  styles.tagBadge,
                  { borderColor: colors.inkMuted, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.tertiary }]}>
                  #{tag.toUpperCase()}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* Rendered Markdown Content */}
        <View style={styles.markdownWrapper}>
          <VintageMarkdown
            content={noteContent}
            onPressWikiLink={handleWikiLinkPress}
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
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    marginBottom: 14,
    borderBottomWidth: 2,
  },
  backBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  headerActions: {
    flexDirection: 'row',
    gap: 6,
  },
  actionIconBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  metaTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 14,
  },
  tagBadge: {
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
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
