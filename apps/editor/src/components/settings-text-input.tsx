import { useState, type ComponentProps } from "react";
import { Input } from "@haptic/ui/components/input";

/**
 * A settings text applied while it is typed whose stored value is tidied (trimmed, or its default when blank): the
 * field keeps the text as typed until it loses focus, then shows the stored one.
 */
export function SettingsTextInput({ value, onChange, ...props }: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur"> & {
  value: string;
  onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      {...props}
      value={typed ?? value}
      onChange={(event) => {
        setTyped(event.target.value);
        onChange(event.target.value);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}
