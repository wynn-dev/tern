import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { sheetSides } from "./layout";

/** The safe area's sides as a modal sheet's page should pad by them: only where the sheet fills the screen (see `sheetSides`). */
export function useSheetInsets() {
  return sheetSides(useWindowDimensions(), useSafeAreaInsets());
}
