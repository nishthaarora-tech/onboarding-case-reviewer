/** True if a person can see something here. Blank and invisible characters do not count. */
export function hasVisibleText(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value.replace(/\p{Default_Ignorable_Code_Point}/gu, ''));
}
