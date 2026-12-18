/**
 * ImportMarkdownModal — Import raw .md markdown files/text into the vault
 */
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../../theme/ThemeContext';
import { importNoteFromMarkdown } from '../../db/knowledgeRepository';
import { assertOnlineForMutation } from '../../db/repository';
import { KnowledgeNote } from '../../types/knowledge';
import { Callout } from '../Callout';
import { StampModal } from '../StampModal';
import { StampButton } from '../StampButton';

interface ImportMarkdownModalProps {
  visible: boolean;
  onImportSuccess: (importedNote: KnowledgeNote) => void;
  onClose: () => void;
}

export const ImportMarkdownModal: React.FC<ImportMarkdownModalProps> = ({
  visible,
  onImportSuccess,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [rawText, setRawText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setErrorMsg(null);
    }
  }, [visible]);

  if (!visible) return null;

  const handleImport = () => {
    if (!rawText.trim()) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setErrorMsg('Please paste the contents of your .md file before importing.');
      return;
    }
    if (!assertOnlineForMutation()) {
      setErrorMsg('Offline: connect to the database before importing notes.');
      return;
    }

    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const note = importNoteFromMarkdown(rawText.trim());
      setRawText('');
      setErrorMsg(null);
      onImportSuccess(note);
      onClose();
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setErrorMsg('Unable to parse markdown file format.');
    }
  };

  return (
    <StampModal
      visible={visible}
      title="IMPORT OBSIDIAN .MD FILE"
      subtitle="Paste markdown text from your Obsidian vault. Frontmatter, [[WikiLinks]], and tags will be parsed automatically."
      onClose={onClose}
      actions={
        <>
          <StampButton label="CANCEL" variant="tertiary" size="sm" onPress={onClose} />
          <StampButton
            label="IMPORT NOTE ✓"
            variant="primary"
            size="sm"
            disabled={!rawText.trim()}
            onPress={handleImport}
          />
        </>
      }
    >
      <View style={styles.container}>
        {errorMsg && <Callout tone="warn" title="IMPORT NOTICE" body={errorMsg} />}
        <TextInput
          value={rawText}
          onChangeText={(next) => {
            setRawText(next);
            if (errorMsg) setErrorMsg(null);
          }}
          placeholder={`---\ntitle: "My Jazz Note"\ncategory: HARMONY\ntags: [drop2, voicings]\n---\n\n# My Jazz Note\n\nContent here...`}
          placeholderTextColor={colors.inkMuted}
          multiline
          autoFocus
          style={[
            typography.mono,
            styles.input,
            {
              borderColor: colors.inkBlack,
              backgroundColor: colors.recessedSurface,
              color: colors.inkBlack,
            },
          ]}
        />
        <Text style={[typography.stampSmall, { color: colors.inkMuted }]}>
          TIP: Notes with `[[links]]` will automatically connect to other notes in the Graph View!
        </Text>
      </View>
    </StampModal>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 10,
    maxHeight: 380,
  },
  input: {
    borderWidth: 1.5,
    padding: 10,
    height: 220,
    textAlignVertical: 'top',
    fontSize: 12,
  },
});
