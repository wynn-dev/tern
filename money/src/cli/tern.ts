import { Links } from "../server/tern/links"

export function tern([action = "list", code, label, ...extra]: string[]) {
  if (
    !["list", "approve", "revoke"].includes(action) ||
    (action === "list"
      ? code !== undefined
      : !/^[a-f0-9]{12}$/.test(code ?? "")) ||
    (label !== undefined &&
      (action !== "approve" || !/^[\p{L}\p{N} ._-]{1,60}$/u.test(label))) ||
    extra.length
  )
    throw new Error(
      'usage: florin tern list | approve CODE ["device name"] | revoke CODE'
    )
  const links = new Links()
  try {
    const result = links.owner(action, code, label)
    if (result === undefined)
      throw new Error(
        "Unknown, expired or already used code. Check Tern and try again."
      )
    console.log(result || "No linked or pending Tern clients.")
  } finally {
    links.close()
  }
}
