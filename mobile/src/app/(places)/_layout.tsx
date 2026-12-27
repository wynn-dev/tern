import { Tabs } from "expo-router/js-tabs";

/**
 * Mail, Calendar and Money, side by side: each keeps its own stack, so one tap away and back finds it as it was. Their
 * buttons are in each screen's own bar (components/PlaceButtons), so there is no tab bar here.
 */
export default function Places() {
  return (
    <Tabs tabBar={() => null} backBehavior="none" screenOptions={{ headerShown: false }}>
      {/* none is put to sleep while it's away: waking runs a screen's effects again, which lose its scroll and what's
          open in it, and a fold moves an open thread or entry between its pane and its screen wherever you are */}
      <Tabs.Screen name="(mail)" activityEnabled={false} />
      <Tabs.Screen name="calendar" activityEnabled={false} />
      <Tabs.Screen name="money" activityEnabled={false} />
    </Tabs>
  );
}
