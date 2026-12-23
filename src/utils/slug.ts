export const toSlug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120) || "item";

/**
 * Menghasilkan slug unik: `judul`, `judul-2`, `judul-3`, ...
 * `isTaken` mengembalikan true bila slug sudah dipakai record lain.
 */
export const uniqueSlug = async (
  text: string,
  isTaken: (slug: string) => Promise<boolean>
) => {
  const base = toSlug(text);
  let candidate = base;
  let counter = 2;
  while (await isTaken(candidate)) {
    candidate = `${base}-${counter++}`;
  }
  return candidate;
};
