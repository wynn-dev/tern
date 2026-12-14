import { Directory, File, Paths } from "expo-file-system";
import { Alert, Share } from "react-native";
import { useToast } from "@/lib/client";
import { clearExports, type ExportIO } from "./export";

// An owner's export lives in the app's own cache only while the share sheet is
// open: the folder is emptied before each export and once the sheet closes.
const folder = () => new Directory(Paths.cache, "money-export");

export const exportIO: ExportIO = {
  folder,
  file: name => new File(folder(), name),
  share: url => Share.share({ url }),
  say: text => useToast.getState().show(text),
  fail: text => Alert.alert("Couldn’t Export Money", text),
};

export const clearPhoneExports = () => clearExports(exportIO);
