import { TextInput } from "@getpaseo/plugin/client/ui";
import type { RefObject } from "react";
import { type ScrollView, Text, View } from "react-native";
import { type Answer, type Question, shownOptions } from "../shared/questions";
import { type Look, useStyles } from "./look";
import { OptionRow } from "./option-row";
import { useFieldInView } from "./use-field-in-view";

interface Props {
  look: Look;
  question: Question;
  answer: Answer;
  onChange: (answer: Answer) => void;
  // For a place that is lifted above the on-screen keyboard: how far, and what scrolls there, with the text field at its
  // end.
  liftedBy?: number;
  scrollView?: RefObject<ScrollView | null>;
}

// What the human can answer to one question: its options, and their own words.
export function AnswerFields({ look, question, answer, onChange, liftedBy = 0, scrollView }: Props) {
  const styles = useStyles(look);
  const { colors } = styles;
  const field = useFieldInView(answer.text, liftedBy, scrollView);
  const { title, multiple = false, recommended, why } = question;

  function press(label: string) {
    const others = multiple ? answer.picks.filter((pick) => pick !== label) : [];
    onChange({ ...answer, picks: answer.picks.includes(label) ? others : [...others, label] });
  }

  return (
    <View style={{ gap: 10 }}>
      <View role={multiple ? "group" : "radiogroup"} aria-label={title} style={{ gap: 6 }}>
        {shownOptions(question).map(({ label, detail }) => (
          <OptionRow
            key={label}
            look={look}
            role={multiple ? "checkbox" : "radio"}
            picked={answer.picks.includes(label)}
            onPress={() => press(label)}
          >
            <Text style={styles.text}>
              {label}
              {label === recommended && <Text style={{ ...styles.detail, color: colors.accent }}> Recommended</Text>}
            </Text>
            {detail && <Text style={styles.detail}>{detail}</Text>}
            {label === recommended && why && <Text style={styles.detail}>Why: {why}</Text>}
          </OptionRow>
        ))}
      </View>
      <TextInput
        {...field}
        accessibilityLabel={`Own words: ${title}`}
        placeholder={answer.picks.length > 0 ? "Add a remark" : "Or answer in your own words"}
        placeholderTextColor={colors.foregroundMuted}
        value={answer.text}
        multiline
        onChangeText={(text) => onChange({ ...answer, text })}
        style={{ ...styles.text, ...styles.field, backgroundColor: colors.surface0 }}
      />
    </View>
  );
}
