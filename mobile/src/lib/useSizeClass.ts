import { useWindowDimensions } from "react-native";
import { sizeClass } from "./layout";

/** The window's horizontal size class: compact (folded, any phone in portrait) or regular (unfolded). */
export function useSizeClass() {
  const { width } = useWindowDimensions();
  return { sizeClass: sizeClass(width), width };
}
