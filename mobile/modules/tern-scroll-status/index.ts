import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ViewProps } from "react-native";

type Props = ViewProps & { status: string };

/**
 * What VoiceOver says the scroll view this sits in shows, in place of UIKit's "page 245 of 487"
 * (ios/TernScrollStatusModule.swift). Put it anywhere in the scroll view's content; it draws nothing. A build without
 * the module draws nothing either, and VoiceOver keeps the page count.
 */
export const ScrollStatus: React.ComponentType<Props> = requireOptionalNativeModule("TernScrollStatus") ? requireNativeView<Props>("TernScrollStatus") : () => null;
