import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { Answer, Question } from "../shared/questions";
import { type Look, useStyles } from "./look";

interface Props {
  look: Look;
  question: Question;
  answer: Answer;
  onChange: (answer: Answer) => void;
}

// What the human can answer to one question: its options, and their own words.
export function AnswerFields({ look, question, answer, onChange }: Props) {
  const styles = useStyles(look);
  const { colors } = styles;
  const { title, multiple = false, recommended, why } = question;
  const options: NonNullable<Question["options"]> = [...(question.options ?? [])];
  // An agent can recommend something else, such as two of the options. That needs an entry too, to agree with it.
  if (!options.some(({ label }) => label === recommended)) options.unshift({ label: recommended });

  function press(label: string) {
    const others = multiple ? answer.picks.filter((pick) => pick !== label) : [];
    onChange({ ...answer, picks: answer.picks.includes(label) ? others : [...others, label] });
  }

  return (
    <View style={{ gap: 10 }}>
      <View role={multiple ? "group" : "radiogroup"} aria-label={title} style={{ gap: 6 }}>
        {options.map(({ label, detail }) => {
          const picked = answer.picks.includes(label);
          return (
            <Pressable
              key={label}
              role={multiple ? "checkbox" : "radio"}
              aria-checked={picked}
              onPress={() => press(label)}
              style={{
                ...styles.field,
                flexDirection: "row",
                gap: 10,
                borderColor: picked ? colors.accent : colors.border,
                backgroundColor: picked ? colors.surface2 : colors.surface0,
              }}
            >
              <View style={{ paddingTop: 2 }}>
                <Icon
                  name={multiple ? (picked ? "SquareCheck" : "Square") : picked ? "CircleDot" : "Circle"}
                  size={16}
                  color={picked ? colors.accent : colors.foregroundMuted}
                />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.text}>
                  {label}
                  {label === recommended && (
                    <Text style={{ ...styles.detail, color: colors.accent }}> Recommended</Text>
                  )}
                </Text>
                {detail && <Text style={styles.detail}>{detail}</Text>}
                {label === recommended && why && <Text style={styles.detail}>Why: {why}</Text>}
              </View>
            </Pressable>
          );
        })}
      </View>
      <TextInput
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
