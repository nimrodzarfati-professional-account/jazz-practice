/**
 * NoteEditorModal — Obsidian-Style Markdown & Macro Studio
 *
 * Full-featured markdown authoring studio with:
 * - Real-time Live Preview vs Raw Markdown toggle (with live macros & embeds)
 * - Cursor-aware quick formatting & macro toolbar (WikiLinks, Embeds, Tables,
 *   Chord Charts, Callouts, {{toc}}, {{song}}, {{bpm}}, {{keys}}, {{exercise}}, ==highlight==)
 * - Collapsible Macro Reference drawer with 1-tap insertion
 * - Category & Tag stamps
 */
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  StyleSheet,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../../theme/ThemeContext';
import { KnowledgeNote, KnowledgeCategory } from '../../types/knowledge';
import { ActiveStandard, Exercise } from '../../types/models';
import { assertOnlineForMutation } from '../../db/repository';
import { VintageMarkdown } from './VintageMarkdown';
import { WikiLinkPickerModal } from './WikiLinkPickerModal';
import { Callout } from '../Callout';
import { StampButton } from '../StampButton';
import { StampModal } from '../StampModal';
import { SegmentedStamp } from '../SegmentedStamp';

interface NoteEditorModalProps {
  visible: boolean;
  noteToEdit: KnowledgeNote | null;
  allNotes: KnowledgeNote[];
  exercises?: Exercise[];
  activeStandard?: ActiveStandard | null;
  onSave: (note: Partial<KnowledgeNote> & { title: string; content: string }) => void;
  onClose: () => void;
}

const CATEGORIES: KnowledgeCategory[] = [
  'HARMONY',
  'SOLOING',
  'COMPING',
  'THEORY',
  'ROUTINE',
  'STANDARDS',
];

const MACRO_REFERENCE: { label: string; snippet: string; desc: string }[] = [
  { label: '{{toc}}', snippet: '\n{{toc}}\n', desc: 'Auto Table of Contents' },
  { label: '{{song}}', snippet: '{{song}}', desc: 'Active Shed Standard' },
  { label: '{{date}}', snippet: '{{date}}', desc: 'Current date stamp' },
  { label: '{{bpm: 120}}', snippet: '{{bpm: 120}}', desc: 'Tempo stamp pill' },
  { label: '{{key: Bb}}', snippet: '{{key: Bb}}', desc: 'Key center badge' },
  { label: '{{keys: C, F, Bb}}', snippet: '\n{{keys: C, F, Bb, Eb}}\n', desc: 'Key matrix strip' },
  { label: '{{chord: Cmaj7}}', snippet: '{{chord: Cmaj7}}', desc: 'Inline chord chip' },
  { label: '{{exercise: ...}}', snippet: '\n{{exercise: Drop 2}}\n', desc: 'Linked drill card' },
  { label: '{{badge: LABEL | brass}}', snippet: '{{badge: SHED | brass}}', desc: 'Custom stamp' },
  { label: '![[Note]]', snippet: '\n![[Note Title]]\n', desc: 'Embed another note' },
  { label: '> [!CHORD]+', snippet: '\n> [!CHORD]+ Progression\n> | Dm7 | G7 | Cmaj7 |\n', desc: 'Collapsible callout' },
  { label: '==highlight==', snippet: '==highlighted==', desc: 'Amber highlight' },
  { label: '%%comment%%', snippet: '%%hidden note%%', desc: 'Hidden comment' },
  { label: '[^1]', snippet: '[^1]\n\n[^1]: Footnote source.', desc: 'Footnote reference' },
];

export const NoteEditorModal: React.FC<NoteEditorModalProps> = ({
  visible,
  noteToEdit,
  allNotes,
  exercises = [],
  activeStandard,
  onSave,
  onClose,
}) => {
  const { colors, typography } = useTheme();

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [selection, setSelection] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const [category, setCategory] = useState<KnowledgeCategory>('THEORY');
  const [tagsInput, setTagsInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<'edit' | 'preview'>('edit');
  const [linkPickerMode, setLinkPickerMode] = useState<'link' | 'embed' | null>(null);
  const [showMacroGuide, setShowMacroGuide] = useState(false);
  const [titleError, setTitleError] = useState(false);

  useEffect(() => {
    if (noteToEdit) {
      setTitle(noteToEdit.title);
      setContent(noteToEdit.content);
      setSelection({
        start: noteToEdit.content.length,
        end: noteToEdit.content.length,
      });
      setCategory(noteToEdit.category);
      setTags(noteToEdit.tags || []);
      setTagsInput('');
    } else {
      const starter =
        '# New Note Title\n\nWrite your jazz observations, chord analysis, or repertoire notes here...\n\n> [!NOTE]\n> Link other concepts using `[[Concept Name]]` or tags `#harmony`.\n';
      setTitle('');
      setContent(starter);
      setSelection({ start: starter.length, end: starter.length });
      setCategory('HARMONY');
      setTags(['practice']);
      setTagsInput('');
    }
    setActiveTab('edit');
    setShowMacroGuide(false);
    setTitleError(false);
  }, [noteToEdit, visible]);

  if (!visible) return null;

  const handleAddTag = () => {
    const clean = tagsInput.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().trim();
    if (clean && !tags.includes(clean)) {
      setTags([...tags, clean]);
      setTagsInput('');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter((t) => t !== tagToRemove));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleInsertText = (snippet: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setContent((prev) => {
      const start = Math.max(0, Math.min(selection.start, prev.length));
      const end = Math.max(start, Math.min(selection.end, prev.length));
      const next = prev.slice(0, start) + snippet + prev.slice(end);
      const nextCursor = start + snippet.length;
      setSelection({ start: nextCursor, end: nextCursor });
      return next;
    });
  };

  const handlePickNoteLink = (targetTitle: string) => {
    if (linkPickerMode === 'embed') {
      handleInsertText(`\n![[${targetTitle}]]\n`);
    } else {
      handleInsertText(`[[${targetTitle}]]`);
    }
  };

  const handleSave = () => {
    if (!title.trim()) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setTitleError(true);
      return;
    }
    if (!assertOnlineForMutation()) return;

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onSave({
      id: noteToEdit?.id,
      title: title.trim(),
      content: content.trim(),
      category,
      tags,
      pinned: noteToEdit?.pinned,
      createdAt: noteToEdit?.createdAt,
    });
    onClose();
  };

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;

  return (
    <>
      <StampModal
        visible={visible}
        title={noteToEdit ? 'EDIT KNOWLEDGE NOTE' : 'NEW OBSIDIAN NOTE'}
        subtitle={
          noteToEdit
            ? `Editing "${noteToEdit.title}"`
            : 'Create a markdown document with [[WikiLinks]] & macros'
        }
        onClose={onClose}
        maxWidth={720}
        actions={
          <>
            <StampButton label="DISCARD" variant="tertiary" size="sm" onPress={onClose} />
            <StampButton label="SAVE NOTE ✓" variant="primary" size="sm" onPress={handleSave} />
          </>
        }
      >
        <View style={styles.container}>
          {titleError && (
            <Callout
              tone="warn"
              title="TITLE REQUIRED"
              body="Enter a title for this knowledge note before saving."
            />
          )}

          {/* Title Input */}
          <View style={styles.fieldBlock}>
            <Text style={[typography.stamp, { color: colors.inkBlack }]}>NOTE TITLE:</Text>
            <TextInput
              value={title}
              onChangeText={(next) => {
                setTitle(next);
                if (titleError && next.trim()) setTitleError(false);
              }}
              placeholder="e.g. Barry Harris Half-Step Rules"
              placeholderTextColor={colors.inkMuted}
              style={[
                typography.monoBold,
                styles.titleInput,
                {
                  borderColor: colors.inkBlack,
                  backgroundColor: colors.cardSurface,
                  color: colors.inkBlack,
                },
              ]}
            />
          </View>

          {/* Category Picker */}
          <View style={styles.fieldBlock}>
            <Text style={[typography.stamp, { color: colors.inkBlack }]}>CATEGORY:</Text>
            <SegmentedStamp<KnowledgeCategory>
              options={CATEGORIES.map((c) => ({ id: c, label: c }))}
              value={category}
              onChange={(val) => setCategory(val)}
            />
          </View>

          {/* Tags Row */}
          <View style={styles.fieldBlock}>
            <Text style={[typography.stamp, { color: colors.inkBlack }]}>TAGS:</Text>
            <View style={styles.tagsContainer}>
              {tags.length > 0 && (
                <View style={styles.tagsList}>
                  {tags.map((t) => (
                    <Pressable
                      key={t}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove tag ${t}`}
                      onPress={() => handleRemoveTag(t)}
                      style={[
                        styles.tagPill,
                        { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                      ]}
                    >
                      <Text style={[typography.stampSmall, { color: colors.tertiary }]}>
                        #{t.toUpperCase()} ✕
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
              <View style={styles.tagInputRow}>
                <TextInput
                  value={tagsInput}
                  onChangeText={setTagsInput}
                  placeholder="Add tag..."
                  placeholderTextColor={colors.inkMuted}
                  onSubmitEditing={handleAddTag}
                  style={[
                    typography.mono,
                    styles.tagInput,
                    {
                      borderColor: colors.inkBlack,
                      backgroundColor: colors.cardSurface,
                      color: colors.inkBlack,
                    },
                  ]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add tag"
                  onPress={handleAddTag}
                  style={[
                    styles.addTagBtn,
                    { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                  ]}
                >
                  <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>+ ADD</Text>
                </Pressable>
              </View>
            </View>
          </View>

          {/* Tab Selector: Edit vs Preview + Macro Guide */}
          <View style={[styles.modeBar, { borderColor: colors.inkBlack }]}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'edit' }}
              onPress={() => setActiveTab('edit')}
              style={[
                styles.modeTab,
                {
                  backgroundColor: activeTab === 'edit' ? colors.primary : colors.recessedSurface,
                  borderRightWidth: 1.5,
                  borderRightColor: colors.inkBlack,
                },
              ]}
            >
              <Text
                style={[
                  typography.stamp,
                  { color: activeTab === 'edit' ? colors.onAccent : colors.inkBlack },
                ]}
              >
                EDIT RAW .MD
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'preview' }}
              onPress={() => setActiveTab('preview')}
              style={[
                styles.modeTab,
                {
                  backgroundColor: activeTab === 'preview' ? colors.primary : colors.recessedSurface,
                  borderRightWidth: 1.5,
                  borderRightColor: colors.inkBlack,
                },
              ]}
            >
              <Text
                style={[
                  typography.stamp,
                  { color: activeTab === 'preview' ? colors.onAccent : colors.inkBlack },
                ]}
              >
                LIVE PREVIEW
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showMacroGuide }}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setShowMacroGuide((prev) => !prev);
              }}
              style={[
                styles.macroGuideBtn,
                {
                  backgroundColor: showMacroGuide ? colors.inkBlack : colors.recessedSurface,
                },
              ]}
            >
              <Text
                style={[
                  typography.stampSmall,
                  { color: showMacroGuide ? colors.cardSurface : colors.inkBlack },
                ]}
              >
                MACROS {showMacroGuide ? '▴' : '▾'}
              </Text>
            </Pressable>
          </View>

          {/* Collapsible Macro Reference Drawer */}
          {showMacroGuide && (
            <View
              style={[
                styles.macroGuideDrawer,
                { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
              ]}
            >
              <Text style={[typography.stampSmall, { color: colors.inkMuted, marginBottom: 6 }]}>
                TAP ANY MACRO TO INSERT AT CURSOR:
              </Text>
              <View style={styles.macroGrid}>
                {MACRO_REFERENCE.map((item) => (
                  <Pressable
                    key={item.label}
                    accessibilityRole="button"
                    accessibilityLabel={`Insert ${item.desc}`}
                    onPress={() => {
                      handleInsertText(item.snippet);
                      setActiveTab('edit');
                    }}
                    style={[
                      styles.macroChip,
                      { borderColor: colors.inkBlack, backgroundColor: colors.cardSurface },
                    ]}
                  >
                    <Text style={[typography.monoBold, { color: colors.primary, fontSize: 11 }]}>
                      {item.label}
                    </Text>
                    <Text style={[typography.stampSmall, { color: colors.inkMuted, fontSize: 9 }]}>
                      {item.desc.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* Quick Markdown & Macro Toolbar (Only visible in edit mode) */}
          {activeTab === 'edit' && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.toolbarScroll}
              contentContainerStyle={styles.toolbarContent}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert WikiLink"
                onPress={() => setLinkPickerMode('link')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.primary, backgroundColor: colors.cardSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.primary }]}>
                  ☍ [[LINK]]
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Embed another note"
                onPress={() => setLinkPickerMode('embed')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.primary, backgroundColor: colors.cardSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.primary }]}>
                  ![[EMBED]]
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert chord chart"
                onPress={() => handleInsertText('\n\n```chord\n| Dm7 | G7 | Cmaj7 | % |\n```\n')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.tertiary, backgroundColor: colors.cardSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.tertiary }]}>
                  ♫ CHORD CHART
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert table"
                onPress={() =>
                  handleInsertText(
                    '\n\n| Chord | Scale | Target Notes |\n| :--- | :--- | :--- |\n| Dm7 | D Dorian | F, C |\n| G7 | G Altered | B, F |\n'
                  )
                }
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  TABLE
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert tip callout"
                onPress={() => handleInsertText('\n\n> [!TIP] Shed Tip\n> ')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  [!TIP]
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert chord callout"
                onPress={() => handleInsertText('\n\n> [!CHORD] Voicing Note\n> ')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  [!CHORD]
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert table of contents macro"
                onPress={() => handleInsertText('\n{{toc}}\n')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  {'{{TOC}}'}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert BPM macro"
                onPress={() => handleInsertText('{{bpm: 120}}')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  ♩ BPM
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert highlight"
                onPress={() => handleInsertText('==highlight==')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  ==MARK==
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert heading 2"
                onPress={() => handleInsertText('\n\n## Section Header\n')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  ## H2
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert bold"
                onPress={() => handleInsertText('**bold**')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  **B**
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert italic"
                onPress={() => handleInsertText('*italic*')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  *I*
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert task item"
                onPress={() => handleInsertText('\n- [ ] ')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  - [ ] TASK
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Insert divider"
                onPress={() => handleInsertText('\n\n---\n')}
                style={[
                  styles.toolBtn,
                  { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
                ]}
              >
                <Text style={[typography.stampSmall, { color: colors.inkBlack }]}>
                  --- RULE
                </Text>
              </Pressable>
            </ScrollView>
          )}

          {/* Main Content Area */}
          {activeTab === 'edit' ? (
            <TextInput
              value={content}
              onChangeText={setContent}
              onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
              placeholder="Write in Obsidian Markdown..."
              placeholderTextColor={colors.inkMuted}
              multiline
              autoCapitalize="sentences"
              style={[
                typography.mono,
                styles.editorInput,
                {
                  borderColor: colors.inkBlack,
                  backgroundColor: colors.cardSurface,
                  color: colors.inkBlack,
                },
              ]}
            />
          ) : (
            <ScrollView
              style={[
                styles.previewContainer,
                { borderColor: colors.inkBlack, backgroundColor: colors.cardSurface },
              ]}
            >
              <VintageMarkdown
                content={content}
                noteTitle={title}
                allNotes={allNotes}
                exercises={exercises}
                activeStandard={activeStandard}
              />
            </ScrollView>
          )}

          {/* Footer Metrics */}
          <View style={styles.footerRow}>
            <Text style={[typography.mono, styles.metaText, { color: colors.inkMuted }]}>
              {wordCount} WORDS • {content.length} CHARS
            </Text>
            <Text style={[typography.stampSmall, { color: colors.primary }]}>
              OBSIDIAN + MACRO READY
            </Text>
          </View>
        </View>
      </StampModal>

      {/* WikiLink / Embed Picker Modal rendered as sibling to StampModal */}
      <WikiLinkPickerModal
        visible={linkPickerMode !== null}
        notes={allNotes}
        currentNoteId={noteToEdit?.id}
        onSelect={handlePickNoteLink}
        onClose={() => setLinkPickerMode(null)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  fieldBlock: {
    gap: 4,
  },
  titleInput: {
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  tagsContainer: {
    gap: 6,
  },
  tagsList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagPill: {
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  tagInputRow: {
    flexDirection: 'row',
    gap: 6,
  },
  tagInput: {
    flex: 1,
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 12,
    height: 34,
  },
  addTagBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    height: 34,
  },
  modeBar: {
    flexDirection: 'row',
    borderWidth: 1.5,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  macroGuideBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  macroGuideDrawer: {
    borderWidth: 1.5,
    padding: 8,
  },
  macroGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  macroChip: {
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 4,
    gap: 1,
  },
  toolbarScroll: {
    maxHeight: 36,
  },
  toolbarContent: {
    flexDirection: 'row',
    gap: 6,
  },
  toolBtn: {
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorInput: {
    borderWidth: 1.5,
    padding: 10,
    height: 240,
    textAlignVertical: 'top',
    fontSize: 13,
    lineHeight: 19,
  },
  previewContainer: {
    borderWidth: 1.5,
    padding: 12,
    height: 240,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 2,
  },
  metaText: {
    fontSize: 11,
  },
});
