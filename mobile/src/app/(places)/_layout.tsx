import { NativeTabs } from "expo-router/unstable-native-tabs";

export default function Places() {
  return (
    <NativeTabs minimizeBehavior="never">
      <NativeTabs.Trigger name="(mail)">
        <NativeTabs.Trigger.Icon sf={{ default: "envelope", selected: "envelope.fill" }} />
        <NativeTabs.Trigger.Label>Mail</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(calendar)">
        <NativeTabs.Trigger.Icon sf="calendar" />
        <NativeTabs.Trigger.Label>Calendar</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(money)">
        <NativeTabs.Trigger.Icon sf={{ default: "creditcard", selected: "creditcard.fill" }} />
        <NativeTabs.Trigger.Label>Money</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
