import { Switch, View, type SwitchProps } from "react-native";

/**
 * A switch that sits centred in its row. iOS 26's switch draws taller than the frame React Native measures for it, so
 * a bare one rides high; a box of the drawn height keeps it level with the row's label.
 */
export function Toggle(props: SwitchProps) {
  return (
    <View style={{ height: 31, justifyContent: "center" }}>
      <Switch {...props} />
    </View>
  );
}
