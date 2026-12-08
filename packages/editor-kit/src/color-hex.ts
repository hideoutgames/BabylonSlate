export type ColorValue = [number, number, number];

export function colorToHex(color: ColorValue): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(color[0])}${channel(color[1])}${channel(color[2])}`;
}

export function parseHexColor(text: string): ColorValue | undefined {
  const raw = text.trim().replace(/^#/, "");
  const hex = /^[0-9a-fA-F]{3}$/.test(raw)
    ? raw
        .split("")
        .map((digit) => digit + digit)
        .join("")
    : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  return [
    Number.parseInt(hex.slice(0, 2), 16) / 255,
    Number.parseInt(hex.slice(2, 4), 16) / 255,
    Number.parseInt(hex.slice(4, 6), 16) / 255,
  ];
}

export function colorFromHex(hex: string): ColorValue {
  return parseHexColor(hex) ?? [0, 0, 0];
}
