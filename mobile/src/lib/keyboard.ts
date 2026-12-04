import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useAnimatedStyle, useDerivedValue, type DerivedValue } from "react-native-reanimated";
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

/**
 * Padding that keeps a view's content above the keyboard, for a view that runs to the screen's foot. It goes by the
 * keyboard's own height, not where its frame starts as KeyboardAvoidingView does: unfolding the iPhone Duo as the
 * keyboard goes down, iOS reports a keyboard 0 pt tall part-way up (or above) the screen and nothing after it, which
 * left KeyboardAvoidingView padding by most of the screen and growing its own height pass after pass.
 */
export function useKeyboardPadding() {
  const keyboard = useKeyboardHeight();
  return useAnimatedStyle(() => ({ paddingBottom: keyboard.value }));
}
