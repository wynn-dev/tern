import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useDerivedValue, type DerivedValue } from "react-native-reanimated";
import { keyboardHeight } from "./layout";

/**
 * How far the keyboard reaches up from the screen's foot, on the UI thread, frame by frame as it moves (dragged away
 * too), from react-native-keyboard-controller: Reanimated's own useAnimatedKeyboard is deprecated in its favour. It
 * needs the KeyboardProvider at the app's root (_layout).
 */
export function useKeyboardHeight(): DerivedValue<number> {
  const { height } = useReanimatedKeyboardAnimation();
  return useDerivedValue(() => keyboardHeight(height.value));
}
