/** The readable cookie the API sets beside the httpOnly session. */
export function setSessionHint(): void {
  document.cookie = 'signed_in=1; path=/';
}

export function clearSessionHint(): void {
  document.cookie = 'signed_in=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}
