import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ViewProps } from "react-native";

/**
 * `statuses[k]` is what VoiceOver says when the scroll view rests `from + k` steps of `step` points along: the native
 * view picks one from the scroll view's own offset when UIKit asks, which it does as a scroll ends, before React could
 * hear of it. Past either end of `statuses`, VoiceOver keeps its page count.
 */
type Props = ViewProps & { statuses: string[]; from: number; step: number };

/**
 * What VoiceOver says the sideways scroll view this sits in shows, in place of UIKit's "page 245 of 487"
 * (ios/TernScrollStatusModule.swift). Put it anywhere in the scroll view's content; it draws nothing. A build without
 * the module draws nothing either, and VoiceOver keeps the page count.
 */
export const ScrollStatus: React.ComponentType<Props> = requireOptionalNativeModule("TernScrollStatus") ? requireNativeView<Props>("TernScrollStatus") : () => null;
