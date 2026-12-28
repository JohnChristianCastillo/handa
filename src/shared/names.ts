/** How ingredients match: on the name alone, ignoring upper and lower case and extra spaces. */
export function matchKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}
