import { useEffect, useState } from "react";
import { Image, StyleSheet, Text, useColorScheme, View } from "react-native";
import Animated, { Easing, FadeIn, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { C } from "./theme";

/**
 * The art's size at 1×, in points: a tern at rest at the water's edge before a low sun, drawn for Tern. Two layers of the
 * same frame, so the sun can rise behind the bird: the sun, cut off at the horizon, and the bird with the horizon and the ripples under it.
 */
const ART = { width: 238, height: 98, horizon: 0.763 };
const SCENE = {
  light: { sun: require("../../assets/zero-unread/sun-light.png"), tern: require("../../assets/zero-unread/tern-light.png") },
  dark: { sun: require("../../assets/zero-unread/sun-dark.png"), tern: require("../../assets/zero-unread/tern-dark.png") },
};
/** The most the art takes of the pane's width, so the folded screen and the narrow column beside the reader both breathe. */
const ART_SHARE = 0.68;
/** How far, in parts of the art's height, the sun rises behind the bird as the moment comes. */
const RISE = 0.16;

/**
 * Zero unread in the Inbox: a quiet moment rather than an icon and an explanation. Centred a little above the middle
 * of what you see (where the eye takes the middle to be), still, and never scrolled: ThreadList lays it over the list.
 * It fades in, and the sun settles a few points up behind the tern; with Reduce Motion it only fades.
 */
export function ZeroUnread() {
  const dark = useColorScheme() === "dark";
  const still = useReducedMotion();
  const [paneWidth, setPaneWidth] = useState(0);
  const width = Math.min(ART.width, Math.round(paneWidth * ART_SHARE));
  const height = (width * ART.height) / ART.width;
  const scene = dark ? SCENE.dark : SCENE.light;

  const rise = useSharedValue(still ? 0 : 1);
  useEffect(() => {
    if (!still) rise.value = withDelay(120, withTiming(0, { duration: 1400, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sun = useAnimatedStyle(() => ({ transform: [{ translateY: rise.value * RISE * height }] }));

  return (
    <View style={styles.center} onLayout={(e) => setPaneWidth(e.nativeEvent.layout.width)} accessible accessibilityLabel="All caught up. No unread mail in your inbox.">
      {width > 0 ? (
        <Animated.View style={styles.group} entering={FadeIn.duration(450).reduceMotion(ReduceMotion.Never)}>
          <View style={{ width, height }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {/* the sun's own window ends at the horizon, so it rises from behind it */}
            <View style={[styles.sky, { height: height * ART.horizon }]}>
              <Animated.Image source={scene.sun} style={[{ width, height }, sun]} />
            </View>
            <Image source={scene.tern} style={StyleSheet.absoluteFill} />
          </View>
          <Text style={styles.title} maxFontSizeMultiplier={2}>All Caught Up</Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // a little above the middle: a group centred exactly reads as sitting low
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, paddingBottom: "8%" },
  group: { alignItems: "center" },
  sky: { position: "absolute", left: 0, right: 0, top: 0, overflow: "hidden" },
  title: { fontSize: 20, fontWeight: "600", color: C.label, marginTop: 14, textAlign: "center" },
});
