export const embedded = false

export function request(url: string, init: RequestInit) {
  return fetch(url, init)
}
