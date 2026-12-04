import { SymbolView } from "expo-symbols";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { SYMBOL, type Shape } from "@/lib/accountMark";
import { useWithoutColor } from "../../modules/tern-without-color";

/**
 * An account's mark: a dot in its colour, or with Differentiate Without Color on, the account's own shape in it
 * (lib/accountMark), so whose a row is doesn't rest on colour alone. Decorative: what reads it says the account.
 */
export function AccountDot({ color, shape, size, style }: { color: string; shape: Shape; size: number; style?: StyleProp<ViewStyle> }) {
  const withoutColor = useWithoutColor();
  if (!withoutColor || shape === "circle")
    return <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]} accessibilityElementsHidden importantForAccessibility="no" />;
  const s = SYMBOL[shape];
  // in a box the dot's size, so the row around it doesn't move with the setting
  return (
    <View style={[{ width: size, height: size, alignItems: "center", justifyContent: "center", overflow: "visible" }, style]} accessibilityElementsHidden importantForAccessibility="no">
      <SymbolView name={s.name} size={Math.round(size * s.scale * 1.15)} tintColor={color} weight={shape === "ring" ? "bold" : "regular"} />
    </View>
  );
}
