import { useLocalSearchParams } from "expo-router";
import { Editor } from "@/money/Editor";

export default function EditEntry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Editor key={id} id={id === "new" ? null : Number(id)} />;
}
