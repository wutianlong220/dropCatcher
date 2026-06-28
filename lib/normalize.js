export function normalize(keyword) {
  return keyword.toLowerCase().trim().replace(/\s+/g, ' ');
}