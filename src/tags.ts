export function parseTags(value: string): string[] {
  const tags = value.split(/[\s,，]+/).filter(Boolean).map((tag) => tag.replace(/^#/, ""));
  if (tags.some((tag) => !/^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(tag) || /^\d+$/.test(tag))) {
    throw new Error("Use letters, numbers, underscores, hyphens or / for tags.");
  }
  return [...new Set(tags)];
}
