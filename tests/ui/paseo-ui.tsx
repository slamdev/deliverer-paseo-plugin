import type * as PaseoUi from "@getpaseo/plugin/client/ui";
import { forwardRef, useState } from "react";
import {
  Pressable,
  ScrollView as NativeScrollView,
  Switch,
  Text,
  TextInput as NativeTextInput,
  View,
} from "react-native";
import { vi } from "vitest";

// The published package has only the types of Paseo's components, so each one the plugin uses gets a stand-in here.

export const Loading: typeof PaseoUi.Loading = () => <Text>Loading file...</Text>;

// Only decoration: what it stands for has to be there in words too. A test finds it by its name and color.
export const Icon: typeof PaseoUi.Icon = ({ name, color }) => <View testID={`${name} ${color}`} />;

export const WorkspaceRowBadge: typeof PaseoUi.WorkspaceRowBadge = ({ label, tone = "muted" }) => (
  <Text accessibilityLabel={`${tone} badge`}>{label}</Text>
);

// Like Paseo's: a button in the message box that shows only its icon and is named by its title.
export const Action: typeof PaseoUi.Action = ({ title, icon, disabled, onPress }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={() => void onPress({})}>
    {typeof icon === "string" && <Icon name={icon} />}
  </Pressable>
);

// A test looks at what was copied and shown.
export const copyText = vi.fn<typeof PaseoUi.copyText>(async () => {});
export const toast = { show: vi.fn<PaseoUi.ToastApi["show"]>(), error: vi.fn<PaseoUi.ToastApi["error"]>() };
export const useToast: typeof PaseoUi.useToast = () => toast;

export const ScrollView: typeof PaseoUi.ScrollView = forwardRef((props, ref) => (
  <NativeScrollView {...props} ref={ref} />
));

export const TextInput: typeof PaseoUi.TextInput = forwardRef((props, ref) => <NativeTextInput {...props} ref={ref} />);

// Shows the text as it was written, but for links whose target is in angle brackets.
export const Markdown: typeof PaseoUi.Markdown = ({ children }) => (
  <Text>
    {children.split(/(\[(?:\\.|[^\]\\])*\]\(<[^>]*>\))/).map((part, index) => {
      const [, text, href] = /^\[(.*)\]\(<(.*)>\)$/.exec(part) ?? [];
      if (text === undefined) return part;
      return (
        <Text key={index} role="link" {...{ href }}>
          {text.replace(/\\(.)/g, "$1")}
        </Text>
      );
    })}
  </Text>
);

// Like Paseo's: a dialog with a title and a way out.
const ModalFrame = ({ title, open, onOpenChange, children }: PaseoUi.ModalProps) =>
  open && (
    <View role="dialog" aria-label={title}>
      <Pressable accessibilityRole="button" onPress={() => onOpenChange(false)}>
        <Text>Close</Text>
      </Pressable>
      {children}
    </View>
  );
export const Modal: typeof PaseoUi.Modal = Object.assign(ModalFrame, {
  Content: ({ children }: PaseoUi.ModalContentProps) => <View>{children}</View>,
});

// Names the chat's agent, and shows the message box that the plugin asked for.
export const AgentChat: typeof PaseoUi.AgentChat = ({ agentId, composer }) => (
  <View accessibilityLabel={`Chat of ${agentId}`}>
    {composer !== false && (
      <NativeTextInput
        accessibilityLabel={composer?.controls === "none" ? "Reduced message box" : "Full message box"}
        placeholder={composer?.placeholder ?? "Paseo's own placeholder"}
      />
    )}
  </View>
);

export const SettingsSection: typeof PaseoUi.SettingsSection = ({ title, children }) => (
  <View testID="settings-section">
    <Text>{title}</Text>
    {children}
  </View>
);

export const SettingsCard: typeof PaseoUi.SettingsCard = ({ children, testID }) => (
  <View testID={testID}>{children}</View>
);

export const SettingsRow: typeof PaseoUi.SettingsRow = ({ label, hint, error, children }) => (
  <View>
    <Text>{label}</Text>
    {hint && <Text>{hint}</Text>}
    {error && <Text accessibilityRole="alert">{error}</Text>}
    {children}
  </View>
);

export const SettingsSwitch: typeof PaseoUi.SettingsSwitch = ({ value, onValueChange, disabled, ...row }) => (
  <SettingsRow {...row}>
    <Switch accessibilityLabel={row.label} value={value} onValueChange={onValueChange} disabled={disabled} />
  </SettingsRow>
);

// Like Paseo's: a button that names the field and its value, and opens a menu.
export const SettingsSelect: typeof PaseoUi.SettingsSelect = ({ value, options, onValueChange, disabled, ...row }) => {
  const [open, setOpen] = useState(false);
  const shown = options.find((option) => option.value === value)?.label ?? value;
  return (
    <SettingsRow {...row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.label}: ${shown}`}
        disabled={disabled}
        onPress={() => setOpen(!open)}
      >
        <Text>{shown}</Text>
      </Pressable>
      {open &&
        options.map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="menuitem"
            onPress={() => {
              setOpen(false);
              onValueChange(option.value);
            }}
          >
            <Text>{option.label}</Text>
          </Pressable>
        ))}
    </SettingsRow>
  );
};

export const SettingsAction: typeof PaseoUi.SettingsAction = ({ actionLabel, onPress, disabled, ...row }) => (
  <SettingsRow {...row}>
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}>
      <Text>{actionLabel}</Text>
    </Pressable>
  </SettingsRow>
);
