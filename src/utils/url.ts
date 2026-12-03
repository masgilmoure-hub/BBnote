const URL_REGEX = /https?:\/\/[^\s<>"{}|\\^`[\]\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]+/gi;

export function extractUrls(text: string): string[] {
  const matches = text.match(URL_REGEX);
  if (!matches) return [];
  const cleaned = matches
    .map((raw) => {
      let url = raw.replace(/[.,;:!?。，；：！？、'"”’》】\]]+$/, "");
      // Preserve balanced closing parentheses like Wikipedia URLs, strip unmatched trailing ')' or '）'
      while (url.endsWith("）")) {
        url = url.slice(0, -1);
      }
      while (url.endsWith(")")) {
        const opens = (url.match(/\(/g) || []).length;
        const closes = (url.match(/\)/g) || []).length;
        if (closes > opens) {
          url = url.slice(0, -1);
        } else {
          break;
        }
      }
      return url;
    })
    .filter((u) => u.length > 8);
  return Array.from(new Set(cleaned));
}
